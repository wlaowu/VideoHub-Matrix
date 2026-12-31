import type { Prisma } from '@prisma/client';
import { HttpException } from '@nestjs/common';
import { createHash } from 'node:crypto';
export type Tx = Prisma.TransactionClient;
export type Body = Record<string, unknown>;
export type Policy = {
  org: string;
  revision: string;
  operation: string;
  model: string;
  backup: string | null;
  ceiling: bigint;
  budget: bigint;
  enabled: boolean;
};
export type Order = {
  id: string;
  org: string;
  business: string;
  assignment: string;
  uid: string;
  revision: string;
  operation: string;
  model: string;
  input: string;
  ceiling: bigint;
  held: bigint;
  disputed: boolean;
};
export type Relay = {
  source: string;
  request: string;
  model: string;
  attempt: number;
  receipt: Body | null;
};
export function deny(status: number, code: string): never {
  throw new HttpException({ version: 1, code }, status);
}
export function check(value: unknown): asserts value {
  if (!value) deny(400, 'INVALID_INPUT');
}
export function identifier(id: unknown) {
  check(typeof id === 'string' && /^[a-zA-Z0-9_.-]{1,256}$/.test(id));
  return id;
}
export function money(value: unknown) {
  check(typeof value === 'string' && /^(0|[1-9][0-9]{0,17})$/.test(value));
  return BigInt(value);
}
export function digest(value: unknown) {
  check(typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value));
  return value;
}
export function fields(body: Body, keys: string[]) {
  check(body?.version === 1 && Object.keys(body).every((k) => k === 'version' || keys.includes(k)));
}
export const hash = (s: string) => createHash('sha256').update(s).digest('hex');
export async function policy(tx: Tx, org: string) {
  const [p] = await tx.$queryRaw<
    Policy[]
  >`SELECT * FROM "MatrixModelPolicy" WHERE org=${org} FOR UPDATE`;
  if (!p?.enabled || p.ceiling <= 0n || p.budget < 0n) deny(403, 'BUDGET_DENIED');
  return p;
}
export async function budget(tx: Tx, p: Policy, increase: bigint) {
  const [{ total }] = await tx.$queryRaw<
    { total: bigint }[]
  >`SELECT COALESCE(sum(CASE WHEN disputed THEN greatest(held,ceiling) ELSE held END),0)::bigint total FROM "MatrixModelOrder" WHERE org=${p.org}`;
  if (total + increase > p.budget) deny(403, 'BUDGET_DENIED');
}
export async function assigned(tx: Tx, org: string, station: string, assignment: string) {
  const row = await tx.matrixAssignment.findFirst({
    where: {
      organizationId: org,
      workstationId: station,
      assignmentId: assignment,
      platform: 'douyin',
      releasedAt: null,
    },
  });
  if (!row) deny(409, 'ASSIGNMENT_CHANGED');
  const creator = await tx.matrixSourceCreator.findFirst({
    where: {
      organizationId: org,
      platform: 'douyin',
      creatorUid: row.creatorUid,
      blocked: false,
      identityConflict: false,
      screening: { in: ['PENDING', 'PASSED'] },
    },
  });
  if (!creator) deny(403, 'STATION_DENIED');
  return row.creatorUid;
}
export async function find(tx: Tx, org: string, id: string) {
  const [o] = await tx.$queryRaw<
    Order[]
  >`SELECT * FROM "MatrixModelOrder" WHERE id=${id} AND org=${org} FOR UPDATE`;
  if (!o) deny(404, 'NOT_FOUND');
  return o;
}
export async function latest(tx: Tx, o: Order) {
  const [r] = await tx.$queryRaw<
    Relay[]
  >`SELECT * FROM "MatrixModelRelay" WHERE org=${o.org} AND source=${o.id} ORDER BY attempt DESC LIMIT 1`;
  return r;
}
export function orderView(o: Order) {
  return {
    version: 1,
    orderId: o.id,
    assignmentId: o.assignment,
    revision: o.revision,
    operation: o.operation,
    model: o.model,
    inputDigest: o.input,
    maxMicroCny: String(o.ceiling),
  };
}
export function fallback(r: Relay) {
  const rc = r?.receipt;
  return (
    r?.attempt === 1 &&
    rc?.execution === 'NOT_EXECUTED' &&
    rc.billing === 'NOT_CHARGED' &&
    rc.actualMicroCny === '0' &&
    rc.reason === 'TEMPORARY'
  );
}
