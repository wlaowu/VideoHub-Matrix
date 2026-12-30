import { invoke } from '@tauri-apps/api/core';
import { z } from 'zod';
import type { DeviceView } from './device';

export const endpoints = {
  'mock.discovery.page': '博主发现',
  'mock.creator.profile': '主页预览',
  'mock.catalog.page': '作品目录',
  'mock.creator.page': '博主作品',
};
export type Endpoint = keyof typeof endpoints;
export type Source = 'SEARCH' | 'HOT' | 'SIMILAR' | 'IMPORT';
export type CollectionCommand =
  | { action: 'search'; query: string; source: Exclude<Source, 'IMPORT'> }
  | { action: 'previewCreator'; secUserId: string }
  | { action: 'claim'; uid: string; source: Source }
  | { action: 'collectCreator'; uid: string; assignmentId: string }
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
const work = z.object({
  workId: digits,
  title: plain,
  episode: pos.nullable(),
  mixId: digits.nullable(),
  publishedAt: z
    .string()
    .length(24)
    .refine((iso) => new Date(iso).toJSON() === iso),
  durationMs: pos,
});
export const catalogSchema = profile
  .extend({
    screening: z.enum(['PENDING', 'PASSED']),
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
const creator = z.object({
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
  })
  .refine(
    (s) =>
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
  command: CollectionCommand | { action: 'snapshot' },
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
