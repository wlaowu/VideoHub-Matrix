import type { MatrixSourceAccount, MatrixSourcePolicy } from '@prisma/client';
import type { MatrixSession } from '../session';
import { check, digest, fail, message, type Body, type Tx } from './input';
import { rate } from './admin-input';
import { compatible, type Provider } from './provider';
import { lockAccount } from './limits';

const actions = ['collectionSettings', 'collectionPause', 'collectionResume'];
type Policy = MatrixSourcePolicy & { account: MatrixSourceAccount };

export function usable(p: Policy | null): p is Policy {
  return (
    !!p &&
    // Only public v1 identifiers belong in the management snapshot.
    [p.version, p.batchId, p.account.keyVersion].every((value) =>
      /^[a-zA-Z0-9_.-]{1,256}$/.test(value),
    ) &&
    p.account.accountRate > 0 &&
    p.account.endpointRate > 0
  );
}

export async function readSettings(tx: Tx, p: Policy, provider: Provider) {
  const { organizationId, accountId, version, batchId, account } = p;
  const shared = (await tx.matrixSourcePolicy.count({ where: { accountId } })) > 1;
  // An append-only organization audit advances the revision even on an A -> B -> A change.
  const serial = await tx.matrixStationAudit.count({
    where: { organizationId, action: { in: actions } },
  });
  const values = {
    accountRate: account.accountRate,
    endpointRate: account.endpointRate,
    paused: account.paused,
    shared,
  };
  const revision = digest({
    organizationId,
    accountId,
    version,
    batchId,
    key: account.keyVersion,
    provider,
    serial,
    values,
  });
  return { revision, ...values };
}

export async function saveSettings(tx: Tx, actor: MatrixSession, provider: Provider, body: Body) {
  message(body, ['revision', 'accountRate', 'endpointRate', 'paused']);
  const { revision, paused } = body;
  check(
    typeof revision === 'string' &&
      revision.length > 0 &&
      revision.length <= 256 &&
      revision.trim() === revision,
  );
  check(typeof paused === 'boolean');
  const data = {
    paused,
    accountRate: rate(body.accountRate),
    endpointRate: rate(body.endpointRate),
  };
  const organizationId = actor.orgId;
  // requireCurrent holds the organization row. Pin the actual policy and lock the
  // account before counting owners so a concurrent foreign binding cannot slip in.
  const [link] = await tx.$queryRaw<
    { accountId: string }[]
  >`SELECT "accountId" FROM "MatrixSourcePolicy"
    WHERE "organizationId"=${organizationId} FOR UPDATE`;
  if (!link || provider === 'disabled') fail(403, 'CONFIGURATION_UNAVAILABLE');
  const account = await lockAccount(tx, link.accountId);
  const policy = await tx.matrixSourcePolicy.findUnique({
    where: { organizationId },
    include: { account: true },
  });
  if (
    !usable(policy) ||
    policy.accountId !== account.id ||
    !(await compatible(tx, account.id, provider))
  )
    fail(403, 'CONFIGURATION_UNAVAILABLE');
  const current = await readSettings(tx, policy, provider);
  if (current.shared) fail(403, 'SHARED_ACCOUNT');
  if (revision !== current.revision) fail(409, 'REVISION_CONFLICT');
  const action =
    paused === account.paused
      ? 'collectionSettings'
      : paused
      ? 'collectionPause'
      : 'collectionResume';
  const saved = await tx.matrixSourceAccount.update({ where: { id: account.id }, data });
  await tx.matrixStationAudit.create({ data: { organizationId, actorId: actor.id, action } });
  return { version: 1, settings: await readSettings(tx, { ...policy, account: saved }, provider) };
}
