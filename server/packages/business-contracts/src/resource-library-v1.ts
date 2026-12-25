import { z } from 'zod/v4';

const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const channelId = z.string().regex(/^UC[A-Za-z0-9_-]{22}$/);
const videoId = z.string().regex(/^[A-Za-z0-9_-]{11}$/);
const stamp = z.string().datetime();
const count = z
  .string()
  .regex(/^\d{1,20}$/)
  .nullable();
export const theaterSchema = z.enum(['zh', 'en']);
export type Theater = z.infer<typeof theaterSchema>;
// These are sublimits. The global, interactive and per-theater limits still apply.
export function discoveryLimit(theater: Theater, bucket: 'search' | 'data', budget: number) {
  const percent = theater === 'en' && bucket === 'search' ? 40 : 25;
  return Math.max(1, Math.floor((budget * percent) / 100));
}

export function activeEnglishScanHours(syncHours: number) {
  return Math.max(1, Math.floor(syncHours / 2));
}

export const defaultSourceBrands = [
  'DramaBox',
  'ReelShort',
  'ShortMax',
  'GoodShort',
  'KalosTV',
  'FlexTV',
  'MoboReels',
  'StardustTV',
];
export const sourcePolicySchema = z
  .object({
    brands: z
      .array(
        z
          .string()
          .trim()
          .regex(/^[A-Za-z][A-Za-z0-9]{3,31}$/)
          .transform(
            (name) =>
              defaultSourceBrands.find((b) => b.toLowerCase() === name.toLowerCase()) ?? name,
          ),
      )
      .max(40),
    blockedChannels: z.array(z.string().regex(/^UC[\w-]{22}$/)).max(500),
    reviewedVideos: z.array(z.string().regex(/^[\w-]{11}$/)).max(500),
  })
  .strict();
export const englishSearchRegions = ['US', 'GB', 'CA', 'AU', 'SG', 'PH'] as const;
export const englishDiscoveryQueries = [
  'vertical drama full movie',
  'short drama full episodes',
  'family reunion short drama full episodes',
  'ai live action drama full movie english',
  'donghua english dub full episodes',
  'mistaken identity mini drama full movie',
  'hidden heir vertical drama full movie',
  'ai generated short drama full movie',
  'motion comic full episodes english',
  'rebirth revenge short drama english dub',
  'animated drama full episodes english',
  'ai live action short drama english',
  'vertical romance drama',
  'billionaire romance full movie',
  'english dubbed animated short drama',
  'historical romance mini drama english sub',
  'ceo revenge short drama full movie',
  'werewolf romance full movie',
  'english dubbed short drama full movie',
  'fantasy romance short drama full episodes',
  'anime series english dub full episodes',
  'chinese short drama english dub full movie',
  'korean short drama english dubbed full episodes',
  'ai live action series english full episodes',
  'animated series full episodes english dub',
  'mini drama full episodes english',
  'contract marriage short drama full movie',
  'time travel short drama english dub full movie',
  'second chance romance short drama full episodes',
  'independent vertical drama original series full episodes',
] as const;

const genre = z.enum(['live_action', 'animation', 'ai_animation']);
const image = z.string().url().nullable();
export const resourceSettings = z
  .object({
    enabled: z.boolean(),
    reviewMode: z.enum(['manual', 'automatic']),
    lookbackDays: z.number().int().min(1).max(365),
    maxChannels: z.number().int().nonnegative(),
    syncHours: z.number().int().min(1).max(168),
    refreshHours: z.number().int().min(1).max(168),
    discoverHours: z.number().int().min(1).max(168),
    autoDiscovery: z.boolean(),
    searchBudget: z.number().int().min(1).max(10000),
    dataBudget: z.number().int().min(1).max(1000000),
    sourcePolicy: sourcePolicySchema.optional(),
    verifiedEnglishChannels: z
      .array(z.string().regex(/^UC[\w-]{22}$/))
      .max(500)
      .default([]),
    queries: z.array(z.string().trim().min(1).max(100)).max(30),
    policyVersion: z.literal(2).default(2),
    popularDays: z.number().int().min(1).max(30).default(30),
    popularLimit: z.number().int().min(1).max(50).default(20),
    newChannelsPerRun: z.number().int().min(1).max(50).default(5),
    discoveryPages: z.number().int().min(1).max(10).default(3),
    discoverySearchReserve: z.number().int().min(0).max(10000).default(0),
    projectSearchLimit: z.number().int().min(1).max(1000000000).nullable().default(null),
    projectDataLimit: z.number().int().min(1).max(1000000000).nullable().default(null),
    projectQuotaCheckedAt: stamp.nullable().default(null),
  })
  .strict();
