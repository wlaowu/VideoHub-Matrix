import { invoke } from '@tauri-apps/api/core';
import { z } from 'zod';
import type { DeviceView } from './device';
import { healthSnapshot, policySnapshot } from './foundation';

export const endpoints = {
  'mock.discovery.page': '博主发现',
  'mock.creator.profile': '主页预览',
  'mock.creator.resolve': '候选解析',
  'mock.catalog.page': '作品目录',
  'mock.creator.page': '博主作品',
};
export type Endpoint = keyof typeof endpoints;
export type Source = 'SEARCH' | 'HOT' | 'SIMILAR' | 'IMPORT';
export type CreatorRead =
  | { action: 'discoveryPolicy' }
  | {
      action: 'directory';
      page: number;
      pageSize: number;
      filter: string;
      source: string;
      query: string;
    }
  | { action: 'creatorDetail'; creatorUid: string; page: number; pageSize: number };
export type CollectionCommand =
  | { action: 'search'; query: string; source: Exclude<Source, 'IMPORT'> }
  | { action: 'previewCreator'; secUserId: string }
  | { action: 'claim'; uid: string; source: Source }
  | { action: 'collectCreator'; uid: string; assignmentId: string }
  | { action: 'keywordPage'; query: string; after: string | null }
  | { action: 'history'; uid: string; assignmentId: string; offset: number }
  | { action: 'track'; uid: string; assignmentId: string; mode: Tracking }
  | { action: 'plan'; plan: DiscoveryPlan }
  | {
      action: 'importBatch';
      batchId: string;
      mode: 'DISCOVER' | 'DIRECT';
      format: 'ROWS';
      rows: { line: number; raw: string; type: string }[];
    }
  | { action: 'resolveImport'; batchId: string; line: number }
  | { action: 'relatedWork'; workId: string }
  | { action: 'confirmImport'; batchId: string; line: number; creatorUid: string }
  | { action: 'focusWork'; creatorUid: string; workId: string }
  | { action: 'nextCreator'; kind: 'CREATOR' | 'DISCOVERY'; requestId: string }
  | { action: 'releaseAssignments'; assignments: { creatorUid: string; assignmentId: string }[] }
  | {
      action: 'assessment';
      orderId?: string;
      modelRevision?: string;
      creatorUid: string;
      assignmentId: string;
      workIds: string[];
      revision: number;
      outcome: 'PASSED' | 'FILTERED' | 'PENDING' | 'REVIEW';
      topics: string[];
      contentTypes: string[];
      quality: string;
      fit: string;
      reason: string;
    }
  | { action: 'settings'; autoCollect: boolean };

const digits = z.string().regex(/^\d{1,256}$/);
const id = z.string().regex(/^[\w-]{1,256}$/);
const plain = z
  .string()
  .refine((t) => /[^\p{White_Space}\uFEFF]/u.test(t) && !t.includes('\u0000'));
const timestamp = z.number().int().nonnegative().max(8640000000000000);
const pos = z.number().int().positive().max(2147483647);
const profile = z.object({ secUserId: id, displayName: plain, blocked: z.boolean() });
export const previewSchema = profile.extend({ uid: digits });
export const work = z.object({
  workId: digits,
  title: plain.nullable(),
  episode: pos.nullable(),
  mixId: digits.nullable(),
  publishedAt: z
    .string()
    .length(24)
    .refine((iso) => new Date(iso).toJSON() === iso)
    .nullable(),
  durationMs: pos.nullable(),
  mixName: plain.nullish(),
  workType: plain.nullish(),
  pinned: z.boolean().nullish(),
  topics: z.array(plain).max(100).nullish(),
  suggestWords: z.array(plain).max(100).nullish(),
  homePosition: z.number().int().nonnegative().nullish(),
  mixPosition: z.number().int().nonnegative().nullish(),
});
export const catalogSchema = profile
  .extend({
    screening: z.enum(['PENDING', 'PASSED']),
    manualContinue: z.literal(true).optional(),
    status: z.enum(['UNREAD', 'INCOMPLETE', 'COMPLETE']),
    pages: z.number().int().nonnegative(),
    items: z.array(work).max(20),
  })
  .refine(
    (c) =>
      (c.status !== 'UNREAD' || c.pages === 0) &&
      (c.status !== 'COMPLETE' || c.pages > 0) &&
      (c.pages !== 0 || !c.items.length) &&
      new Set(c.items.map((i) => i.workId)).size === c.items.length,
  );
