import {
  pgTable,
  uuid,
  text,
  boolean,
  integer,
  index,
  uniqueIndex,
  check,
  jsonb,
  pgEnum,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { bytea, instant, int64, money } from './types.ts';

export const cards = pgTable(
  'cards',
  {
    id: uuid().primaryKey().defaultRandom(),
    digest: text().notNull().unique(),
    days: integer().notNull(),
    enabled: boolean().notNull().default(true),
    activated: instant(),
    device: text(),
    revokedAt: instant(),
    revision: int64()
      .notNull()
      .default(sql`1`),
    confirmedRevision: int64()
      .notNull()
      .default(sql`0`),
    syncError: text(),
    createdAt: instant().notNull().defaultNow(),
  },
  (t) => [
    check('cards_days', sql`${t.days} between 1 and 3652058`),
    check(
      'cards_revision',
      sql`${t.revision}>0 and ${t.confirmedRevision} between 0 and ${t.revision}`,
    ),
    check(
      'cards_device',
      sql`${t.device} is null or (${t.device} ~ '^[0-9a-f]{64}$' and ${t.activated} is not null)`,
    ),
  ],
);

export const memberReviewState = pgEnum('member_review_state', ['pending', 'approved', 'rejected']);
export const members = pgTable(
  'members',
  {
    id: uuid().primaryKey().defaultRandom(),
    cardId: uuid()
      .unique()
      .references(() => cards.id),
    email: text().notNull(),
    desktopVersion: text(),
    desktopSeenAt: instant(),
    reviewState: memberReviewState().notNull().default('pending'),
    createdAt: instant().notNull().defaultNow(),
    keyId: uuid().unique(),
    encryptedKey: bytea(),
    generation: int64()
      .notNull()
      .default(sql`0`),
    provisionAttempted: boolean().notNull().default(false),
    provisionConflict: boolean().notNull().default(false),
    retiredBinding: boolean().notNull().default(false),
    archived: boolean().notNull().default(false),
    label: text().notNull().default(''),
    revision: int64()
      .notNull()
      .default(sql`1`),
  },
  (t) => [
    uniqueIndex('members_active_email')
      .on(sql`lower(${t.email})`)
      .where(sql`not ${t.archived}`),
    check('members_generation', sql`${t.generation} >= 0`),
    check(
      'members_key',
      sql`${t.encryptedKey} is null or (${t.keyId} is not null and ${t.generation}>0 and not ${t.archived})`,
    ),
    index('members_review_created').on(t.reviewState, t.createdAt.desc(), t.id.desc()),
  ],
);

export const accountPasswords = pgTable(
  'account_passwords',
  {
    memberId: uuid()
      .primaryKey()
      .references(() => members.id),
    hash: bytea().notNull(),
    salt: bytea().notNull(),
    updatedAt: instant().notNull().defaultNow(),
  },
  (t) => [
    check(
      'account_password_proof_size',
      sql`octet_length(${t.hash}) = 32 and octet_length(${t.salt}) = 16`,
    ),
  ],
);

export const accountCodePurpose = pgEnum('account_code_purpose', ['register', 'reset']);
export const accountCodes = pgTable(
  'account_codes',
  {
    email: text().primaryKey(),
    purpose: accountCodePurpose().notNull(),
    proof: text().notNull(),
    attempts: integer().notNull().default(0),
    sentAt: instant().notNull().defaultNow(),
  },
  (t) => [
    check('account_codes_proof', sql`${t.proof} ~ '^[a-f0-9]{64}$'`),
    check('account_codes_attempts', sql`${t.attempts} between 0 and 4`),
    index('account_codes_sent').on(t.sentAt),
  ],
);

export const accountSessions = pgTable(
  'account_sessions',
  {
    digest: text().primaryKey(),
    memberId: uuid()
      .notNull()
      .references(() => members.id),
    deviceLabel: text().notNull().default('桌面客户端'),
    devicePublicKey: text(),
    expires: instant().notNull(),
    createdAt: instant().notNull().defaultNow(),
  },
  (t) => [
    check('account_sessions_digest', sql`${t.digest} ~ '^[a-f0-9]{64}$'`),
    check('account_sessions_device_label', sql`char_length(${t.deviceLabel}) between 1 and 80`),
    check('account_sessions_public_key', sql`${t.devicePublicKey} ~ '^[a-f0-9]{64}$'`),
    index('account_sessions_member_expiry').on(t.memberId, t.expires.desc()),
    index('account_sessions_expiry').on(t.expires),
  ],
);

export const accountLimits = pgTable(
  'account_limits',
  {
    bucket: text().primaryKey(),
    count: integer().notNull(),
    expires: instant().notNull(),
  },
  (t) => [
    check('account_limits_bucket', sql`${t.bucket} ~ '^[a-f0-9]{64}$'`),
    check('account_limits_count', sql`${t.count} > 0`),
    index('account_limits_expiry').on(t.expires),
  ],
);

export type ReviewContact = { label: string; image: string };
export const reviewContacts = pgTable(
  'review_contacts',
  {
    id: integer().primaryKey().default(1),
    revision: int64()
      .notNull()
      .default(sql`1`),
    message: text().notNull(),
    items: jsonb().$type<ReviewContact[]>().notNull().default([]),
  },
  (t) => [
    check('review_contacts_singleton', sql`${t.id} = 1`),
    check('review_contacts_revision', sql`${t.revision} > 0`),
    check('review_contacts_message', sql`char_length(${t.message}) <= 300`),
    check(
      'review_contacts_items',
      sql`case when jsonb_typeof(${t.items}) = 'array' then jsonb_array_length(${t.items}) <= 8 else false end`,
    ),
  ],
);

export const mailSettings = pgTable(
  'mail_settings',
  {
    id: integer().primaryKey().default(1),
    encrypted: bytea(),
  },
  (t) => [check('mail_settings_singleton', sql`${t.id} = 1`)],
);
export const memberOperations = pgTable(
  'member_operations',
  {
    id: uuid().primaryKey().defaultRandom(),
    memberId: uuid()
      .notNull()
      .references(() => members.id),
    action: text().notNull(),
    detail: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    operator: text().notNull(),
    createdAt: instant().notNull().defaultNow(),
  },
  (t) => [index('member_operations_timeline').on(t.memberId, t.createdAt, t.id)],
);

export const removalOutcome = pgEnum('removal_outcome', [
  'relay_closed',
  'shared_account_retained',
  'never_provisioned',
  'relay_binding_absent',
]);
export const bindingState = pgEnum('binding_state', ['present', 'absent']);
export const closureRequests = pgTable(
  'member_closure_requests',
  {
    memberId: uuid()
      .primaryKey()
      .references(() => members.id),
    requestedAt: instant().notNull().defaultNow(),
    requestedBy: text().notNull(),
    originalKeyId: uuid(),
    bindingState: bindingState(),
    resolvedKeyId: uuid(),
    checkedAt: instant(),
    settlementKeyId: uuid(),
    attemptUntil: instant(),
    issue: text(),
    outcome: removalOutcome(),
    closedAt: instant(),
    revision: int64()
      .notNull()
      .default(sql`1`),
  },
  (t) => [
    index('member_closures_pending')
      .on(t.requestedAt)
      .where(sql`${t.closedAt} is null`),
    check('closure_outcome', sql`(${t.closedAt} is null) = (${t.outcome} is null)`),
    check(
      'closure_settlement_binding',
      sql`${t.settlementKeyId} is null or (${t.closedAt} is null and ${t.attemptUntil} is null and ${t.bindingState} is not distinct from 'present' and ${t.resolvedKeyId} is not distinct from ${t.settlementKeyId})`,
    ),
  ],
);
export const orderState = pgEnum('order_state', ['draft', 'unknown', 'paid', 'rejected']);
export const orders = pgTable(
  'orders',
  {
    id: uuid().primaryKey().defaultRandom(),
    memberId: uuid()
      .notNull()
      .references(() => members.id),
    keyId: uuid().notNull(),
    points: money().notNull(),
    rate: money().notNull(),
    amount: money().notNull(),
    paidAt: instant(),
    state: orderState().notNull().default('draft'),
    receipt: text(),
    issue: text(),
    revision: int64()
      .notNull()
      .default(sql`1`),
    createdAt: instant().notNull().defaultNow(),
  },
  (t) => [
    check(
      'order_amounts',
      sql`${t.points}>0 and ${t.rate}>0 and ${t.amount}>0 and ${t.amount} * ${t.rate} = ${t.points}`,
    ),
    uniqueIndex('orders_unknown_member')
      .on(t.memberId)
      .where(sql`${t.state}='unknown'`),
    index('orders_member_created').on(t.memberId, t.createdAt),
  ],
);
export const refundState = pgEnum('refund_state', [
  'freezing',
  'frozen',
  'resolving',
  'transferred',
  'cancelled',
  'rejected',
]);
export const refunds = pgTable(
  'order_refunds',
  {
    id: uuid().primaryKey().defaultRandom(),
    orderId: uuid()
      .notNull()
      .references(() => orders.id),
    points: money().notNull(),
    amount: money().notNull(),
    reason: text().notNull(),
    state: refundState().notNull(),
    outcome: text(),
    reference: text(),
    issue: text(),
    revision: int64()
      .notNull()
      .default(sql`1`),
    createdAt: instant().notNull().defaultNow(),
  },
  (t) => [
    check('refund_positive', sql`${t.points}>0 and ${t.amount}>0`),
    index('refund_order_created').on(t.orderId, t.createdAt),
  ],
);
