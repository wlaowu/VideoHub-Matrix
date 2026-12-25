import type { Db } from '../../db/client.ts';
const wakeups = new WeakMap<Db, () => void>();
export const wakeCollector = (db: Db) => wakeups.get(db)?.();
export function registerCollector(db: Db, wake: () => void) {
  wakeups.set(db, wake);
  return () => wakeups.delete(db);
}
