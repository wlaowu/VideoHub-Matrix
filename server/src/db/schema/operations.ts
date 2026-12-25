import { check, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
const stamp = () => timestamp({ withTimezone: true });
export const adminEvents = pgTable(
  'admin_events',
  {
    id: uuid().primaryKey().defaultRandom(),
    action: text().notNull(),
    result: text().notNull(),
    createdAt: stamp().notNull().defaultNow(),
  },
  (t) => [index('admin_events_created').on(t.createdAt.desc())],
);

export const releases = pgTable(
  'desktop_releases',
  {
    id: uuid().primaryKey().defaultRandom(),
    version: text().notNull().unique(),
    sha256: text().notNull().unique(),
    size: integer().notNull(),
    signature: text().notNull(),
    schemaMin: integer().notNull(),
    schemaMax: integer().notNull(),
    notes: text().notNull().default(''),
    minimumVersion: text(),
    createdAt: stamp().notNull().defaultNow(),
    publishedAt: stamp(),
    withdrawnAt: stamp(),
  },
  (t) => [
    check(
      'release_limits',
      sql`${t.size} between 1 and 805306368 and ${t.schemaMin} between 0 and ${t.schemaMax}`,
    ),
    check(
      'release_status',
      sql`(${t.publishedAt} is null) = (${t.minimumVersion} is null) and (${t.withdrawnAt} is null or ${t.publishedAt} is not null)`,
    ),
  ],
);
export const releasePolicy = pgTable(
  'desktop_release_policy',
  {
    id: integer().primaryKey().default(1),
    currentId: uuid().references(() => releases.id),
    revision: integer().notNull().default(0),
  },
  (t) => [check('desktop_policy_singleton', sql`${t.id}=1`)],
);
