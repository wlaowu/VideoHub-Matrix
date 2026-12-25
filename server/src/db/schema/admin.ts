import { check, pgTable, integer, text, timestamp, index } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { bytea } from './types.ts';
export const admin = pgTable(
  'super_admin',
  {
    id: integer().primaryKey().default(1),
    hash: bytea().notNull(),
    salt: bytea().notNull(),
    generation: integer().notNull().default(1),
    totpSecret: bytea(),
    totpLastStep: integer(),
    totpPending: bytea(),
    totpPendingUntil: timestamp({ withTimezone: true }),
    recoveryHashes: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    securityFailures: integer().notNull().default(0),
    securityRetryAt: timestamp({ withTimezone: true }),
  },
  (t) => [check('only_one_admin', sql`${t.id} = 1`)],
);
export const adminSessions = pgTable(
  'admin_sessions',
  {
    digest: text().primaryKey(),
    adminId: integer('admin_id')
      .notNull()
      .references(() => admin.id),
    expires: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [index('admin_sessions_expiry').on(t.expires)],
);
