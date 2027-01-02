import { z } from 'zod';
import { creator, work } from './collection';
const decimal = z.string().regex(/^\d{1,256}$/);
const nonnegative = z.number().int().nonnegative();
const sourceName = z.enum(['SEARCH', 'IMPORT', 'HOT', 'SIMILAR']);
const heading = {
  version: z.literal(1),
  page: nonnegative.min(1),
  pageSize: nonnegative.min(1).max(100),
  total: nonnegative,
};
function validPage(v: { page: number; pageSize: number; total: number; items: unknown[] }) {
  return v.items.length === Math.min(v.pageSize, Math.max(0, v.total - (v.page - 1) * v.pageSize));
}
export const policySchema = z.object({
  version: z.literal(1),
  revision: nonnegative,
  days: nonnegative.min(1),
  automatic: z.boolean(),
  matrixDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  timeZone: z.string().min(1),
  sampleSize: nonnegative.min(1).max(20),
});
export const ratingSchema = z.object({
  outcome: z.enum(['PASSED', 'PENDING', 'FILTERED', 'REVIEW']),
  quality: z.string(),
  fit: z.string(),
  reason: z.string(),
  topics: z.array(z.string()),
  contentTypes: z.array(z.string()),
  workIds: z.array(decimal).min(1).max(20),
  revision: nonnegative,
});
const checkTime = nonnegative.max(8_640_000_000_000_000).nullable();
const control = z.object({
  revision: nonnegative,
  firstSource: sourceName.nullable(),
  firstStationId: z.string().nullable(),
  blocked: z.boolean(),
  screening: z.enum(['PASSED', 'PENDING', 'REVIEW']),
  issues: nonnegative,
  reason: z.string().nullable(),
  completion: z.string().nullable(),
  lastCheckedAt: nonnegative.nullable(),
  hasGap: z.boolean(),
  trackingPaused: z.boolean().optional(),
  tracking: z
    .strictObject({
      lastAttemptAt: checkTime,
      lastSuccessfulCheckAt: checkTime,
      nextCheckAt: checkTime,
      currentRunId: z
        .string()
        .regex(/^[\w-]{1,256}$/)
        .nullable(),
      failureReason: z
        .string()
        .min(1)
        .refine((s) => !s.includes('\0'))
        .nullable(),
      hasGap: z.boolean(),
    })
    .nullish(),
});
export const directoryPage = z
  .object({
    ...heading,
    items: z.array(
      creator
        .extend({ control, assessment: ratingSchema.nullable(), eligible: z.boolean() })
        .refine(
          (row) =>
            row.control.tracking == null ||
            (!!row.workstationId &&
              !!row.assignmentId &&
              !row.control.blocked &&
              row.control.screening !== 'REVIEW' &&
              !row.catalog?.blocked),
        ),
    ),
  })
  .refine(validPage)
  .refine((v) => new Set(v.items.map((c) => c.uid)).size === v.items.length);
const hit = z.object({
  source: sourceName,
  workstationId: z.string(),
  first: z.boolean(),
  createdAt: nonnegative,
  keyword: z.string().optional(),
  seedUid: decimal.optional(),
  seedWorkId: decimal.optional(),
  workId: decimal.optional(),
  boardId: decimal.optional(),
  day: z.string().optional(),
  kind: z.string().optional(),
});
export const detailPage = z
  .object({
    ...heading,
    creatorUid: decimal,
    items: z.array(work),
    assessment: ratingSchema.nullable(),
    sampleWorkIds: z.array(decimal).max(20).default([]),
    focus: z.array(decimal),
    sources: z.array(hit).max(100),
  })
  .refine(validPage);
export const releases = z.object({
  version: z.literal(1),
  results: z
    .array(
      z.object({
        assignmentId: z.string(),
        state: z.enum(['RELEASED', 'BUSY', 'STALE', 'BLOCKED']),
      }),
    )
    .min(1)
    .max(100),
});
export type DirectoryRow = z.infer<typeof directoryPage>['items'][number];
export type Assessment = z.infer<typeof ratingSchema>;