export const resourceRule = z
  .object({
    id: identifier,
    name: z.string().trim().min(1).max(80),
    genre,
    enabled: z.boolean(),
    field: z.enum(['title', 'title_description']),
    include: z
      .array(z.array(z.string().trim().min(1).max(80)).min(1).max(10))
      .min(1)
      .max(30),
    exclude: z.array(z.string().trim().min(1).max(80)).max(50),
    minDuration: z.number().int().min(0).max(86400).nullable(),
    maxDuration: z.number().int().min(1).max(86400).nullable(),
    minViews: z
      .string()
      .regex(/^\d{1,15}$/)
      .nullable(),
  })
  .strict()
  .refine(
    (v) => v.minDuration === null || v.maxDuration === null || v.minDuration <= v.maxDuration,
    '时长范围无效',
  );
const channel = z
  .object({
    id: channelId,
    title: z.string(),
    description: z.string(),
    thumbnail: image,
    url: z.string().url(),
    subscriberCount: count,
    videoCount: count,
    fetchedAt: stamp,
  })
  .strict();
const video = z
  .object({
    id: videoId,
    channelId,
    channelTitle: z.string(),
    title: z.string(),
    description: z.string(),
    thumbnail: image,
    url: z.string().url(),
    durationSeconds: z.number().int().nonnegative().nullable(),
    viewCount: count,
    publishedAt: stamp,
    language: z.string().nullable(),
    fetchedAt: stamp,
  })
  .strict();
const failureState = z
  .object({
    id: z.string().regex(/^[a-f0-9]{64}$/),
    scope: z.enum(['credential', 'endpoint', 'channel', 'playlist', 'video', 'operation', 'quota']),
    phase: z.enum(['backoff', 'open', 'half_open']),
    category: z.enum(['source', 'credential', 'transient', 'input', 'rejected', 'quota']),
    reason: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,100}$/),
    method: z.enum(['search', 'channels', 'videos', 'playlistItems']).optional(),
    consecutiveFailures: z.number().int().nonnegative(),
    lastFailureAt: stamp,
    nextProbeAt: stamp.nullable(),
    canProbe: z.boolean(),
    probeJobId: z.string().uuid().nullable(),
  })
  .strict();
const storedChannel = channel.extend({
  sourceBlocked: z.boolean().optional(),
  failureStates: z.array(failureState).optional(),
  explorationQueries: z.array(z.string().max(100)).max(3).optional(),
  explorationBasis: z.enum(['channel_metadata', 'library_genre', 'unknown']).optional(),
  popularCollection: z
    .object({ jobId: z.string().uuid(), state: z.string(), updatedAt: stamp })
    .strict()
    .optional(),
  state: z.enum(['active', 'paused', 'hidden']),
  revision: z.number().int(),
  collectedCount: z.number().int(),
  publishedCount: z.number().int(),
  lastScanAt: stamp.nullable(),
  collection: z
    .object({ jobId: z.string().uuid(), state: z.string(), updatedAt: stamp })
    .strict()
    .optional(),
});
const match = z
  .object({ ruleId: identifier, ruleName: z.string(), terms: z.array(z.string()), genre })
  .strict();
