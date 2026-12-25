import { sql, type SQLWrapper } from 'drizzle-orm';
import type { Db } from '../../db/client.ts';

type Lane = 'revoke' | 'remaining' | 'orders' | 'refunds' | 'closures';
type Cursor = { at: string; id: string; until: string };
const positions = new WeakMap<Db, Partial<Record<Lane, Cursor>>>();
export const batchSize = 25;

// A fixed database-time upper bound forces a wrap even under continuous inserts.
// Keep the microseconds in PostgreSQL text form, never a JS Date.
export function scanWindow(db: Db, lane: Lane, time: SQLWrapper, id: SQLWrapper) {
  const cursors = positions.get(db) ?? {};
  positions.set(db, cursors);
  const last = cursors[lane];
  const until = last ? sql`${last.until}::timestamptz` : sql`statement_timestamp()`;
  return {
    fields: { at: sql<string>`${time}::text`, until: sql<string>`(${until})::text` },
    where: last
      ? sql`(${time},${id}) > (${last.at}::timestamptz,${last.id}::uuid) and ${time} <= ${until}`
      : sql`${time} <= ${until}`,
    async run<T extends Cursor>(
      rows: T[],
      signal: AbortSignal | undefined,
      processRow: (row: T) => Promise<void>,
    ) {
      const end = performance.now() + 8_000;
      let failure: unknown;
      let scanned = 0;
      for (const row of rows) {
        if (signal?.aborted || performance.now() >= end) break;
        try {
          await processRow(row);
        } catch (error) {
          failure ??= error;
        }
        cursors[lane] = { at: row.at, id: row.id, until: row.until };
        scanned++;
      }
      if (scanned === rows.length && rows.length < batchSize) delete cursors[lane];
      if (failure) throw failure;
      return scanned;
    },
  };
}
