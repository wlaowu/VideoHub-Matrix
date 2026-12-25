import { targetedQuery, deniedChannel } from './source-policy.ts';
import { scanHours } from './channel-scans.ts';
import { channelCapacityReached } from './theaters.ts';
import { eq, and, sql } from 'drizzle-orm';
import { channels } from '../../db/schema/resources.ts';
import { advanceContinuousDiscovery } from './acquisition-continuous.ts';
import { discoveryFingerprint } from './discovery-plan.ts';
import { admit, ingest, type Candidate, type Work } from './acquisition-context.ts';
import { knownChannel, remember, verifyDiscoveryCandidate } from './acquisition-verification.ts';
import { historicalSourceUnavailable } from './discovery-sources.ts';
import { policy, WorkError } from './policy.ts';

const day = 86400000,
  iso = (n: number) => new Date(n).toISOString();
export async function sync(w: Work) {
  const { params, cursor, counts, settings } = w,
    id = params.channelId!;
  const channel = await knownChannel(w, id);
  if (channel?.state !== 'active' || channel.sourceBlocked)
    throw new WorkError('RESOURCE_CHANNEL_PAUSED');
  const rescan = params.ruleRescan === true;
  if (
    rescan &&
    (channel.ruleRescanRevision === null ||
      params.ruleRescanRevision !== String(channel.ruleRescanRevision))
  )
    throw new WorkError('RESOURCE_POLICY_CHANGED');
  const automatic = policy(settings).automation?.enabled;
  const lane = (cursor.phase ??= params.lane ?? 'latest');
  cursor.until ??= Date.now();
  const previous = channel.lastScanAt ? Date.parse(channel.lastScanAt) : null;
  cursor.backfill ??=
    !rescan &&
    lane === 'latest' &&
    (params.trigger === 'initial' ||
      (channel.backfillPending && previous === null) ||
      (params.trigger === 'resume' && (previous === null || cursor.until - previous > 3 * day)));
  cursor.coverageGap ??= previous !== null && previous < cursor.until - 30 * day;
  cursor.since ??= rescan
    ? cursor.until - 7 * day
    : lane === 'popular'
      ? cursor.until - settings.config.popularDays * day
      : cursor.backfill
        ? cursor.until - 30 * day
        : Math.max(
            cursor.until - 30 * day,
            Math.min(
              cursor.until - 3 * day,
              previous === null ? cursor.until - 3 * day : previous - 6 * 3600000,
            ),
          );
  counts.phase = lane;
  if (!cursor.page) {
    if (lane === 'latest') {
      cursor.uploads ??= String(channel.metadata._uploads ?? '');
      if (!cursor.uploads) {
        const [entry] = await w.youtube.channels({ id });
        if (!entry?.uploads) throw new WorkError('RESOURCE_NOT_FOUND');
        cursor.uploads = entry.uploads;
        w.apply.push(async (tx) => {
          await tx
            .update(channels)
            .set({
              metadata: {
                ...channel.metadata,
                _country: entry.country ?? channel.metadata._country,
                _defaultLanguage: entry.defaultLanguage ?? channel.metadata._defaultLanguage,
                _uploads: entry.uploads,
              },
            })
            .where(and(eq(channels.theater, w.settings.theater), eq(channels.id, id)));
        });
        w.done = false;
        return;
      }
      const page = await w.youtube.playlist(cursor.uploads, cursor.pageToken);
      // Playlist order is not guaranteed. Require two entirely old pages.
      // Missing/malformed dates need video details before we can reject them.
      const recent = page.items.filter((item) => {
        const at = Date.parse(item.contentDetails?.videoPublishedAt ?? '');
        return !Number.isFinite(at) || at >= cursor.since!;
      });
      const allOld = page.items.length > 0 && recent.length === 0;
      cursor.page = {
        ids: [
          ...new Set(recent.flatMap((i) => i.contentDetails?.videoId?.match(/^[\w-]{11}$/) ?? [])),
        ],
        nextPageToken: allOld && cursor.previousPageOld === true ? null : page.nextPageToken,
      };
      cursor.previousPageOld = allOld;
    } else
      cursor.page = await w.youtube.searchPage('', {
        channelId: id,
        order: 'viewCount',
        publishedAfter: iso(cursor.since),
        publishedBefore: iso(cursor.until),
        pageToken: cursor.pageToken,
      });
    cursor.tokens = remember(cursor.tokens ?? [], cursor.page.nextPageToken);
    w.done = false;
    return;
  }
  if (
    !(await ingest(w, cursor.page.ids, lane, {
      since: cursor.since,
      until: cursor.until,
      channelId: id,
      recentSince: cursor.backfill ? cursor.until - 3 * day : undefined,
      limit:
        lane === 'popular'
          ? Math.max(0, settings.config.popularLimit - (cursor.added ?? 0))
          : undefined,
    }))
  )
    return;
  cursor.pageToken = cursor.page.nextPageToken;
  delete cursor.page;
  cursor.pages = (cursor.pages ?? 0) + 1;
  const before = counts.addedVideos;
  w.apply.push(async (tx, current) => {
    cursor.added = (cursor.added ?? 0) + counts.addedVideos - before;
    if (rescan) {
      // Keep the checkpoint on the same job. Do not touch normal scan watermarks,
      // parent/initial-scan flags or quiet counters when revisiting older uploads.
      w.done = !cursor.pageToken;
      counts.phase = '规则变更补扫';
      if (!w.done) {
        if (cursor.pages! % 3 === 0) w.nextAt = Date.now() + 60000;
        return;
      }
      await tx
        .update(channels)
        .set({ ruleRescanRevision: null })
        .where(
          and(
            eq(channels.theater, current.theater),
            eq(channels.id, id),
            eq(channels.ruleRescanRevision, BigInt(params.ruleRescanRevision!)),
          ),
        );
      return;
    }
    const truncated = cursor.backfill && cursor.pages! >= 3 && !!cursor.pageToken;
    const finished =
      !!truncated ||
      !cursor.pageToken ||
      (lane === 'popular' &&
        (cursor.added >= settings.config.popularLimit ||
          cursor.pages! >= (automatic ? 1 : settings.config.discoveryPages)));
    w.done = finished;
    if (!finished) return;
    if (lane === 'popular') {
      const a = (policy(current).automation ??= {});
      (a.popularChecks ??= {})[id] = Date.now();
    } else {
      counts.phase = [
        cursor.backfill ? '首次或恢复回溯' : '增量巡检',
        truncated ? '回溯已截断' : '',
        cursor.coverageGap ? '超过 30 天的缺口未覆盖' : '',
      ]
        .filter(Boolean)
        .join(' · ');
      const end = cursor.until!;
      const miss =
        truncated || cursor.coverageGap
          ? channels.quietScans
          : sql`least(3,${channels.quietScans}+1)`;
      const quiet = cursor.latestMatch ? 0 : miss;
      const interval = scanHours(current.theater, current.config.syncHours, quiet);
      await tx
        .update(channels)
        .set({
          lastScanAt: truncated ? channel.lastScanAt : iso(end),
          backfillPending: false,
          scanParentId: null,
          quietScans: quiet,
          nextScanAt: sql`${iso(end)}::timestamptz + (${interval})::integer * interval '1 hour'`,
        })
        .where(and(eq(channels.theater, w.settings.theater), eq(channels.id, id)));
    }
  });
}
type Exploration = {
  query: number;
  pages: number;
  pageToken?: string;
  pending: Candidate[];
  seen: string[];
  checked: number;
  unverified?: number;
};
async function explore(w: Work) {
  const { cursor, counts, params, settings } = w,
    qs = params.queries ?? [],
    seeded = params.purpose === 'channel-explore';
  if (
    seeded &&
    params.seedChannelId &&
    (deniedChannel(settings.config, params.seedChannelId) ||
      (await knownChannel(w, params.seedChannelId))?.sourceBlocked)
  )
    throw new WorkError('RESOURCE_CHANNEL_PAUSED');
  const state = (cursor.exploration ??= {
    query: 0,
    pages: 0,
    pending: [],
    seen: [],
    checked: 0,
  }) as Exploration;
  counts.phase = 'channel-exploration';
  const pending = [];
  for (const candidate of state.pending) {
    if (historicalSourceUnavailable(w, candidate) && !(await knownChannel(w, candidate.id))) {
      counts.unavailable++;
    } else pending.push(candidate);
  }
  state.pending = pending;
  if (
    counts.addedChannels >= (seeded ? 5 : settings.config.newChannelsPerRun) ||
    state.checked >= (seeded ? 10 : Math.min(100, settings.config.newChannelsPerRun * 5)) ||
    (await channelCapacityReached(w.db, settings))
  ) {
    state.unverified = state.pending.length;
    return;
  }
  const candidate = state.pending[0];
  if (!candidate) {
    if (state.query >= qs.length) return;
    if (targetedQuery(settings.config, qs[state.query]))
      throw new WorkError('RESOURCE_POLICY_CHANGED');
    const page = await w.youtube.searchChannelsPage(
      qs[state.query],
      state.pageToken,
      params.searchRegions?.[state.query],
    );
    for (const id of page.ids)
      if (!state.seen.includes(id)) {
        state.seen.push(id);
        state.pending.push({ id });
      }
    state.pages++;
    if (!page.nextPageToken || state.pages >= (seeded ? 1 : settings.config.discoveryPages)) {
      state.query++;
      state.pages = 0;
      delete state.pageToken;
    } else state.pageToken = page.nextPageToken;
    w.done = !state.pending.length && state.query >= qs.length;
    return;
  }
  const discard = () => {
    state.pending = state.pending.filter((c) => c.id !== candidate.id);
  };
  w.done = false;
  if (deniedChannel(settings.config, candidate.id) || (await knownChannel(w, candidate.id))) {
    counts.duplicates++;
    discard();
    return;
  }
  await verifyDiscoveryCandidate(w, candidate);
  if (candidate.rejected) {
    counts.excluded++;
    counts.scanned++;
    state.checked++;
    discard();
  }
  if (candidate.qualified)
    w.apply.push(async (tx, current) => {
      await admit(
        tx,
        w,
        current,
        {
          metadata: candidate.metadata!,
          uploads: candidate.uploads ?? null,
          country: candidate.country,
          defaultLanguage: candidate.defaultLanguage,
        },
        true,
      );
      counts.scanned++;
      state.checked++;
      discard();
    });
}
export async function discovery(w: Work) {
  if (w.params.continuous) {
    const { planFingerprint, slotAt, lanes } = w.params;
    const scheduled = w.params.purpose === 'scheduled-discovery-v2';
    if (
      scheduled &&
      planFingerprint !== undefined &&
      (planFingerprint !== discoveryFingerprint(w.settings) ||
        policy(w.settings).schedule?.startedAt !== slotAt ||
        !w.settings.config.autoDiscovery)
    )
      throw new WorkError('RESOURCE_POLICY_CHANGED');
    await advanceContinuousDiscovery(w);
    // The continuous worker persists completed[key] in an earlier apply callback.
    // Advance only the acknowledged prefix, in that same lease-guarded transaction.
    if (scheduled && planFingerprint !== undefined && lanes && w.settings.theater === 'en') {
      w.apply.push(async (_tx, current) => {
        const schedule = policy(current).schedule;
        if (!schedule || schedule.fingerprint !== planFingerprint || schedule.startedAt !== slotAt)
          throw new WorkError('RESOURCE_POLICY_CHANGED');
        for (const lane of lanes) {
          if (lane.resumeAt === undefined || !schedule.completed?.[lane.key]) break;
          schedule.nextLane = lane.resumeAt;
        }
      });
    }
    return;
  }
  if (policy(w.settings).automation?.enabled || w.params.purpose === 'channel-explore')
    return explore(w);
  const { cursor, counts, settings } = w,
    qs = w.params.queries ?? [],
    query = qs[cursor.index ?? 0];
  counts.phase = 'discovery';
  if (
    !query ||
    counts.addedChannels >= settings.config.newChannelsPerRun ||
    (await channelCapacityReached(w.db, settings))
  )
    return;
  if (targetedQuery(settings.config, query)) throw new WorkError('RESOURCE_POLICY_CHANGED');
  const regionCode = w.params.searchRegions?.[cursor.index ?? 0];
  const filter = regionCode ? JSON.stringify([regionCode, query]) : query;
  const last = policy(settings).queries?.[filter];
  cursor.since ??= last?.since ?? Date.now() - settings.config.popularDays * day;
  if (!cursor.page) {
    cursor.page = await w.youtube.searchPage(query, {
      regionCode,
      order: 'date',
      publishedAfter: iso(cursor.since),
      pageToken: cursor.pageToken ?? last?.pageToken,
    });
    cursor.tokens = remember(cursor.tokens ?? [], cursor.page.nextPageToken);
    w.done = false;
    return;
  }
  if (
    !(await ingest(w, cursor.page.ids, 'discovery', {
      since: cursor.since,
      until: Date.now(),
      channels: settings.config.newChannelsPerRun - counts.addedChannels,
    }))
  )
    return;
  const page = cursor.page;
  delete cursor.page;
  const since = cursor.since;
  w.apply.push(async (_tx, current) => {
    const queries = (policy(current).queries ??= {});
    queries[filter] = {
      since: page.nextPageToken ? since : Date.now() - settings.config.popularDays * day,
      pageToken: page.nextPageToken,
    };
    cursor.pages = (cursor.pages ?? 0) + 1;
    cursor.pageToken = page.nextPageToken;
    if (!page.nextPageToken || cursor.pages >= settings.config.discoveryPages) {
      cursor.index = (cursor.index ?? 0) + 1;
      delete cursor.since;
      delete cursor.pageToken;
      delete cursor.tokens;
      delete cursor.pages;
    }
    w.done =
      counts.addedChannels >= settings.config.newChannelsPerRun || (cursor.index ?? 0) >= qs.length;
  });
}