const storedVideo = video.extend({
  sourceHold: z.enum(['blocked', 'review']).optional(),
  automation: z
    .object({
      state: z.enum(['candidate', 'published', 'rejected']),
      reasons: z.array(z.string()),
      rulesRevision: z.number().int(),
      policyRevision: z.number().int(),
      source: z.string(),
      checkedAt: stamp,
      taskId: z.string().uuid(),
    })
    .strict()
    .optional(),
  curatedTitle: z.string().nullable(),
  genre,
  state: z.enum(['candidate', 'published', 'rejected', 'unpublished']),
  available: z.boolean(),
  revision: z.number().int(),
  source: z.string(),
  admissionEvidence: z.array(z.string()).optional(),
  matches: z.array(match),
  collectedAt: stamp.optional(),
  expiresAt: stamp.optional(),
  needsFormatReview: z.boolean().optional(),
  publication: z
    .object({
      visible: z.boolean(),
      reasons: z.array(
        z.enum([
          'library_disabled',
          'not_published',
          'source_unavailable',
          'channel_hidden',
          'source_restricted',
          'video_expired',
          'channel_expired',
        ]),
      ),
      checkedAt: stamp,
    })
    .strict()
    .optional(),
});
const job = z
  .object({
    theater: z.enum(['zh', 'en', 'global']),
    waitingBucket: z.enum(['search', 'data']).optional(),
    id: z.string().uuid(),
    failureStates: z.array(failureState).optional(),
    failureProbe: z
      .object({ failureId: z.string().regex(/^[a-f0-9]{64}$/) })
      .strict()
      .optional(),
    kind: z.enum(['search', 'import', 'sync', 'refresh', 'discovery', 'test']),
    state: z.enum(['queued', 'running', 'waiting_quota', 'succeeded', 'failed', 'cancelled']),
    scanned: z.number().int(),
    matched: z.number().int(),
    excluded: z.number().int(),
    createdAt: stamp,
    updatedAt: stamp,
    nextAttemptAt: stamp.nullable(),
    errorCode: z.string().nullable(),
    results: z.array(video),
    channelId: channelId.nullable(),
    acquisition: z
      .object({
        lane: z.enum(['latest', 'popular', 'explore']),
        searchUsed: z.number().int().nonnegative(),
        dataUsed: z.number().int().nonnegative(),
        unverified: z.number().int().nonnegative(),
        remainingQueries: z.number().int().nonnegative(),
        pendingSyncs: z.number().int().nonnegative(),
        failedSyncs: z.number().int().nonnegative(),
        publishedCount: z.number().int().nonnegative(),
        candidateCount: z.number().int().nonnegative(),
        excludedCount: z.number().int().nonnegative().optional(),
      })
      .strict()
      .optional(),
    statisticsRefresh: z
      .object({
        quotaDate: z.string(),
        requestsUsed: z.number().int().nonnegative(),
        requestLimit: z.number().int().nonnegative(),
        checkedCount: z.number().int().nonnegative(),
        canRetry: z.boolean(),
      })
      .strict()
      .optional(),
    channelResults: z.array(channel.extend({ collected: z.boolean() })).optional(),
    preview: z
      .object({
        channel: channel,
        source: z.enum(['local', 'youtube']),
        items: z
          .array(
            z
              .object({
                video,
                lanes: z.array(z.enum(['latest', 'popular'])),
                matches: z.array(match),
              })
              .strict(),
          )
          .max(6),
      })
      .strict()
      .optional(),
    group: z
      .object({
        key: z.string().regex(/^[a-f0-9]{64}$/),
        sourceType: z.enum(['channel', 'video', 'batch', 'other']),
        historyCount: z.number().int().positive(),
        recentResult: z
          .object({
            jobId: z.string().uuid(),
            state: z.enum(['succeeded', 'failed', 'cancelled']),
            scanned: z.number().int(),
            matched: z.number().int(),
            excluded: z.number().int(),
          })
          .strict()
          .nullable(),
      })
      .strict()
      .optional(),
    flow: z
      .object({
        state: z.enum(['verifying', 'syncing', 'waiting', 'completed', 'failed', 'cancelled']),
        channelId: channelId.nullable(),
        syncJobId: z.string().uuid().nullable(),
        addedVideos: z.number().int().nonnegative().nullable(),
      })
      .strict()
      .optional(),
    progress: z
      .object({
        addedVideos: z.number().int().nonnegative(),
        addedChannels: z.number().int().nonnegative(),
        duplicates: z.number().int().nonnegative(),
        deferred: z.number().int().nonnegative(),
        unavailable: z.number().int().nonnegative(),
        completedInputs: z.number().int().nonnegative(),
        totalInputs: z.number().int().nonnegative(),
        phase: z.string(),
        relatedJobs: z.array(z.string().uuid()),
        discovery: z
          .object({
            totalKeywords: z.number().int().nonnegative(),
            processedKeywords: z.number().int().nonnegative(),
            completedKeywords: z.number().int().nonnegative(),
            pages: z.number().int().nonnegative(),
            foundChannels: z.number().int().nonnegative(),
            pendingChannels: z.number().int().nonnegative(),
            pendingVerification: z.number().int().nonnegative(),
            rejectedChannels: z.number().int().nonnegative(),
            batches: z.number().int().nonnegative(),
            phase: z.enum([
              'scan',
              'verify',
              'admit',
              'batch_wait',
              'capacity_wait',
              'completed',
              'scan_limit',
            ]),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
    sourceSummary: z
      .object({
        title: z.string(),
        total: z.number().int().nonnegative(),
        items: z
          .array(
            z
              .object({
                kind: z.enum(['channel', 'video']),
                id: z.string(),
                title: z.string().nullable(),
                thumbnail: image,
                publishedAt: stamp.nullable().optional(),
                url: z.string().url(),
              })
              .strict(),
          )
          .max(50),
      })
      .strict()
      .optional(),
  })
  .strict();
const common = { requestId: z.string().uuid(), reason: z.string().trim().min(2).max(240) };
const action = <N extends string, T extends z.ZodRawShape>(name: N, fields: T) =>
  z.object({ ...common, theater: theaterSchema, action: z.literal(name), ...fields }).strict();
const globalAction = <N extends string, T extends z.ZodRawShape>(name: N, fields: T) =>
  z
    .object({ ...common, theater: z.literal('global'), action: z.literal(name), ...fields })
    .strict();
export const resourceCommand = z.discriminatedUnion('action', [
  action('settings.save', {
    expectedRevision: z.number().int().nonnegative(),
    settings: resourceSettings,
  }),
  action('configuration.save', {
    expectedRevision: z.number().int().nonnegative(),
    expectedConnectionRevision: z.number().int().nonnegative(),
    settings: resourceSettings,
  }),
  action('rules.save', {
    expectedRevision: z.number().int().nonnegative(),
    rules: z.array(resourceRule).max(50),
  }),
  globalAction('connection.save', {
    expectedRevision: z.int().nonnegative(),
    ...resourceSettings.pick({
      searchBudget: true,
      dataBudget: true,
      projectDataLimit: true,
      projectSearchLimit: true,
    }).shape,
  }),
  globalAction('credential.save', {
    apiKey: z
      .string()
      .min(20)
      .max(256)
      .regex(/^[A-Za-z0-9_-]+$/),
  }),
  globalAction('credential.delete', { expectedRevision: z.number().int().nonnegative() }),
  action('channel.delete', { channelId, expectedRevision: z.number().int().positive() }),
  action('video.delete', { videoId, expectedRevision: z.number().int().positive() }),
  action('search', {
    query: z.string().trim().min(1).max(100),
    forceRefresh: z.boolean().optional(),
    target: z.enum(['channel', 'video']).optional(),
  }),
  action('import', {
    links: z.array(z.string().trim().min(1).max(2048)).min(1).max(50),
    forceRefresh: z.boolean().optional(),
  }),
  action('channel.preview', { channelId, forceRefresh: z.boolean().optional() }),
  action('channel.collect', { channelId, forceRefresh: z.boolean().optional() }),
  action('sync', { channelId }),
  action('automation.save', {
    expectedRevision: z.number().int().nonnegative(),
    enabled: z.boolean(),
  }),
  action('channel.explore', {
    channelId,
    queries: z.array(z.string().trim().min(1).max(100)).min(1).max(3),
  }),
  action('discovery.run', { continuous: z.boolean().optional() }),
  action('channel.update', {
    channelId,
    expectedRevision: z.number().int(),
    state: z.enum(['active', 'paused', 'hidden']),
  }),
  action('review', {
    items: z
      .array(z.object({ videoId, expectedRevision: z.number().int() }).strict())
      .min(1)
      .max(50),
    decision: z.enum(['publish', 'reject', 'unpublish']),
  }),
  action('video.edit', {
    videoId,
    expectedRevision: z.number().int(),
    curatedTitle: z.string().trim().max(200).nullable(),
    genre,
  }),
  action('failure.probe', { failureId: z.string().regex(/^[a-f0-9]{64}$/) }),
  z
    .object({
      ...common,
      theater: z.enum(['zh', 'en', 'global']),
      action: z.literal('job.retry'),
      jobId: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      ...common,
      theater: z.enum(['zh', 'en', 'global']),
      action: z.literal('job.cancel'),
      jobId: z.string().uuid(),
    })
    .strict(),
  globalAction('test', { videoId }),
]);
export const resourceQuery = z
  .object({
    theater: theaterSchema,
    page: z.coerce.number().int().min(1).max(100000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    q: z.string().trim().max(100).default(''),
    includePublication: z.literal('1').optional(),
    sourceHold: z.enum(['review', 'blocked']).optional(),
    includeAutomation: z.enum(['1', '2']).optional(),
    includeFailureState: z.literal('1').optional(),
    includeSources: z.literal('1').optional(),
    includeProgress: z.literal('1').optional(),
    includeContext: z.literal('1').optional(),
    sourceType: z.enum(['channel', 'video', 'all']).optional(),
    groupBy: z.literal('source').optional(),
    historyFor: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    channelId: channelId.optional(),
    videoId: videoId.optional(),
    genre: genre.optional(),
    jobId: z.string().uuid().optional(),
    state: z
      .enum(['candidate', 'published', 'rejected', 'unpublished', 'active', 'paused', 'hidden'])
      .optional(),
    sort: z.enum(['newest', 'views', 'duration', 'collected']).default('newest'),
    publishedAfter: stamp.optional(),
    publishedBefore: stamp.optional(),
    minDuration: z.coerce.number().int().min(0).max(86400).optional(),
    maxDuration: z.coerce.number().int().min(0).max(86400).optional(),
    minViews: z
      .string()
      .regex(/^\d{1,15}$/)
      .optional(),
  })
  .strict();
const refineCatalogQuery = (
  value: {
    minDuration?: number;
    maxDuration?: number;
    publishedAfter?: string;
    publishedBefore?: string;
  },
  context: z.RefinementCtx,
) => {
  if (
    value.minDuration !== undefined &&
    value.maxDuration !== undefined &&
    value.minDuration > value.maxDuration
  )
    context.addIssue({
      code: 'custom',
      message: '最小时长不能超过最大时长',
      path: ['minDuration'],
    });
  if (
    value.publishedAfter &&
    value.publishedBefore &&
    Date.parse(value.publishedAfter) > Date.parse(value.publishedBefore)
  )
    context.addIssue({
      code: 'custom',
      message: '开始日期不能晚于结束日期',
      path: ['publishedAfter'],
    });
};

export const resourceCatalogQuery = resourceQuery
  .omit({
    includeFailureState: true,
    includePublication: true,
    sourceHold: true,
    includeSources: true,
    includeProgress: true,
    includeContext: true,
    sourceType: true,
    groupBy: true,
    historyFor: true,
    jobId: true,
    state: true,
  })
  .extend({ sort: z.enum(['listed', 'newest', 'views', 'duration']).default('listed') })
  .superRefine(refineCatalogQuery);
const envelope = <T extends z.ZodType>(data: T, version: 2 | 5 = 2) =>
  z
    .object({
      protocolVersion: z.literal(version),
      profile: z.enum(['local-development', 'staging', 'production']),
      resourceLibraryVersion: z.literal(1),
      data,
    })
    .strict();
const page = <T extends z.ZodType>(item: T) =>
  z
    .object({
      items: z.array(item),
      page: z.number().int(),
      pageSize: z.number().int(),
      total: z.number().int(),
    })
    .strict();
const automationData = z
  .object({
    enabled: z.boolean(),
    revision: z.number().int().nonnegative(),
    activeChannels: z.number().int().nonnegative(),
    pausedChannels: z.number().int().nonnegative(),
    popularIntervalDays: z.literal(7),
    popularDailyLimit: z.literal(15),
    popularRequestsUsed: z.number().int().nonnegative(),
    discoverySearchReserve: z.number().int().nonnegative(),
    publication: z
      .object({
        minDurationExclusive: z.literal(2400),
        titleOnly: z.boolean(),
        manualImports: z.boolean(),
      })
      .strict(),
    exploration: z
      .object({
        searchLimit: z.literal(3),
        dataLimit: z.literal(30),
        verificationLimit: z.literal(10),
        admissionLimit: z.literal(5),
      })
      .strict(),
  })
  .strict();
const statusData = z
  .object({
    failureStates: z.array(failureState).optional(),
    automation: automationData.optional(),
    state: z.enum(['migration_required', 'disabled', 'credential_required', 'ready']),
    settings: resourceSettings,
    connectionRevision: z.number().int().nonnegative(),
    settingsRevision: z.number().int(),
    rulesRevision: z.number().int(),
    rules: z.array(resourceRule),
    credential: z
      .object({
        configured: z.boolean(),
        vaultReady: z.boolean(),
        verifiedAt: stamp.nullable(),
      })
      .strict(),
    canManage: z.boolean(),
    canConfigure: z.boolean(),
    quota: z
      .object({
        usage: z.array(
          z.object({
            bucket: z.enum(['search', 'data']),
            scope: z.enum(['zh', 'en', 'global']),
            used: z.int().nonnegative(),
            interactive: z.int().nonnegative(),
          }),
        ),
        date: z.string(),
        searchUsed: z.number().int(),
        dataUsed: z.number().int(),
      })
      .strict(),
    counts: z
      .object({
        channels: z.number().int(),
        candidates: z.number().int(),
        rejected: z.number().int().nonnegative(),
        published: z.number().int(),
        visiblePublished: z.number().int().nonnegative().optional(),
      })
      .strict(),
  })
  .strict();
export const rankingQuery = z
  .object({
    theater: theaterSchema,
    scope: z.enum(['visible', 'history']).default('visible'),
    includeDaily: z.enum(['1', '2']).optional(),
    board: z.enum(['latest', 'views']).default('latest'),
    days: z.coerce
      .number()
      .pipe(z.union([z.literal(1), z.literal(3), z.literal(7), z.literal(30)]))
      .optional(),
    page: z.coerce.number().int().min(1).max(100000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(24),
    q: z.string().trim().max(100).default(''),
    genre: genre.optional(),
    state: z.literal('published').optional(),
  })
  .strict();
const rankingStatistics = z
  .object({
    date: z.string(),
    jobId: z.string().uuid().nullable(),
    state: z.string(),
    errorCode: z.string().nullable(),
    requestsUsed: z.number().int().nonnegative(),
    requestLimit: z.number().int().nonnegative(),
    projectRequestsUsed: z.number().int().nonnegative(),
    projectRequestLimit: z.number().int().nonnegative(),
    checkedCount: z.number().int().nonnegative(),
    nextResetAt: stamp,
  })
  .strict();
const rankedVideo = storedVideo.extend({
  rank: z.number().int().positive(),
  statisticsFetchedAt: stamp,
  statisticsSource: z.enum(['checked', 'collected']),
});
const legacyJob = job
  .omit({
    failureStates: true,
    failureProbe: true,
    channelResults: true,
    preview: true,
    group: true,
    flow: true,
    statisticsRefresh: true,
    acquisition: true,
  })
  .extend({
    progress: job.shape.progress.unwrap().omit({ discovery: true }).optional(),
    sourceSummary: job.shape.sourceSummary
      .unwrap()
      .extend({
        items: z.array(
          job.shape.sourceSummary.unwrap().shape.items.element.omit({ publishedAt: true }),
        ),
      })
      .optional(),
  });

const cachePageQuery = resourceCatalogQuery
  .safeExtend({ pageSize: z.coerce.number().pipe(z.literal(20)).default(20) })
  .superRefine(refineCatalogQuery);
const cacheCheckQuery = cachePageQuery
  .extend({
    namespace: z.string().regex(/^v1:[a-f0-9]{64}$/),
    pageVersion: z.string().regex(/^[a-f0-9]{64}$/),
    observedIds: z
      .string()
      .max(251)
      .regex(/^(?:[A-Za-z0-9_-]{11}(?:,[A-Za-z0-9_-]{11}){0,20})?$/)
      .refine(
        (value) => value === '' || new Set(value.split(',')).size === value.split(',').length,
        '展示视频ID不能重复',
      ),
  })
  .superRefine(refineCatalogQuery);
const cachedVideo = video.extend({
  curatedTitle: z.string().nullable(),
  genre,
  catalogPublishedAt: stamp.nullable(),
  firstIngestedAt: stamp,
  expiresAt: stamp,
});
const cacheMetadata = {
  resourceCacheVersion: z.literal(1),
  requestId: z.string().uuid(),
  namespace: z.string().regex(/^v1:[a-f0-9]{64}$/),
  pageVersion: z.string().regex(/^[a-f0-9]{64}$/),
  catalogVersion: z.string().regex(/^\d{1,20}$/),
  serverTime: stamp,
  freshForMs: z.number().int().min(0).max(60000),
  maxStaleAgeMs: z.number().int().min(0).max(300000),
  authorizationValidUntil: stamp,
  validUntil: stamp.nullable(),
};

const discoveryQuery = z
  .object({
    theater: theaterSchema,
    board: z.enum(['latest', 'views', 'growth7d']),
    page: z.coerce.number().int().min(1).max(100000).default(1),
    pageSize: z.coerce.number().pipe(z.literal(20)).default(20),
  })
  .strict();
const discoveryMetric = z
  .object({
    id: videoId,
    rank: z.number().int().positive(),
    checkedAt: stamp.nullable(),
    growth: z
      .string()
      .regex(/^-?\d{1,20}$/)
      .nullable(),
    observedFrom: stamp.nullable(),
    observedTo: stamp.nullable(),
  })
  .strict();
const discoveryContext = z
  .object({
    version: z.literal(1),
    board: z.enum(['latest', 'views', 'growth7d']),
    asOf: stamp,
    windowStart: stamp,
    metrics: z.array(discoveryMetric).max(20),
  })
  .strict();
const summaryCount = z.string().regex(/^(0|[1-9]\d{0,19})$/);
export const resourceSchemas = {
  PublicSummary: envelope(
    z
      .object({
        version: z.literal(2),
        timezone: z.literal('Asia/Shanghai'),
        asOf: stamp,
        todayStart: stamp,
        weekStart: stamp,
        validUntil: stamp,
        counts: z
          .object({
            total: summaryCount,
            today: summaryCount,
            week: summaryCount,
            liveAction: summaryCount,
            animation: summaryCount,
            aiAnimation: summaryCount,
            unknownListing: summaryCount,
          })
          .strict(),
      })
      .strict(),
    5,
  ),
  PublicDiscoveryCapabilities: envelope(
    z
      .object({
        version: z.literal(1),
        boards: z.array(z.enum(['latest', 'views', 'growth7d'])).max(3),
        ready: z.boolean(),
      })
      .strict(),
    5,
  ),
  DiscoveryQuery: discoveryQuery,
  DiscoveryCheckQuery: discoveryQuery.extend({
    namespace: cacheCheckQuery.shape.namespace,
    pageVersion: cacheCheckQuery.shape.pageVersion,
    observedIds: cacheCheckQuery.shape.observedIds,
  }),
  PublicDiscoveryPage: envelope(page(cachedVideo), 5).extend({
    ...cacheMetadata,
    discovery: discoveryContext,
  }),
  PublicDiscoveryCheck: z
    .object({
      protocolVersion: z.literal(5),
      profile: z.enum(['local-development', 'staging', 'production']),
      resourceLibraryVersion: z.literal(1),
      ...cacheMetadata,
      discovery: discoveryContext,
      changed: z.boolean(),
      unavailableIds: z.array(videoId).max(21),
      visibleItems: z.array(z.object({ id: videoId, expiresAt: stamp }).strict()).max(21),
    })
    .strict(),

  Automation: envelope(automationData),
  CachePageQuery: cachePageQuery,
  CacheCheckQuery: cacheCheckQuery,
  PublicCachePage: envelope(page(cachedVideo), 5).extend(cacheMetadata),
  PublicCacheCheck: z
    .object({
      protocolVersion: z.literal(5),
      profile: z.enum(['local-development', 'staging', 'production']),
      resourceLibraryVersion: z.literal(1),
      ...cacheMetadata,
      changed: z.boolean(),
      unavailableIds: z.array(videoId).max(21),
      visibleItems: z.array(z.object({ id: videoId, expiresAt: stamp }).strict()).max(21),
    })
    .strict(),
  RankingQuery: rankingQuery,
  Rankings: envelope(
    page(rankedVideo).extend({
      statistics: rankingStatistics,
      daily: z
        .object({
          date: z.string(),
          timezone: z.literal('Asia/Shanghai'),
          nextResetAt: stamp,
          trackingStartedAt: stamp,
          complete: z.boolean(),
          discoveryStats: z
            .object({
              newChannels: z.number().int().nonnegative(),
              held: z.number().int().nonnegative(),
              byQuery: z.array(
                z
                  .object({
                    query: z.string(),
                    searches: z.number().int().nonnegative(),
                    addedChannels: z.number().int().nonnegative(),
                    addedVideos: z.number().int().nonnegative(),
                    duplicates: z.number().int().nonnegative(),
                  })
                  .strict(),
              ),
            })
            .strict()
            .optional(),
          overview: z
            .object({
              effective: z.number().int().nonnegative(),
              available: z.number().int().nonnegative(),
              unresolved: z.number().int().nonnegative(),
              closedWithoutDecision: z.number().int().nonnegative(),
              historicalPublished: z.number().int().nonnegative(),
            })
            .strict()
            .optional(),
          discovered: z.number().int().nonnegative(),
          ingested: z.number().int().nonnegative(),
          published: z.number().int().nonnegative().nullable(),
          excluded: z.number().int().nonnegative(),
        })
        .strict()
        .optional(),
    }),
  ),
  Command: resourceCommand,
  Query: resourceQuery,
  Settings: resourceSettings,
  Rule: resourceRule,
  Channel: channel,
  Video: video,
  StoredChannel: storedChannel,
  StoredVideo: storedVideo,
  Job: job,
  Status: envelope(statusData),
  LegacyStatus: envelope(
    statusData.extend({ settings: resourceSettings.omit({ discoverySearchReserve: true }) }),
  ),
  Channels: envelope(page(storedChannel)),
  Videos: envelope(page(storedVideo)),
  Jobs: envelope(
    page(job).extend({ historicalPublished: z.number().int().nonnegative().optional() }),
  ),
  LegacyJobs: envelope(page(legacyJob)),
  Result: envelope(
    z
      .object({
        ok: z.literal(true),
        requestId: z.string().uuid(),
        resourceId: z.string(),
        revision: z.number().int(),
      })
      .strict(),
  ),
  PublicChannels: envelope(page(channel.extend({ publishedCount: z.number().int() })), 5),
  PublicVideos: envelope(page(video.extend({ curatedTitle: z.string().nullable(), genre })), 5),
  CatalogQuery: resourceCatalogQuery,
  PublicCatalogVideos: envelope(
    page(
      video.extend({
        curatedTitle: z.string().nullable(),
        genre,
        catalogPublishedAt: stamp.nullable(),
        firstIngestedAt: stamp,
        expiresAt: stamp,
      }),
    ),
    5,
  ).extend({ serverTime: stamp, validUntil: stamp }),
};
export type ResourceCommand = z.infer<typeof resourceCommand>;
export type ResourceSettings = z.infer<typeof resourceSettings>;
export type ResourceRule = z.infer<typeof resourceRule>;
export type ResourceChannel = z.infer<typeof storedChannel>;
export type ResourceVideo = z.infer<typeof storedVideo>;
export type ResourceJob = z.infer<typeof job>;
export type ResourceStatus = z.infer<typeof resourceSchemas.Status>['data'];

export type RankedVideo = z.infer<typeof rankedVideo>;
export type ResourceRankings = z.infer<typeof resourceSchemas.Rankings>['data'];
