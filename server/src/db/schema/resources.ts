import {
  pgTable,
  pgEnum,
  text,
  integer,
  uuid,
  boolean,
  jsonb,
  numeric,
  index,
  uniqueIndex,
  check,
  date,
  primaryKey,
  foreignKey,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import type {
  ResourceRule,
  ResourceSettings,
} from '../../../packages/business-contracts/src/resource-library-v1.ts';
import { instant, int64, bytea } from './types.ts';
const object = () => jsonb().$type<Record<string, unknown>>().notNull().default({});
const version = () =>
  int64()
    .notNull()
    .default(sql`0`);
const singleton = () => integer().primaryKey().default(1);
const views = () => numeric({ precision: 20, scale: 0 });
export const theaterEnum = pgEnum('resource_theater', ['zh', 'en']);
export const scopeEnum = pgEnum('resource_scope', ['zh', 'en', 'global']);
const theater = () => theaterEnum().notNull();
export const resourceConnection = pgTable(
  'resource_library_connection',
  {
    id: singleton(),
    encryptedCredential: bytea(),
    verifiedAt: instant(),
    revision: version(),
    credentialVersion: version(),
    searchBudget: integer().notNull(),
    dataBudget: integer().notNull(),
    projectSearchLimit: integer(),
    projectDataLimit: integer(),
    projectQuotaCheckedAt: instant(),
    discoveryState: object(),
  },
  (t) => [check('resource_connection_singleton', sql`${t.id}=1`)],
);
export const genre = pgEnum('resource_genre', ['live_action', 'animation', 'ai_animation']);
export const videoState = pgEnum('resource_video_state', [
  'candidate',
  'published',
  'rejected',
  'unpublished',
]);
export const channelState = pgEnum('resource_channel_state', ['active', 'paused', 'hidden']);
export const jobKind = pgEnum('resource_job_kind', [
  'search',
  'import',
  'sync',
  'refresh',
  'discovery',
  'test',
]);
export const jobState = pgEnum('resource_job_state', [
  'queued',
  'running',
  'waiting_quota',
  'succeeded',
  'failed',
  'cancelled',
]);
export const quotaBucket = pgEnum('resource_quota_bucket', ['search', 'data']);

export const resourceSettings = pgTable(
  'resource_library_settings',
  {
    id: singleton(),
    config: jsonb().$type<ResourceSettings>().notNull(),
    rules: jsonb().$type<ResourceRule[]>().notNull(),
    discoveryState: object(),
    revision: version(),
    rulesRevision: version(),
    theater: theater(),
    lastDiscoveryAt: instant(),
    lastRefreshAt: instant(),
  },
  (t) => [uniqueIndex('resource_settings_theater').on(t.theater)],
);
export const channels = pgTable(
  'resource_library_channels',
  {
    theater: theater(),
    id: text().notNull(),
    metadata: object(),
    searchText: text().notNull().default(''),
    sourceBlocked: boolean().notNull().default(false),
    state: channelState().notNull().default('active'),
    revision: int64()
      .notNull()
      .default(sql`1`),
    fetchedAt: instant().notNull().defaultNow(),
    lastScanAt: instant(),
    nextScanAt: instant().notNull().defaultNow(),
    lastQualifiedAt: instant(),
    ruleRescanRevision: int64(),
    quietScans: integer().notNull().default(0),
    backfillPending: boolean().notNull().default(true),
    scanParentId: uuid(),
    createdAt: instant().notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.theater, t.id] }),
    index('resource_channel_due').on(t.theater, t.state, t.nextScanAt, t.id),
  ],
);
export const videos = pgTable(
  'resource_library_videos',
  {
    theater: theater(),
    id: text().notNull(),
    channelId: text().notNull(),
    metadata: object(),
    searchText: text().notNull().default(''),
    viewCount: views(),
    durationSeconds: integer(),
    publishedAt: instant().notNull(),
    catalogPublishedAt: instant(),
    fetchedAt: instant().notNull().defaultNow(),
    createdAt: instant().notNull().defaultNow(),
    genre: genre().notNull(),
    sourceHold: text(),
    state: videoState().notNull().default('candidate'),
    statusCheckedAt: instant(),
    statusPending: jsonb().$type<Record<string, unknown>>(),
    available: boolean().notNull().default(true),
    curatedTitle: text(),
    matches: jsonb().$type<unknown[]>().notNull().default([]),
    source: text().notNull(),
    revision: int64()
      .notNull()
      .default(sql`1`),
  },
  (t) => [
    primaryKey({ columns: [t.theater, t.id] }),
    foreignKey({
      columns: [t.theater, t.channelId],
      foreignColumns: [channels.theater, channels.id],
    }),
    index('resource_video_channel').on(t.theater, t.channelId, t.state, t.publishedAt, t.id),
    index('resource_video_catalog').on(
      t.theater,
      t.state,
      t.catalogPublishedAt.desc(),
      t.publishedAt.desc(),
      t.id,
    ),
    index('resource_video_recent').on(t.theater, t.state, t.publishedAt.desc(), t.id),
    index('resource_video_views').on(t.theater, t.state, t.viewCount.desc(), t.id),
    index('resource_video_created').on(t.theater, t.createdAt),
    check('resource_video_source_hold', sql`${t.sourceHold} in ('blocked','review')`),
    check('resource_video_stats', sql`${t.viewCount}>=0 and ${t.durationSeconds}>=0`),
    check(
      'resource_video_duration_floor',
      sql`${t.durationSeconds} is not null and ${t.durationSeconds} > 2400`,
    ),
  ],
);
export const resourceDecisions = pgTable(
  'resource_library_decisions',
  {
    theater: theater(),
    resourceHash: text().notNull(),
    state: videoState().notNull(),
    decisionOrigin: text().notNull().default('legacy_unknown'),
    updatedAt: instant().notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.theater, t.resourceHash] }),
    check('resource_moderation_state', sql`${t.state}<>'candidate'`),
  ],
);
export const resourceJobs = pgTable(
  'resource_library_jobs',
  {
    id: uuid().primaryKey().defaultRandom(),
    theater: scopeEnum().notNull(),
    kind: jobKind().notNull(),
    state: jobState().notNull().default('queued'),
    params: object(),
    cursor: object(),
    counts: object(),
    results: jsonb().$type<unknown[]>().notNull().default([]),
    errorCode: text(),
    nextAttemptAt: instant().notNull().defaultNow(),
    leaseOwner: uuid(),
    leaseUntil: instant(),
    attempts: integer().notNull().default(0),
    createdAt: instant().notNull().defaultNow(),
    updatedAt: instant().notNull().defaultNow(),
  },
  (t) => [
    index('resource_job_sync_channel')
      .on(t.theater, sql`(${t.params}->>'channelId')`, t.createdAt.desc())
      .where(sql`${t.kind}='sync'`),
    index('resource_job_queue').on(t.state, t.nextAttemptAt, t.theater, t.createdAt),
    index('resource_job_history').on(
      t.theater,
      t.kind,
      t.state,
      t.createdAt.desc().nullsFirst(),
      t.id,
    ),
    index('resource_job_updated').on(t.theater, t.updatedAt),
    check(
      'resource_job_lease',
      sql`(${t.state}='running' and ${t.leaseOwner} is not null and ${t.leaseUntil} is not null) or (${t.state}<>'running' and ${t.leaseOwner} is null and ${t.leaseUntil} is null)`,
    ),
  ],
);
export const resourceQuota = pgTable(
  'resource_library_quota',
  {
    scope: scopeEnum().notNull(),
    interactive: integer().notNull().default(0),
    day: date().notNull(),
    bucket: quotaBucket().notNull(),
    used: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.day, t.bucket, t.scope] }),
    check('resource_quota_used', sql`${t.used}>=${t.interactive} and ${t.interactive}>=0`),
  ],
);
export const resourceCache = pgTable(
  'resource_library_cache_state',
  {
    id: singleton(),
    theater: theater(),
    reviewCursor: uuid(),
    namespace: uuid().notNull().defaultRandom(),
    catalogVersion: version(),
    settingsVersion: version(),
    rulesVersion: version(),
    jobsVersion: version(),
    credentialVersion: version(),
  },
  (t) => [uniqueIndex('resource_cache_theater').on(t.theater)],
);
export const searchCache = pgTable(
  'resource_library_search_cache',
  {
    theater: theater(),
    cacheKey: text().primaryKey(),
    credentialVersion: version(),
    ids: jsonb().$type<string[]>().notNull().default([]),
    jobId: uuid().references(() => resourceJobs.id, { onDelete: 'set null' }),
    fillOwner: uuid(),
    leaseUntil: instant(),
    fetchedAt: instant(),
    expiresAt: instant(),
    lastAccess: instant().notNull().defaultNow(),
    bytes: integer().notNull().default(0),
  },
  (t) => [
    index('resource_search_expiry').on(t.expiresAt, t.lastAccess),
    check('resource_search_size', sql`${t.bytes}>=0`),
  ],
);
export const observations = pgTable(
  'resource_library_observations',
  {
    theater: theater(),
    videoId: text().notNull(),
    observedAt: instant().notNull(),
    viewCount: views().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.theater, t.videoId, t.observedAt] }),
    foreignKey({
      columns: [t.theater, t.videoId],
      foreignColumns: [videos.theater, videos.id],
    }).onDelete('cascade'),
    index('resource_observations_time').on(t.theater, t.observedAt, t.videoId),
    check('resource_observations_views', sql`${t.viewCount}>=0`),
  ],
);

