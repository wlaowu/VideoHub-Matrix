import { desc, eq, sql } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client.ts';
import { memberOperations, members } from '../../db/schema/youtube.ts';
import { page, pageSize, pageOffset, search, timestamp } from './admin-read.ts';

export const operator = 'admin';
export async function recordOperation(
  tx: Tx,
  memberId: string | null,
  action: string,
  details = '',
) {
  if (memberId)
    await tx.insert(memberOperations).values({ memberId, action, operator, detail: { details } });
}
export async function listOperations(db: Db, query: URLSearchParams) {
  const m = memberOperations;
  const rows = await db
    .select({
      id: m.id,
      member_id: m.memberId,
      email: members.email,
      action: m.action,
      operator: m.operator,
      details: sql<string>`coalesce(${m.detail}->>'details','')`,
      created_at: timestamp(m.createdAt),
    })
    .from(m)
    .innerJoin(members, eq(members.id, m.memberId))
    .where(search(query, members.id, members.email, m.operator))
    .orderBy(desc(m.createdAt), desc(m.id))
    .limit(pageSize + 1)
    .offset(pageOffset(query));
  return page(rows);
}
