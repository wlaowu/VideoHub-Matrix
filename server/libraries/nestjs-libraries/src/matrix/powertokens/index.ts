import { Injectable, Module } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../../database/prisma/prisma.service';
import { MatrixDevices, MatrixDevicesModule, type DeviceContext } from '../devices';
import { MatrixStorageModule } from '../storage';
import {
  assigned,
  budget,
  deny,
  digest,
  fields,
  find,
  identifier,
  latest,
  orderView,
  policy,
  type Body,
  type Order,
  type Tx,
} from './ledger';
import { authorize, renew, settle } from './relay';

@Injectable()
export class ModelOrders {
  constructor(private readonly db: PrismaService, private readonly devices: MatrixDevices) {}
  grant(actor: DeviceContext, body: Body) {
    return this.devices.withDevice(actor, async (tx) => {
      await policy(tx, actor.organizationId);
      return renew(tx, actor.workstationId, actor.sessionId, body);
    });
  }
  open(actor: DeviceContext, body: Body) {
    fields(body, ['businessKey', 'assignmentId', 'revision', 'operation', 'model', 'inputDigest']);
    const business = identifier(body.businessKey),
      assignment = identifier(body.assignmentId),
      revision = identifier(body.revision),
      operation = identifier(body.operation),
      model = identifier(body.model),
      input = digest(body.inputDigest);
    const org = actor.organizationId;
    return this.devices.withDevice(actor, async (tx) => {
      const p = await policy(tx, org);
      const uid = await assigned(tx, org, actor.workstationId, assignment);
      if (p.revision !== revision || p.operation !== operation || p.model !== model)
        deny(409, 'ORDER_CONFLICT');
      const [prior] = await tx.$queryRaw<
        Order[]
      >`SELECT * FROM "MatrixModelOrder" WHERE org=${org} AND business=${business}`;
      if (prior) {
        if (
          prior.assignment !== assignment ||
          prior.input !== input ||
          prior.revision !== revision ||
          prior.model !== model ||
          prior.operation !== operation ||
          prior.uid !== uid
        )
          deny(409, 'ORDER_CONFLICT');
        return orderView(prior);
      }
      // A transfer or a fresh request name must not reopen an unresolved
      // screening for the same creator, revision and canonical model input.
      const aliases = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM "MatrixModelOrder" WHERE org=${org} AND uid=${uid} AND revision=${revision} AND operation=${operation} AND input=${input} LIMIT 1`;
      if (aliases.length) deny(409, 'ORDER_CONFLICT');
      await budget(tx, p, p.ceiling);
      const [order] = await tx.$queryRaw<
        Order[]
      >`INSERT INTO "MatrixModelOrder" (id,org,business,assignment,uid,revision,operation,model,input,ceiling,held) VALUES (${randomUUID()},${org},${business},${assignment},${uid},${revision},${operation},${model},${input},${
        p.ceiling
      },${p.ceiling}) RETURNING *`;
      return orderView(order);
    });
  }
  lookup(actor: DeviceContext, id: string) {
    return this.devices.withDevice(actor, async (tx) => {
      const o = await find(tx, actor.organizationId, identifier(id));
      const current = await tx.matrixAssignment.findFirst({
        where: {
          organizationId: actor.organizationId,
          platform: 'douyin',
          creatorUid: o.uid,
          workstationId: actor.workstationId,
          releasedAt: null,
        },
      });
      if (!current) deny(409, 'ASSIGNMENT_CHANGED');
      const r = await latest(tx, o);
      return {
        ...orderView(o),
        model: r?.model ?? o.model,
        relayRequestId: r?.request ?? null,
        execution: 'UNKNOWN',
        billing: 'UNKNOWN',
        recoverable: false,
        ...(r?.receipt ?? {}),
        disputed: o.disputed,
      };
    });
  }
  // Trusted service only. Resolve the tenant by original order, never from a supplied tenant id.
  callback<T>(body: Body, work: (tx: Tx, org: string) => Promise<T>) {
    const id = identifier(body?.orderId);
    return this.db.$transaction(async (tx) => {
      const [p] = await tx.$queryRaw<
        { org: string }[]
      >`SELECT o.id org FROM "Organization" o JOIN "MatrixModelOrder" m ON o.id=m.org WHERE m.id=${id} AND o."deletedAt" IS NULL FOR UPDATE OF o`;
      if (!p) deny(404, 'NOT_FOUND');
      return work(tx, p.org);
    });
  }
  verify(token: string, signature: string, body: Body) {
    return this.callback(body, (tx, org) => authorize(tx, org, token, signature, body));
  }
  receipt(body: Body) {
    return this.callback(body, (tx, org) => settle(tx, org, body));
  }
}
@Module({
  imports: [MatrixStorageModule, MatrixDevicesModule],
  providers: [ModelOrders],
  exports: [ModelOrders],
})
export class MatrixPowerTokensModule {}

// The desktop core frames the model, operation, model revision and the
// ordered UTF-8 payload before registering an order (Registration::digest).
function inputFor(order: Order, input: string) {
  const h = createHash('sha256');
  for (const value of [order.model, order.operation, order.revision, input]) {
    const bytes = Buffer.from(value, 'utf8');
    const length = Buffer.alloc(8);
    length.writeBigUInt64BE(BigInt(bytes.length));
    h.update(length);
    h.update(bytes);
  }
  return 'sha256:' + h.digest('hex');
}

// This optional store is still absent in collection-only installations. An
// incomplete installation must not be mistaken for an empty model ledger.
export async function outstandingModels(tx: Tx, org: string, ids: string[]) {
  const [ready] = await tx.$queryRaw<
    { orders: boolean; relay: boolean }[]
  >`SELECT to_regclass('"MatrixModelOrder"') IS NOT NULL AS orders,to_regclass('"MatrixModelRelay"') IS NOT NULL AS relay`;
  if (!ready.orders && !ready.relay) return new Set<string>();
  if (!ready.orders || !ready.relay) deny(503, 'CONFIGURATION_UNAVAILABLE');
  const rows = await tx.$queryRaw<{ assignment: string }[]>`
 SELECT DISTINCT o.assignment FROM "MatrixModelOrder" o
 LEFT JOIN LATERAL (SELECT receipt FROM "MatrixModelRelay" r WHERE r.org=o.org AND r.source=o.id ORDER BY r.attempt DESC LIMIT 1) m ON true
 WHERE o.org=${org} AND o.assignment IN (${Prisma.join(ids)})
 AND (o.disputed OR COALESCE(m.receipt->>'execution','UNKNOWN') NOT IN ('SUCCEEDED','FAILED','NOT_EXECUTED') OR COALESCE(m.receipt->>'billing','UNKNOWN')='UNKNOWN')`;
  return new Set(rows.map((r) => r.assignment));
}

/** Consume only an attested successful model response for this exact device order. */
export async function verifyScreening(
  tx: Tx,
  actor: DeviceContext,
  id: string,
  assignment: string,
  uid: string,
  revision: string,
  input: string,
  output: string,
) {
  const org = actor.organizationId;
  const [ready] = await tx.$queryRaw<
    { ready: boolean }[]
  >`SELECT to_regclass('"MatrixModelOrder"') IS NOT NULL AND to_regclass('"MatrixModelRelay"') IS NOT NULL AND to_regclass('"MatrixModelPolicy"') IS NOT NULL AS ready`;
  if (!ready?.ready) deny(503, 'CONFIGURATION_UNAVAILABLE');
  const p = await policy(tx, org);
  const order = await find(tx, org, id);
  if (
    order.uid !== uid ||
    order.assignment !== assignment ||
    order.revision !== revision ||
    order.operation !== 'screening' ||
    p.operation !== order.operation ||
    p.revision !== revision ||
    p.model !== order.model ||
    order.disputed ||
    order.input !== inputFor(order, input)
  )
    deny(409, 'ORDER_CONFLICT');
  const current = await latest(tx, order);
  if (current?.receipt?.execution !== 'SUCCEEDED' || current.receipt.resultDigest !== output)
    deny(409, 'ORDER_CONFLICT');
}