export const creator = z.object({
  uid: digits,
  owner: plain.nullable(),
  workstationId: id.nullable(),
  assignmentId: id.nullable(),
  deferredRequestId: id.optional(),
  sources: z.array(z.enum(['SEARCH', 'IMPORT', 'HOT', 'SIMILAR'])),
  lastSeen: timestamp.nullable(),
  completed: z.number().int().nonnegative(),
  catalog: catalogSchema.optional(),
  nextPosition: z.object({ cursor: digits }).nullable(),
});
const job = z.object({
  id,
  uid: digits.nullable(),
  endpoint: z.enum([
    'mock.discovery.page',
    'mock.creator.profile',
    'mock.creator.resolve',
    'mock.catalog.page',
    'mock.creator.page',
  ]),
  state: z.enum(['PENDING', 'CONFIRMED', 'FAILED', 'REVIEW']),
  fault: z.string().nullable(),
  createdAt: timestamp,
  estimatedUsdMicros: digits.nullable(),
});
// Only the paired daemon can mark an exact unconsumed dispatch. HTTP
// PENDING alone also covers in-flight operations and cannot unlock a page.
export function deferredMatches(c: z.infer<typeof creator>, jobs: z.infer<typeof job>[]) {
  const pending = jobs.filter((j) => j.uid === c.uid && j.state !== 'CONFIRMED');
  return (
    !!c.deferredRequestId &&
    pending.length === 1 &&
    pending[0].id === c.deferredRequestId &&
    pending[0].state === 'PENDING' &&
    pending[0].endpoint === (c.catalog ? 'mock.catalog.page' : 'mock.creator.page') &&
    pending[0].fault === null &&
    pending[0].estimatedUsdMicros === null
  );
}
const tracking = z.enum(['AUTO', 'CATALOG', 'MANUAL', 'PAUSED']);
const minute = z.number().int().min(0).max(1439);
const plan = z.object({
  enabled: z.boolean(),
  start: minute,
  end: minute,
  offsetMinutes: z.number().int().min(-720).max(840),
  keyword: plain.nullable(),
  seed: digits.nullable(),
  boards: z.array(z.enum(['1002', '1003', '1004'])).max(3),
  strategy: z.enum(['P1', 'P2', 'P3', 'P4']).default('P1'),
  freeSlots: z.number().int().min(0).max(100).default(0),
});
export type DiscoveryPlan = z.infer<typeof plan>;
export type Tracking = z.infer<typeof tracking>;
const scope = z.object({ uid: digits, assignmentId: id });
const local = z.object({
  plan,
  tracking: z
    .array(
      scope.extend({
        mode: tracking,
        gaps: z.array(id),
        gapCount: z.number().int().nonnegative(),
        lastAttemptAt: timestamp.nullable().optional(),
        lastSuccessfulCheckAt: timestamp.nullable().optional(),
        nextCheckAt: timestamp.nullable().optional(),
        last: timestamp.nullable(),
        next: timestamp.nullable(),
      }),
    )
    .max(100),
  imports: z.array(z.unknown()).max(32).default([]),
  focus: z
    .array(
      z.object({ creatorUid: digits, workId: digits, observed: z.number().int().nonnegative() }),
    )
    .max(32)
    .default([]),
  assessments: z.array(z.unknown()).max(100).default([]),
  health: healthSnapshot.optional(),
  policySnapshot: policySnapshot.optional(),
  featureFlags: z
    .object({
      catalogFallback: z.boolean(),
      sourceClassification: z.boolean(),
      foundationHealth: z.boolean(),
    })
    .optional(),
  lastAction: z.unknown().optional(),
  pages: z
    .array(
      z.object({
        request: id,
        query: plain,
        page: pos.max(200),
        more: z.boolean(),
        observed: timestamp.nullable(),
        hits: z
          .array(
            z.object({
              uid: digits,
              workId: digits,
              secUserId: id,
              account: z
                .string()
                .regex(/^[\w.-]{1,256}$/)
                .optional(),
              name: plain.optional(),
            }),
          )
          .max(100),
      }),
    )
    .max(200),
  history: scope
    .extend({
      offset: z.number().int().nonnegative().multipleOf(20),
      total: z.number().int().nonnegative(),
      items: z.array(work).max(20),
      supplements: z.object({
        mixes: z.array(digits).max(20),
        standalone: z.number().int().min(0).max(20),
      }),
      types: z.object({
        excluded: z.number().int().nonnegative(),
        review: z.number().int().nonnegative(),
        unknown: z.number().int().nonnegative(),
      }),
      sampleSize: z.number().int().min(0).max(20),
      assessment: z
        .object({
          genre: plain,
          rationale: plain,
          priority: z.enum(['PENDING', 'HIGH', 'NORMAL', 'LOW']),
          supporting: z.array(digits),
          uncertain: z.array(plain),
          dramaCount: z.number().int().min(0).max(20),
          continuity: z.boolean().nullable(),
        })
        .nullable(),
    })
    .optional(),
});
export type LocalDiscovery = z.infer<typeof local>;
export const collectionView = z
  .object({
    version: z.literal(1),
    workstationId: id,
    provider: z.enum(['mock', 'tikhub', 'disabled']),
    policyVersion: plain,
    batchId: plain,
    keyVersion: plain,
    truncated: z.boolean(),
    creators: z.array(creator).max(100),
    jobs: z.array(job).max(100),
    settings: z.object({ autoCollect: z.boolean() }),
    preview: previewSchema.optional(),
    local: local.optional(),
  })
  .refine(
    (s) =>
      (!s.local ||
        (s.provider !== 'disabled' &&
          [...s.local.tracking, ...(s.local.history ? [s.local.history] : [])].every((row) =>
            s.creators.some(
              (c) =>
                c.uid === row.uid &&
                c.workstationId === s.workstationId &&
                row.assignmentId === c.assignmentId,
            ),
          ))) &&
      new Set(s.creators.map((c) => c.uid)).size === s.creators.length &&
      new Set(s.jobs.map((j) => j.id)).size === s.jobs.length &&
      s.creators.every((c) => {
        const mine = c.workstationId === s.workstationId;
        return (
          (!c.owner || !!c.workstationId) &&
          (!c.deferredRequestId ||
            (mine && s.provider !== 'disabled' && deferredMatches(c, s.jobs))) &&
          (mine ? !!c.assignmentId : !c.assignmentId && !c.catalog?.items.length)
        );
      }),
  );
export type CollectionView = z.infer<typeof collectionView>;
export type Creator = CollectionView['creators'][number];
export type Job = CollectionView['jobs'][number];
export type Catalog = z.infer<typeof catalogSchema>;
export type Preview = z.infer<typeof previewSchema>;

// Never forward provider responses, credentials or arbitrary failure strings to the page.
export async function collectionRequest(
  actor: Pick<DeviceView, 'workstationId' | 'stamp'>,
  command: CollectionCommand | CreatorRead | { action: 'snapshot' },
) {
  const reply = await invoke<unknown>('collection_action', { stamp: actor.stamp, command });
  const parsed = collectionView.safeParse(reply);
  if (!parsed.success || parsed.data.workstationId !== actor.workstationId) throw 'invalid';
  const value = parsed.data;
  if (command.action === 'previewCreator') {
    if (value.preview?.secUserId !== command.secUserId) throw 'invalid';
  } else if (value.preview) throw 'invalid';
  return value;
}
