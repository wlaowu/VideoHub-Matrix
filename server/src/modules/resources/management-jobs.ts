import { dailyBudget, effectiveLimit, statisticsLimit } from './quota.ts';
import { historyPage } from './management-history.ts';
import { failureStates, probeEligibility } from './management-failures.ts';
import { asc, count, desc, eq, inArray, sql, and } from 'drizzle-orm';
import { resourceSchemas as schema } from '../../../packages/business-contracts/src/resource-library-v1.ts';
import { type z } from 'zod';
import type { Tx } from '../../db/client.ts';
import { channels, resourceJobs, videos } from '../../db/schema/resources.ts';
import {
  activeStates,
  identity,
  iso,
  type Params,
  type Source,
  type Job,
  type SettingsRow,
} from './management-state.ts';

type Query = z.infer<typeof schema.Query>;
type Group = z.infer<typeof schema.Job>['group'];
const active = (job: Pick<Job, 'state'>) => activeStates.some((s) => s === job.state);
const progress = [
  'addedVideos',
  'addedChannels',
  'duplicates',
  'deferred',
  'unavailable',
  'completedInputs',
  'totalInputs',
] as const;
function targets(job: Job) {
  const p: Params = job.params,
    sources = job.cursor.sources as Source[] | undefined;
  if (p.inputs)
    return p.inputs.map(
      (i, n): Source =>
        sources?.[n] ?? { kind: i.kind === 'video' ? 'video' : 'channel', id: i.id },
    );
  if (p.channelId || p.seedChannelId)
    return [{ kind: 'channel', id: (p.channelId ?? p.seedChannelId)! }] as Source[];
  return p.videoId ? ([{ kind: 'video', id: p.videoId }] as Source[]) : [];
}
export async function jobPage(tx: Tx, q: Query, settings: SettingsRow, day: string) {
  const allowed = q.includeFailureState ? await probeEligibility(tx, settings) : new Set<string>();
  const offset = (q.page - 1) * q.pageSize;
  const select = () =>
    tx
      .select()
      .from(resourceJobs)
      .where(
        and(
          inArray(resourceJobs.theater, [settings.theater, 'global']),
          q.jobId ? eq(resourceJobs.id, q.jobId) : undefined,
        ),
      )
      .orderBy(desc(resourceJobs.createdAt), asc(resourceJobs.id));
  let rows: (Job & { group?: Group })[], total: number;
  if (!q.jobId && (q.groupBy || (q.sourceType && q.sourceType !== 'all') || q.historyFor)) {
    const history = await historyPage(tx, q, settings.theater);
    total = history.total;
    const page = history.page;
    const selected = page.length
      ? await tx
          .select()
          .from(resourceJobs)
          .where(
            and(
              inArray(resourceJobs.theater, [settings.theater, 'global']),
              inArray(
                resourceJobs.id,
                page.map((r) => r.id),
              ),
            ),
          )
      : [];
    const byId = new Map(selected.map((r) => [r.id, r]));
    rows = page.map((r) => {
      const row = byId.get(r.id)!;
      if (!q.groupBy) return row;
      const { key, sourceType } = identity(row.kind, row.params, row.cursor);
      return {
        ...row,
        group: schema.Job.shape.group.parse({
          key,
          sourceType,
          historyCount: r.size,
          recentResult: r.recent
            ? {
                jobId: r.recent,
                state: r.state,
                scanned: r.counts.scanned ?? 0,
                matched: r.counts.matched ?? 0,
                excluded: r.counts.excluded ?? 0,
              }
            : null,
        }),
      };
    });
  } else {
    [{ n: total }] = await tx
      .select({ n: count() })
      .from(resourceJobs)
      .where(
        and(
          inArray(resourceJobs.theater, [settings.theater, 'global']),
          q.jobId ? eq(resourceJobs.id, q.jobId) : undefined,
        ),
      );
    rows = await select().limit(q.pageSize).offset(offset);
  }
  const sourceRows = rows.flatMap((r) => (q.jobId ? targets(r) : targets(r).slice(0, 3)));
  const channelIds = new Set(sourceRows.filter((r) => r.kind === 'channel').map((r) => r.id));
  const videoIds = sourceRows.filter((r) => r.kind === 'video').map((r) => r.id);
  const metadata = new Map<string, Record<string, unknown>>();
  const related = new Set<string>();
  for (const job of rows) {
    for (const id of (job.counts.relatedJobs as string[]) ?? []) related.add(id);
    for (const c of (job.cursor.channelResults as Source[]) ?? []) channelIds.add(c.id);
    if (job.theater === 'global') continue;
    for (const result of job.results) {
      const v = schema.Video.safeParse(result);
      if (v.success) metadata.set(v.data.id, v.data);
    }
  }
  const knownChannels = channelIds.size
    ? await tx
        .select()
        .from(channels)
        .where(and(eq(channels.theater, settings.theater), inArray(channels.id, [...channelIds])))
    : [];
  for (const c of knownChannels) metadata.set(c.id, c.metadata);
  if (q.includeSources && videoIds.length)
    for (const v of await tx
      .select()
      .from(videos)
      .where(and(eq(videos.theater, settings.theater), inArray(videos.id, videoIds))))
      metadata.set(v.id, { ...v.metadata, title: v.curatedTitle ?? v.metadata.title });
  const children =
    q.includeContext && related.size
      ? await tx
          .select({ id: resourceJobs.id, state: resourceJobs.state, counts: resourceJobs.counts })
          .from(resourceJobs)
          .where(
            and(
              inArray(resourceJobs.theater, [settings.theater, 'global']),
              inArray(resourceJobs.id, [...related]),
            ),
          )
      : [];
  const childById = new Map(children.map((child) => [child.id, child]));
  const budget = statisticsLimit(settings.theater, effectiveLimit(settings.config, 'data'));
  const peer = settings.theater === 'zh' ? 'en' : 'zh';
  const peerUsed =
    q.includeContext &&
    rows.some((j) => j.params.purpose === 'statistics-refresh' && j.params.quotaDate === day)
      ? (await dailyBudget(tx, day, true)).usage[peer].statistics
      : 0;
  const modern = Boolean(
    q.includeContext || q.includeFailureState || q.groupBy || q.sourceType || q.historyFor,
  );
  const items = rows.map((job) => {
    const p: Params = job.params,
      c = job.cursor,
      k = job.counts;
    const childJobs = ((k.relatedJobs as string[]) ?? [])
      .map((id) => childById.get(id))
      .filter((v) => v !== undefined);
    const child = job.kind === 'sync' ? job : childJobs[0];
    const flowState = child?.state ?? job.state;
    const source = targets(job);
    const sourceItems = (q.jobId ? source : source.slice(0, 3)).map((s) => {
      const m =
        job.theater === 'global'
          ? (job.results
              .map((result) => schema.Video.safeParse(result))
              .find((result) => result.success && result.data.id === s.id)?.data ?? s)
          : (metadata.get(s.id) ?? s);
      const path =
        s.kind === 'video'
          ? 'watch?v=' + s.id
          : s.id.startsWith('@')
            ? '@' + encodeURIComponent(s.id.slice(1))
            : 'channel/' + s.id;
      return {
        id: s.id,
        kind: s.kind,
        title: m.title ?? null,
        thumbnail: m.thumbnail ?? null,
        ...(modern && s.kind === 'video' ? { publishedAt: m.publishedAt ?? null } : {}),
        url: 'https://www.youtube.com/' + path,
      };
    });
    const title =
      job.kind === 'search'
        ? (p.target === 'channel' ? '频道搜索 · ' : '') + p.query
        : job.kind === 'discovery'
          ? (p.purpose === 'scheduled-discovery-v2'
              ? '定时混合发现 · '
              : p.seedChannelId
                ? '同类频道探索 · '
                : p.continuous
                  ? '持续发现 · '
                  : '自动发现 · ') + (p.queries ?? []).join(' / ')
          : job.kind === 'refresh'
            ? p.purpose === 'statistics-refresh'
              ? '播放量核对'
              : '资源资料刷新'
            : source.length > 1
              ? '批量导入 ' +
                source.length +
                ' 项' +
                (new Set(source.map((s) => s.kind)).size > 1 ? ' · 混合批次' : '')
              : (sourceItems[0]?.title ?? sourceItems[0]?.id ?? '来源资料待获取');
    const context: Record<string, unknown> = {};
    if (q.includeContext) {
      if (c.channelResults)
        context.channelResults = (c.channelResults as Source[]).map((r) => ({
          ...schema.Channel.strip().parse(r),
          collected: metadata.has(r.id),
        }));
      if (c.preview) {
        const preview = c.preview as { items: { matches: { genre: string }[] }[] };
        context.preview = {
          ...preview,
          items: preview.items.map((item) => ({
            ...item,
            matches: item.matches.filter((m) => m.genre !== 'novel'),
          })),
        };
      }
      if (
        job.kind === 'sync' ||
        p.purpose === 'channel-collect' ||
        (job.kind === 'import' && p.inputs?.length === 1 && child)
      ) {
        context.flow = {
          state:
            flowState === 'waiting_quota'
              ? 'waiting'
              : flowState === 'succeeded'
                ? 'completed'
                : ['failed', 'cancelled'].includes(flowState)
                  ? flowState
                  : child
                    ? 'syncing'
                    : 'verifying',
          channelId:
            p.channelId ??
            source.find((x) => x.kind === 'channel' && x.id.startsWith('UC'))?.id ??
            null,
          syncJobId: child?.id ?? null,
          addedVideos: child?.state === 'succeeded' ? (child.counts.addedVideos ?? null) : null,
        };
      }
      if (p.purpose === 'statistics-refresh')
        context.statisticsRefresh = {
          quotaDate: p.quotaDate,
          requestsUsed: c.statisticsRequests ?? 0,
          requestLimit:
            p.quotaDate === day ? Math.min(budget, Math.max(0, 120 - peerUsed)) : budget,
          checkedCount: (c.statistics as unknown[])?.length ?? 0,
          canRetry: p.quotaDate === day,
        };
      if (q.includeAutomation && (p.lane || p.purpose === 'channel-explore')) {
        const use = c.explorationUsage as { search?: number; data?: number } | undefined,
          exp = c.exploration as { query?: number; pending?: unknown[] } | undefined;
        const decisions = Object.entries(
          (c.publicationDecisions as Record<string, { state: string }>) ?? {},
        ).map(
          ([id, d]) =>
            (q.includeAutomation === '2'
              ? (c.reviewOutcomes as Record<string, { state: string }>)?.[id]?.state
              : undefined) ?? d.state,
        );
        context.acquisition = {
          lane: p.lane ?? 'explore',
          searchUsed: use?.search ?? 0,
          dataUsed: use?.data ?? 0,
          unverified: exp?.pending?.length ?? 0,
          remainingQueries:
            p.purpose === 'channel-explore'
              ? Math.max(0, (p.queries?.length ?? 0) - (exp?.query ?? 0))
              : 0,
          pendingSyncs: childJobs.filter(active).length,
          failedSyncs: childJobs.filter((x) => ['failed', 'cancelled'].includes(x.state)).length,
          publishedCount: decisions.filter((s) => s === 'published').length,
          candidateCount: decisions.filter(
            (s) => s === 'candidate' || (q.includeAutomation === '1' && s === 'rejected'),
          ).length,
          ...(q.includeAutomation === '2'
            ? { excludedCount: decisions.filter((s) => s === 'rejected').length }
            : {}),
        };
      }
    }
    return {
      id: job.id,
      theater: job.theater,
      ...(job.state === 'waiting_quota' && c.waitingBudget
        ? { waitingBucket: (c.waitingBudget as { bucket: string }).bucket }
        : {}),
      kind: job.kind,
      state: job.state,
      scanned: k.scanned ?? 0,
      matched: k.matched ?? 0,
      excluded: k.excluded ?? 0,
      createdAt: iso(job.createdAt),
      updatedAt: iso(job.updatedAt),
      nextAttemptAt:
        job.state === 'waiting_quota' ||
        (p.continuous && Date.parse(job.nextAttemptAt) > Date.now())
          ? iso(job.nextAttemptAt)
          : null,
      errorCode: job.errorCode,
      results: job.results.map((v) => schema.Video.strip().parse(v)),
      channelId: p.channelId ?? null,
      ...context,
      ...(job.group ? { group: job.group } : {}),
      ...(q.includeProgress && k.version === 2
        ? {
            progress: {
              ...Object.fromEntries(progress.map((key) => [key, k[key] ?? 0])),
              phase: k.phase ?? 'queued',
              relatedJobs: k.relatedJobs ?? [],
              ...(modern && k.discovery ? { discovery: k.discovery } : {}),
            },
          }
        : {}),
      ...(q.includeSources
        ? { sourceSummary: { title, total: source.length, items: sourceItems } }
        : {}),
      ...(q.includeFailureState
        ? {
            failureStates: failureStates(
              settings,
              allowed,
              p.channelId ?? p.seedChannelId ?? p.inputs?.find((i) => i.kind === 'channel')?.id,
              job,
            ),
            ...(p.purpose === 'failure-probe' ? { failureProbe: { failureId: p.failureId } } : {}),
          }
        : {}),
    };
  });
  return { items, page: q.page, pageSize: q.pageSize, total };
}
