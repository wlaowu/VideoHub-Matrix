import { createPublicKey, verify, randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  assigned,
  budget,
  check,
  deny,
  digest,
  fields,
  find,
  fallback,
  hash,
  identifier,
  latest,
  money,
  policy,
  type Body,
  type Tx,
  type Relay,
} from './ledger';

const day = 86400000;
export async function renew(tx: Tx, station: string, session: string, body: Body) {
  fields(body, ['requestId', 'generation', 'recoverRequestId']);
  if (body.generation !== undefined)
    check(Number.isSafeInteger(body.generation) && Number(body.generation) > 0);
  const request = identifier(body.requestId);
  const [old] = await tx.$queryRaw<
    { session: string; generation: number; request: string; expires: Date }[]
  >`SELECT * FROM "MatrixModelGrant" WHERE station=${station} FOR UPDATE`;
  const now = Date.now();
  // A dropped response can only rotate the exact latest request under the
  // still-authenticated device session. Never replay a stored cleartext token.
  if (body.recoverRequestId !== undefined) {
    if (
      body.generation !== undefined ||
      old?.session !== session ||
      identifier(body.recoverRequestId) !== old.request ||
      request === old.request
    )
      deny(409, 'GENERATION_CHANGED');
  } else if (old?.session === session) {
    if (
      body.generation !== old.generation ||
      request === old.request ||
      old.expires.getTime() > now + 1800000
    )
      deny(409, 'GENERATION_CHANGED');
  } else if (body.generation !== undefined) deny(409, 'GENERATION_CHANGED');
  const generation = (old?.generation ?? 0) + 1;
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(now + day);
  await tx.$executeRaw`INSERT INTO "MatrixModelGrant" (station,session,generation,request,hash,expires) VALUES (${station},${session},${generation},${request},${hash(
    token,
  )},${expires})
 ON CONFLICT(station) DO UPDATE SET session=excluded.session,generation=excluded.generation,request=excluded.request,hash=excluded.hash,expires=excluded.expires`;
  return {
    version: 1,
    workstationId: station,
    token,
    generation,
    issuedAt: new Date(now).toISOString(),
    expiresAt: expires.toISOString(),
  };
}

// The relay signs in independently. The device signature binds the exact
// requested operation to the current model token without forwarding a login.
export async function authorize(tx: Tx, org: string, token: string, signature: string, body: Body) {
  fields(body, ['orderId', 'relayRequestId', 'operation', 'model', 'inputDigest', 'maxMicroCny']);
  const orderId = identifier(body.orderId),
    relayRequestId = identifier(body.relayRequestId),
    model = identifier(body.model),
    operation = identifier(body.operation),
    input = digest(body.inputDigest),
    amount = money(body.maxMicroCny);
  const p = await policy(tx, org);
  const tokenHash = hash(token);
  const [grant] = await tx.$queryRaw<
    { station: string; session: string; expires: Date }[]
  >`SELECT * FROM "MatrixModelGrant" WHERE hash=${tokenHash} FOR UPDATE`;
  if (!grant || grant.expires.getTime() <= Date.now()) deny(401, 'TOKEN_EXPIRED');
  const ws = await tx.matrixWorkstation.findFirst({
    where: {
      id: grant.station,
      organizationId: org,
      sessionId: grant.session,
      sessionExpiresAt: { gt: new Date() },
      disabledAt: null,
      revokedAt: null,
      tokenHash: { not: null },
      binding: { state: 'BOUND' },
    },
    include: { binding: true },
  });
  if (!ws || !signature || !/^[a-zA-Z0-9_-]{86}$/.test(signature)) deny(403, 'STATION_DENIED');
  const payload = [
    'VideoHub-Matrix/powertokens/v1',
    tokenHash,
    orderId,
    relayRequestId,
    model,
    operation,
    input,
    String(amount),
  ].join('\n');
  const key = createPublicKey({
    key: { kty: 'OKP', crv: 'Ed25519', x: ws.binding.publicKey },
    format: 'jwk',
  });
  if (!verify(null, Buffer.from(payload), key, Buffer.from(signature, 'base64url')))
    deny(403, 'STATION_DENIED');
  const o = await find(tx, org, orderId);
  if ((await assigned(tx, org, ws.id, o.assignment)) !== o.uid) deny(409, 'ASSIGNMENT_CHANGED');
  if (
    o.operation !== operation ||
    p.operation !== operation ||
    p.revision !== o.revision ||
    o.input !== input ||
    o.ceiling !== amount ||
    p.ceiling !== amount ||
    o.model !== p.model
  )
    deny(409, 'ORDER_CONFLICT');
  const prior = await latest(tx, o);
  const result = { version: 1, orderId, relayRequestId, decision: 'LOOKUP_ONLY' };
  const [used] = await tx.$queryRaw<
    Relay[]
  >`SELECT * FROM "MatrixModelRelay" WHERE org=${org} AND request=${relayRequestId}`;
  if (used && (used.source !== orderId || used.model !== model)) deny(409, 'ORDER_CONFLICT');
  if (used || o.disputed) return result;
  if (prior) {
    if (!fallback(prior) || !p.backup || p.backup === p.model || model !== p.backup) return result;
  } else if (model !== p.model) deny(409, 'ORDER_CONFLICT');
  await budget(tx, p, o.ceiling - o.held);
  const attempt = prior ? 2 : 1;
  await tx.$executeRaw`INSERT INTO "MatrixModelRelay" (org,request,source,attempt,model) VALUES (${org},${relayRequestId},${orderId},${attempt},${model})`;
  await tx.$executeRaw`UPDATE "MatrixModelOrder" SET held=ceiling WHERE id=${orderId}`;
  return { ...result, decision: 'ALLOW_ONCE' };
}

