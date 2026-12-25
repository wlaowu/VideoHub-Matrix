import { index, jsonb, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { CertificateCommand } from '../../../packages/business-contracts/src/admin-certificates.ts';

export const certificateOperations = pgTable(
  'certificate_operations',
  {
    id: uuid().primaryKey(),
    body: jsonb().$type<CertificateCommand>().notNull(),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('certificate_operations_requested_at').on(table.requestedAt)],
);
