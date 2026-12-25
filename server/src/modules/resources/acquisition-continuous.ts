import { deniedChannel, targetedQuery } from './source-policy.ts';
import { channelCapacityReached } from './theaters.ts';
import type { DiscoverySummary } from './acquisition-context.ts';
import { policy, WorkError } from './policy.ts';
import { channels } from '../../db/schema/resources.ts';
import { inArray, and, eq } from 'drizzle-orm';
import { freshIds, ingest, admit, type Work } from './acquisition-context.ts';
import type { Video } from './provider.ts';
import { hasLongDuration, stageDurationExclusions } from './duration-policy.ts';
import { discoveryFingerprint } from './discovery-plan.ts';
import {
  verifyDiscoveryCandidate,
  remember,
  qualifies,
  type ReviewedCandidate,
} from './acquisition-verification.ts';
import { discoveryChannels, historicalSourceUnavailable } from './discovery-sources.ts';

type Yield = { addedChannels: number; addedVideos: number; duplicates: number };
type Lane = {
  baseline?: Yield;
  outcome?: Yield;
  type: string;
  query: number;
  region?: string;
  pages: number;
  token: string | null;
  done: boolean;
  tokens: string[];
};
type Page = { lane: number; nextToken: string | null };
type Found = ReviewedCandidate & { query: number };
interface Continuous {
  version: number;
  lanes: Lane[];
  lane: number;
  turn: string;
  pool: Found[];
  seen: string[];
  staged: Found[];
  pages: number;
  lastQuery: number;
  batches: number;
  batchAdded: number;
  cooldownUntil: number;
  rejected: number;
  phase: DiscoverySummary['phase'];
  limited?: boolean;
  settledPage?: { lane: number; added: number };
  page?: Page & { ids: string[] };
}
const POOL_LIMIT = 1000,
  SEEN_LIMIT = 30000,
  BATCH_DELAY = 60000;
function initialize(queries: string[], plan?: Work['params']['lanes']): Continuous {
  return {
    version: plan ? 2 : 1,
    lanes: plan
      ? plan.map((lane) => ({ ...lane, pages: 0, token: null, done: false, tokens: [] }))
      : ['video', 'channel'].flatMap((type) =>
          queries.map((_, query) => ({
            type,
            query,
            pages: 0,
            token: null,
            done: false,
            tokens: [],
          })),
        ),
    lane: 0,
    turn: 'scan',
    pool: [],
    seen: [],
    staged: [],
    pages: 0,
    lastQuery: -1,
    batches: 0,
    batchAdded: 0,
    cooldownUntil: 0,
    rejected: 0,
    phase: 'scan',
  };
}
function summary(state: Continuous, totalKeywords: number): DiscoverySummary {
  return {
    totalKeywords,
    processedKeywords: new Set(state.lanes.filter((lane) => lane.pages).map((lane) => lane.query))
      .size,
    completedKeywords: Array.from({ length: totalKeywords }, (_, query) => query).filter(
      (query) =>
        state.lanes.some((lane) => lane.query === query) &&
        state.lanes.filter((lane) => lane.query === query).every((lane) => lane.done),
    ).length,
    pages: state.pages,
    foundChannels: state.seen.length + state.staged.length,
    pendingChannels: state.pool.length + state.staged.length,
    pendingVerification: [...state.pool, ...state.staged].filter(
      (candidate) => !candidate.qualified,
    ).length,
    rejectedChannels: state.rejected,
    batches: state.batches,
    phase: state.phase,
  };
}