export async function settle(tx: Tx, org: string, body: Body) {
  fields(body, [
    'orderId',
    'relayRequestId',
    'execution',
    'billing',
    'actualMicroCny',
    'resultDigest',
    'recoverable',
    'reason',
  ]);
  const orderId = identifier(body.orderId),
    relayRequestId = identifier(body.relayRequestId);
  const o = await find(tx, org, orderId);
  const [r] = await tx.$queryRaw<
    Relay[]
  >`SELECT * FROM "MatrixModelRelay" WHERE org=${org} AND request=${relayRequestId} AND source=${orderId} FOR UPDATE`;
  if (!r) deny(409, 'ORDER_CONFLICT');
  const { execution, billing, recoverable } = body;
  check(typeof recoverable === 'boolean');
  check(
    execution === 'UNKNOWN' ||
      execution === 'SUCCEEDED' ||
      execution === 'FAILED' ||
      execution === 'NOT_EXECUTED',
  );
  check(billing === 'UNKNOWN' || billing === 'CHARGED' || billing === 'NOT_CHARGED');
  if (body.reason !== undefined) identifier(body.reason);
  if (body.resultDigest !== undefined) digest(body.resultDigest);
  if (execution === 'SUCCEEDED') digest(body.resultDigest);
  if (execution === 'NOT_EXECUTED')
    check(billing === 'NOT_CHARGED' && !recoverable && body.resultDigest === undefined);
  if (billing === 'UNKNOWN') check(body.actualMicroCny === undefined);
  const actual = billing === 'UNKNOWN' ? o.ceiling : money(body.actualMicroCny);
  if (billing === 'NOT_CHARGED') check(actual === 0n);
  const rc = r.receipt;
  const response = { version: 1, orderId, relayRequestId, result: 'ACK' };
  if (rc && isDeepStrictEqual(rc, body)) return response;
  const immutable = rc && Object.keys(rc).some((k) => rc[k] !== 'UNKNOWN' && rc[k] !== body[k]);
  if (
    o.disputed ||
    actual > o.ceiling ||
    immutable ||
    (rc && rc.billing !== 'UNKNOWN' && rc.execution !== 'UNKNOWN')
  ) {
    await tx.$executeRaw`UPDATE "MatrixModelRelay" SET conflict=COALESCE(conflict,${JSON.stringify(
      body,
    )}::jsonb) WHERE org=${org} AND request=${relayRequestId}`;
    await tx.$executeRaw`UPDATE "MatrixModelOrder" SET disputed=true WHERE id=${orderId}`;
    return { code: 'RECEIPT_CONFLICT' };
  }
  await tx.$executeRaw`UPDATE "MatrixModelRelay" SET receipt=${JSON.stringify(
    body,
  )}::jsonb WHERE org=${org} AND request=${relayRequestId}`;
  await tx.$executeRaw`UPDATE "MatrixModelOrder" SET held=${
    execution === 'UNKNOWN' ? o.ceiling : actual
  } WHERE id=${orderId}`;
  return response;
}