export const resourceCommands = pgTable('resource_library_commands', {
  id: uuid().primaryKey(),
  theater: scopeEnum().notNull(),
  action: text().notNull(),
  reason: text().notNull(),
  digest: text().notNull(),
  resourceId: text().notNull(),
  revision: int64().notNull(),
  createdAt: instant().notNull().defaultNow(),
});

// Explicit successful reimports may restore only tombstones present when the job was enqueued.
export const resourceRemovals = pgTable(
  'resource_library_removals',
  {
    theater: theater(),
    seq: int64().primaryKey().generatedAlwaysAsIdentity(),
    kind: text().$type<'channel' | 'video'>().notNull(),
    resourceHash: text().notNull(),
    priorRevision: int64().notNull(),
    priorState: text().notNull(),
    decision: jsonb().$type<{ state: (typeof videoState.enumValues)[number]; updatedAt: string }>(),
    observations: jsonb().$type<{ observedAt: string; viewCount: string }[]>(),
    removedAt: instant().notNull().defaultNow(),
    restoredAt: instant(),
    policyReason: text().$type<'too_short' | 'duration_unknown' | 'live' | 'shorts'>(),
    recheckAt: instant(),
  },
  (t) => [
    uniqueIndex('resource_removal_active')
      .on(t.theater, t.kind, t.resourceHash)
      .where(sql`${t.restoredAt} is null`),
  ],
);

// Independent from manual moderation and deletion. Reclassification must never reset first sight.
export const discoveries = pgTable(
  'resource_library_discoveries',
  {
    theater: theater(),
    videoId: text().notNull(),
    firstSeenAt: instant().notNull(),
    firstIngestedAt: instant(),
    reviewSummary: jsonb().$type<Record<string, unknown>>(),
    recheckAt: instant(),
    excludedRevision: int64(),
  },
  (t) => [primaryKey({ columns: [t.theater, t.videoId] })],
);