/** One network request per step. Only the caller's guarded commit writes business data and the checkpoint. */
export async function advanceContinuousDiscovery(w: Work) {
  const { cursor: nextCursor, counts: nextCounts, params } = w;
  const queries = params.queries ?? [];
  const scheduled = params.purpose === 'scheduled-discovery-v2';
  // Pre-fingerprint queued plans cannot be resumed safely after an operator edit.
  // The scheduler has always persisted startedAt for actual timed runs.
  if (
    scheduled &&
    params.planFingerprint === undefined &&
    policy(w.settings).schedule?.startedAt !== undefined
  )
    throw new WorkError('RESOURCE_POLICY_CHANGED');
  if (
    scheduled &&
    (!w.settings.config.autoDiscovery ||
      params.rulesVersion !== String(w.settings.rulesRevision) ||
      nextCursor.version !== 2 ||
      !params.lanes)
  )
    return;
  const state = (nextCursor.continuous ??= initialize(
    queries,
    scheduled ? params.lanes : undefined,
  )) as Continuous;
  const now = Date.now(),
    settings = w.settings.config;
  const inspected = new Set<string>(),
    knownChannels = new Set<string>();
  async function inspectChannels(ids: string[]) {
    const fresh = [...new Set(ids)].filter((id) => !inspected.has(id));
    if (!fresh.length) return;
    const rows = await w.db
      .select({ id: channels.id })
      .from(channels)
      .where(and(eq(channels.theater, w.settings.theater), inArray(channels.id, fresh)));
    for (const row of rows) knownChannels.add(row.id);
    for (const id of fresh) inspected.add(id);
  }
  await inspectChannels([...state.pool, ...state.staged].map((c) => c.id));
  const known = (id: string) => knownChannels.has(id) || deniedChannel(w.settings.config, id);
  const full = await channelCapacityReached(w.db, w.settings);
  function finish(
    phase: DiscoverySummary['phase'],
    {
      done = false,
      wait = 0,
      errorCode = null,
      apply,
    }: {
      done?: boolean;
      wait?: number;
      errorCode?: string | null;
      apply?: Work['apply'][number];
    } = {},
  ) {
    state.phase = phase;
    w.done = done;
    w.nextAt = now + wait;
    w.error = errorCode;
    w.apply.push(async (tx, current) => {
      await apply?.(tx, current);
      nextCounts.phase = state.phase;
      nextCounts.discovery = summary(state, queries.length);
    });
  }
  function queueStaged() {
    while (state.staged.length && state.pool.length < POOL_LIMIT) {
      const candidate = state.staged.shift()!;
      if (known(candidate.id) || state.seen.includes(candidate.id)) continue;
      if (state.seen.length >= SEEN_LIMIT) {
        state.limited = true;
        state.staged = [];
        break;
      }
      state.seen.push(candidate.id);
      state.pool.push(candidate);
    }
  }
  function completePage(page: Page) {
    const lane = state.lanes[page.lane];
    lane.tokens = remember(lane.tokens, page.nextToken);
    if (scheduled)
      state.settledPage = {
        lane: page.lane,
        added: nextCounts.addedChannels + nextCounts.addedVideos,
      };
    lane.pages++;
    lane.token = page.nextToken;
    lane.done = !page.nextToken;
    state.pages++;
    state.lane = (page.lane + 1) % state.lanes.length;
    state.turn = 'admit';
    delete state.page;
  }
  function pauseAfterBatch() {
    if (state.batchAdded >= w.settings.config.newChannelsPerRun) {
      state.batches++;
      state.batchAdded = 0;
      state.cooldownUntil = now + BATCH_DELAY;
      state.phase = 'batch_wait';
      w.nextAt = state.cooldownUntil;
    }
  }
  async function addVideoCandidates(videos: Video[], query: number) {
    const revision = w.settings.rulesRevision.toString();
    await inspectChannels(videos.map((video) => video.channelId));
    for (const video of videos) {
      if (!qualifies(w, video)) {
        nextCounts.excluded++;
        continue;
      }
      if (known(video.channelId)) continue;
      if (
        state.seen.includes(video.channelId) ||
        state.staged.some((candidate) => candidate.id === video.channelId)
      )
        continue;
      state.staged.push({
        id: video.channelId,
        query,
        evidence: video.id,
        durationEvidence: video.durationSeconds ?? undefined,
        qualified: true,
        rulesRevision: revision,
        reviewedAtRevision: String(w.settings.revision),
      });
    }
  }
  if (state.cooldownUntil > now) return finish('batch_wait', { wait: state.cooldownUntil - now });
  const pending = (candidate: Found) => {
    if (known(candidate.id)) return false;
    if (!historicalSourceUnavailable(w, candidate)) return true;
    if (!state.seen.includes(candidate.id) && state.seen.length < SEEN_LIMIT)
      state.seen.push(candidate.id);
    nextCounts.unavailable++;
    state.rejected++;
    return false;
  };
  state.pool = state.pool.filter(pending);
  state.staged = state.staged.filter(pending);
  queueStaged();
  if (scheduled && state.page) {
    const page = state.page;
    if (nextCursor.waitingAuthors && full)
      return finish('capacity_wait', { wait: BATCH_DELAY, errorCode: 'RESOURCE_CHANNEL_CAPACITY' });
    const before = state.settledPage?.added ?? nextCounts.addedChannels + nextCounts.addedVideos;
    if (
      !(await ingest(w, page.ids, 'discovery', {
        collectAuthors: true,
        onNewAuthor(id) {
          if (!state.seen.includes(id)) state.seen.push(id);
          state.batchAdded++;
        },
      }))
    )
      return;
    return finish('verify', {
      apply: async () => {
        if (nextCursor.waitingAuthors) {
          page.ids = nextCursor.fetched!.map((v) => v.id);
          state.settledPage = { lane: page.lane, added: before };
          state.phase = 'capacity_wait';
          w.error = 'RESOURCE_CHANNEL_CAPACITY';
          w.nextAt = now + BATCH_DELAY;
          return;
        }
        completePage(page);
        state.settledPage!.added = before;
        pauseAfterBatch();
      },
    });
  }
  if (state.page) {
    const page = state.page,
      ids = await freshIds(w.db, w.settings.theater, page.ids);
    const videos = ids.length ? await w.youtube.videos(ids) : [];
    stageDurationExclusions(w, videos);

    nextCounts.scanned += page.ids.length;
    nextCounts.duplicates += page.ids.length - ids.length;
    nextCounts.unavailable += ids.length - videos.length;
    await addVideoCandidates(videos, state.lanes[page.lane].query);
    completePage(page);
    queueStaged();
    return finish('verify');
  }
  if (scheduled && !state.pool.length && !state.staged.length && state.settledPage) {
    const page = state.settledPage;
    const lane = state.lanes[page.lane];
    // One scheduled page settles before the next search. Attribute only the
    // committed changes since that page started, including across lease resumes.
    const baseline = lane.baseline;
    if (baseline) {
      const prior = lane.outcome;
      lane.outcome = {
        addedChannels:
          (prior?.addedChannels ?? 0) + nextCounts.addedChannels - baseline.addedChannels,
        addedVideos: (prior?.addedVideos ?? 0) + nextCounts.addedVideos - baseline.addedVideos,
        duplicates: (prior?.duplicates ?? 0) + nextCounts.duplicates - baseline.duplicates,
      };
      delete lane.baseline;
    }
    lane.done ||=
      params.lanes![page.lane].singlePage === true ||
      lane.pages >= Math.min(2, settings.discoveryPages) ||
      nextCounts.addedVideos + nextCounts.addedChannels <= page.added;
    if (lane.done && (!full || nextCounts.addedChannels + nextCounts.addedVideos > page.added)) {
      const key = params.lanes![page.lane].key;
      w.apply.push(async (_tx, current) => {
        const schedule = (policy(current).schedule ??= {});
        if (
          params.planFingerprint !== undefined &&
          (params.planFingerprint !== discoveryFingerprint(current) ||
            params.slotAt !== schedule.startedAt)
        )
          throw new WorkError('RESOURCE_POLICY_CHANGED');
        (schedule.completed ??= {})[key] = now;
      });
    }
    delete state.settledPage;
    return finish('scan');
  }
  const remaining = !state.limited && state.lanes.some((lane) => !lane.done);
  if (!remaining && !state.pool.length && !state.staged.length)
    return finish(state.limited ? 'scan_limit' : 'completed', {
      done: true,
    });
  if (scheduled && full)
    return finish('capacity_wait', { wait: BATCH_DELAY, errorCode: 'RESOURCE_CHANNEL_CAPACITY' });
  if (
    (!scheduled || !state.pool.length) &&
    ((state.turn === 'scan' &&
      remaining &&
      state.pool.length < POOL_LIMIT &&
      !state.staged.length) ||
      !state.pool.length)
  ) {
    let index = state.lane;
    for (let i = 0; i < state.lanes.length && state.lanes[index].done; i++)
      index = (index + 1) % state.lanes.length;
    if (state.lanes[index].done)
      return finish('capacity_wait', { wait: BATCH_DELAY, errorCode: 'RESOURCE_CHANNEL_CAPACITY' });
    const lane = state.lanes[index],
      query = queries[lane.query];
    if (targetedQuery(w.settings.config, query)) throw new WorkError('RESOURCE_POLICY_CHANGED');
    if (scheduled)
      lane.baseline = {
        addedChannels: nextCounts.addedChannels,
        addedVideos: nextCounts.addedVideos,
        duplicates: nextCounts.duplicates,
      };
    const region = lane.region ?? params.searchRegions?.[lane.query];
    const page =
      lane.type === 'channel'
        ? await w.youtube.searchChannelsPage(query, lane.token ?? undefined, region)
        : await w.youtube.searchPage(query, {
            order: params.lanes?.[index]?.order ?? 'relevance',
            regionCode: region,
            pageToken: lane.token || undefined,
          });

    if (lane.type === 'video')
      state.page = { lane: index, ids: page.ids, nextToken: page.nextPageToken };
    else {
      nextCounts.scanned += page.ids.length;
      await inspectChannels(page.ids);
      state.staged.push(
        ...page.ids
          .filter(
            (id) =>
              !known(id) &&
              !state.seen.includes(id) &&
              !state.staged.some((candidate) => candidate.id === id),
          )
          .map((id) => ({ id, query: lane.query, qualified: false }))
          .filter(pending),
      );
      completePage({ lane: index, nextToken: page.nextPageToken });
      queueStaged();
    }
    return finish('scan');
  }
  if (full) {
    state.turn = 'scan';
    if (remaining && state.pool.length < POOL_LIMIT && !state.staged.length) return finish('scan');
    return finish('capacity_wait', { wait: BATCH_DELAY, errorCode: 'RESOURCE_CHANNEL_CAPACITY' });
  }
  let chosen: Found | undefined;
  for (let offset = 1; offset <= queries.length; offset++) {
    const query = (state.lastQuery + offset) % queries.length;
    chosen = state.pool.find((item) => item.query === query);
    if (chosen) break;
  }
  const candidate = chosen;
  if (!candidate) {
    state.turn = 'scan';
    if (scheduled || !remaining)
      return finish('verify', {
        wait: 60000,
        errorCode: 'RESOURCE_CIRCUIT_OPEN',
      });
    return finish('scan');
  }
  const discard = () => {
    state.pool = state.pool.filter((item) => item.id !== candidate.id);
    state.rejected++;
    state.turn = 'scan';
  };
  if (
    candidate.qualified &&
    (candidate.rulesRevision !== w.settings.rulesRevision.toString() ||
      candidate.reviewedAtRevision !== String(w.settings.revision) ||
      !hasLongDuration(candidate.durationEvidence ?? null))
  ) {
    candidate.qualified = false;
    delete candidate.uploads;
    delete candidate.ids;
  }
  if (!candidate.qualified) {
    if (scheduled && !candidate.metadata) {
      const batch = state.pool.filter((c) => !c.metadata).slice(0, 50);
      const found = await discoveryChannels(
        w,
        batch.map((c) => c.id),
      );
      if (!found) return finish('verify');
      const entries = new Map(found.map((entry) => [entry.metadata.id, entry]));
      for (const item of batch) {
        const entry = entries.get(item.id);
        if (entry?.uploads && entry.metadata.videoCount !== '0') Object.assign(item, entry);
        else {
          state.pool = state.pool.filter((c) => c.id !== item.id);
          nextCounts.unavailable++;
          state.rejected++;
        }
      }
      return finish('verify');
    }
    await verifyDiscoveryCandidate(w, candidate);
    if (candidate.rejected) discard();
    state.lastQuery = candidate.query;
    state.turn = 'scan';
    return finish('verify');
  }
  const entries =
    scheduled && candidate.metadata
      ? [
          {
            metadata: candidate.metadata,
            uploads: candidate.uploads ?? null,
            country: candidate.country,
            defaultLanguage: candidate.defaultLanguage,
          },
        ]
      : await discoveryChannels(w, [candidate.id]);

  if (!entries) return finish('verify');
  if (!entries.length || entries[0].metadata.id !== candidate.id) {
    discard();
    nextCounts.unavailable++;
    return finish('verify');
  }
  return finish('admit', {
    apply: async (tx, current) => {
      if (await channelCapacityReached(tx, current)) {
        state.phase = 'capacity_wait';
        w.nextAt = now + BATCH_DELAY;
        w.error = 'RESOURCE_CHANNEL_CAPACITY';
        return;
      }
      if (candidate.rulesRevision !== current.rulesRevision.toString()) {
        candidate.qualified = false;
        state.phase = 'verify';
        return;
      }
      if (await admit(tx, w, current, entries[0], true)) {
        state.batchAdded++;
      }
      state.pool = state.pool.filter((item) => item.id !== candidate.id);
      state.lastQuery = candidate.query;
      state.turn = 'scan';
      pauseAfterBatch();
    },
  });
}
