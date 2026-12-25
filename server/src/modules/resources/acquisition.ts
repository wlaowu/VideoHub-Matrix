import { deniedChannel, targetedQuery } from './source-policy.ts';
import { and, eq, inArray, sql, desc, lte, or, isNull, count, ne } from 'drizzle-orm';
import {
  resourceCache,
  searchCache,
  resourceJobs,
  videos,
  channels,
} from '../../db/schema/resources.ts';
import { resourceSchemas } from '../../../packages/business-contracts/src/resource-library-v1.ts';
import { classify } from './classification.ts';
import {
  admit,
  catalogChanged,
  freshIds,
  watermark,
  identity,
  ingest,
  type Work,
  type Candidate,
} from './acquisition-context.ts';
import { verify, knownChannel } from './acquisition-verification.ts';
import { WorkError, hash, policy, lockLease, checkReady } from './policy.ts';
import { publicVideo, ProviderError, videoMetadata } from './provider.ts';
import { discovery, sync } from './acquisition-discovery.ts';
import { statistics } from './acquisition-statistics.ts';
import { endpointSample } from './endpoint-probes.ts';
import {
  durationExclusion,
  excludedVideoIds,
  hasLongDuration,
  longResource,
  stageDurationExclusions,
  storeDurationExclusions,
} from './duration-policy.ts';

async function preview(w: Work, id: string) {
  const { cursor, counts, youtube } = w,
    state = (cursor.previewState ??= {});
  counts.phase = 'channel-preview';
  if (deniedChannel(w.settings.config, id, state.entry?.metadata.title))
    throw new WorkError('RESOURCE_CHANNEL_PAUSED');
  if (!state.entry) {
    const channel = await knownChannel(w, id);
    if (channel?.sourceBlocked) throw new WorkError('RESOURCE_CHANNEL_PAUSED');
    if (channel) {
      const select = () =>
        w.db
          .select()
          .from(videos)
          .where(
            and(
              eq(videos.theater, w.settings.theater),
              eq(videos.channelId, id),
              isNull(videos.sourceHold),
              longResource,
            ),
          );
      const latest = await select().orderBy(desc(videos.publishedAt), videos.id).limit(3);
      const popular = await select()
        .orderBy(sql`${videos.viewCount} desc nulls last`, videos.id)
        .limit(3);
      if (latest.length) {
        cursor.preview = {
          channel: resourceSchemas.Channel.strip().parse(channel.metadata),
          source: 'local',
          items: [...new Map([...latest, ...popular].map((v) => [v.id, v])).values()].map((v) => ({
            video: resourceSchemas.Video.strip().parse(v.metadata),
            matches: v.matches,
            lanes: [
              ...(latest.some((r) => r.id === v.id) ? ['latest'] : []),
              ...(popular.some((r) => r.id === v.id) ? ['popular'] : []),
            ],
          })),
        };
        delete cursor.previewState;
        return;
      }
    }
    [state.entry] = await youtube.channels({ id });
    if (!state.entry) throw new WorkError('RESOURCE_NOT_FOUND');
  } else if (!state.latest) {
    state.latest = state.entry.uploads
      ? (await youtube.playlist(state.entry.uploads)).items
          .flatMap((i) => i.contentDetails?.videoId ?? [])
          .slice(0, 3)
      : [];
  } else if (!state.popular) {
    state.popular = (
      await youtube.searchPage('', {
        channelId: id,
        order: 'viewCount',
        publishedAfter: new Date(Date.now() - 30 * 86400000).toISOString(),
        maxResults: 3,
      })
    ).ids.slice(0, 3);
  } else {
    const ids = await freshIds(w.db, w.settings.theater, [...state.latest, ...state.popular]);
    const items = ids.length ? await youtube.videos(ids) : [];
    stageDurationExclusions(w, items);
    cursor.preview = {
      channel: state.entry.metadata,
      source: 'youtube',
      items: items
        .filter((v) => v.channelId === id && !durationExclusion(v))
        .map((v) => ({
          video: publicVideo(v),
          lanes: [
            ...(state.latest!.includes(v.id) ? ['latest'] : []),
            ...(state.popular!.includes(v.id) ? ['popular'] : []),
          ],
          matches: classify(v, w.settings.rules, 'discovery', false).matches,
        })),
    };
    delete cursor.previewState;
    return;
  }
  w.done = false;
}
async function imports(w: Work) {
  const { params, cursor, counts } = w,
    inputs = params.inputs ?? [],
    index = cursor.index ?? 0,
    input = inputs[index];
  if (!input) return;
  if (params.purpose === 'channel-preview') return preview(w, input.id);
  counts.phase = params.purpose === 'channel-collect' ? 'channel-verification' : 'import';
  if (input.kind === 'video') {
    if (input.format === 'shorts') {
      counts.excluded++;
      counts.scanned++;
      cursor.durationImportError ??= 'RESOURCE_SHORTS_UNSUPPORTED';
      w.apply.push(async (tx, current) => {
        const [id] = await freshIds(tx, current.theater, [input.id], watermark(w));
        if (id) await storeDurationExclusions(tx, current.theater, new Map([[id, 'shorts']]));
      });
    } else if (!(await ingest(w, [input.id], 'import'))) return;
  } else {
    const all = (cursor.verifications ??= {});
    let candidate: Candidate = (all[index] ??= { id: input.id });
    if (input.kind === 'handle' && candidate.id.startsWith('@')) {
      const [entry] = await w.youtube.channels({ forHandle: input.id });
      if (!entry) throw new WorkError('RESOURCE_NOT_FOUND');
      candidate = all[index] = { id: entry.metadata.id, ...entry };
      w.done = false;
      return;
    }
    const ch = await knownChannel(w, candidate.id);
    if (!ch) await verify(w, candidate);
    if (params.purpose === 'channel-collect') cursor.verification = candidate;
    if (candidate.rejected) {
      counts.scanned++;
      counts.excluded++;
      counts.phase = 'channel-not-qualified';
    } else if (ch || candidate.qualified) {
      const metadata = ch
        ? resourceSchemas.Channel.strip().parse(ch.metadata)
        : candidate.metadata!;
      (cursor.sources ??= {})[index] = identity('channel', metadata);
      w.apply.push(async (tx, current) => {
        if (
          !(await admit(
            tx,
            w,
            current,
            {
              metadata,
              uploads: candidate.uploads ?? null,
              country: candidate.country,
              defaultLanguage: candidate.defaultLanguage,
            },
            true,
          )) &&
          !ch
        )
          throw new WorkError('RESOURCE_CHANNEL_CAPACITY');
      });
    } else {
      w.done = false;
      return;
    }
  }
  // Progress and catalog writes are committed together.
  w.apply.push(async (_tx, current) => {
    const deferred = cursor.failureDeferred as Record<string, { failureId: string }> | undefined;
    counts.completedInputs++;
    if (deferred && deferred[index]) delete deferred[index];
    cursor.index = cursor.scannedInputs === inputs.length ? inputs.length : index + 1;
    w.done = cursor.index >= inputs.length;
    if (w.done && deferred && Object.keys(deferred).length) {
      cursor.scannedInputs = inputs.length;
      const faults = policy(current).failureCircuits ?? {};
      const ready = Object.entries(deferred).find(
        ([, e]) => faults[e.failureId]?.phase === 'closed',
      );
      if (ready) cursor.index = Number(ready[0]);
      else {
        const [idx, entry] = Object.entries(deferred)[0];
        cursor.index = Number(idx);
        cursor.blockedBy = entry.failureId;
        w.error = 'RESOURCE_CIRCUIT_OPEN';
        w.nextAt = Math.max(Date.now() + 60000, faults[entry.failureId]?.nextProbeAt ?? 0);
      }
      w.done = false;
    }
    if (w.done && !w.error) w.error = cursor.durationImportError ?? null;
  });
}
async function search(w: Work) {
  const { params, cursor, counts } = w,
    query = params.query!;
  if (targetedQuery(w.settings.config, query)) throw new WorkError('RESOURCE_POLICY_CHANGED');
  if (params.target === 'channel') {
    counts.phase = 'channel-search';
    if (!cursor.channelIds) {
      cursor.channelIds = (
        await w.youtube.searchChannelsPage(query, undefined, params.regionCode)
      ).ids.filter((id) => !deniedChannel(w.settings.config, id));
      w.done = false;
      return;
    }
    const entries = cursor.channelIds.length
      ? await w.youtube.channels({ id: cursor.channelIds.join(',') })
      : [];
    cursor.channelResults = entries
      .filter((e) => !deniedChannel(w.settings.config, e.metadata.id, e.metadata.title))
      .map((r) => r.metadata);
    counts.scanned = entries.length;
    return;
  }
  counts.phase = 'search';
  const [version] = await w.db
    .select({ generation: resourceCache.credentialVersion })
    .from(resourceCache)
    .where(eq(resourceCache.theater, w.settings.theater));
  const key = hash(
    JSON.stringify([
      'video-duration-long-v1',
      w.settings.theater,
      ...(params.regionCode ? [params.regionCode] : []),
      query,
      version.generation.toString(),
    ]),
  );
  if (!cursor.ids) {
    const result = await w.db.transaction(async (tx) => {
      const { settings } = await lockLease(tx, w.j);
      await checkReady(tx, settings, w.j, w.settings.encryptedCredential);
      const [cached] = await tx
        .select()
        .from(searchCache)
        .where(and(eq(searchCache.theater, w.settings.theater), eq(searchCache.cacheKey, key)))
        .for('update');
      if (
        !params.forceRefresh &&
        cached?.jobId &&
        Date.parse(cached.expiresAt ?? '') > Date.now()
      ) {
        const [source] = await tx
          .select({ results: resourceJobs.results })
          .from(resourceJobs)
          .where(
            and(
              eq(resourceJobs.theater, w.settings.theater),
              eq(resourceJobs.id, cached.jobId),
              eq(resourceJobs.state, 'succeeded'),
            ),
          );
        if (source) {
          await tx
            .update(searchCache)
            .set({ lastAccess: sql`now()` })
            .where(and(eq(searchCache.theater, w.settings.theater), eq(searchCache.cacheKey, key)));
          return { kind: 'hit', ids: cached.ids, results: source.results } as const;
        }
      }
      if (
        cached?.fillOwner &&
        cached.fillOwner !== w.j.id &&
        Date.parse(cached.leaseUntil ?? '') > Date.now()
      ) {
        const [active] = await tx
          .select({ id: resourceJobs.id })
          .from(resourceJobs)
          .where(
            and(
              eq(resourceJobs.theater, w.settings.theater),
              eq(resourceJobs.id, cached.fillOwner),
              inArray(resourceJobs.state, ['running', 'queued']),
            ),
          );
        if (active) return { kind: 'wait' } as const;
      }
      if (!cached) {
        const [{ n }] = await tx
          .select({ n: count() })
          .from(searchCache)
          .where(eq(searchCache.theater, w.settings.theater));
        if (n >= 1000) {
          const [old] = await tx
            .select({ key: searchCache.cacheKey })
            .from(searchCache)
            .where(
              and(
                eq(searchCache.theater, w.settings.theater),
                or(isNull(searchCache.fillOwner), lte(searchCache.leaseUntil, sql`now()`)),
              ),
            )
            .orderBy(searchCache.lastAccess, searchCache.cacheKey)
            .limit(1);
          if (!old) return { kind: 'miss' } as const;
          await tx
            .delete(searchCache)
            .where(
              and(eq(searchCache.theater, w.settings.theater), eq(searchCache.cacheKey, old.key)),
            );
        }
      }
      const reservation = {
        fillOwner: w.j.id,
        leaseUntil: sql`now()+interval '120 seconds'`,
        jobId: null,
        expiresAt: null,
        lastAccess: sql`now()`,
      };
      await tx
        .insert(searchCache)
        .values({
          theater: w.settings.theater,
          cacheKey: key,
          credentialVersion: version.generation,
          ...reservation,
        })
        .onConflictDoUpdate({ target: searchCache.cacheKey, set: reservation });
      return { kind: 'miss' } as const;
    });
    if (result.kind === 'wait') {
      w.nextAt = Date.now() + 1000;
      w.done = false;
      return;
    }
    if (result.kind === 'hit') {
      const rows = result.ids.length
        ? await w.db
            .select({ id: videos.id, metadata: videos.metadata })
            .from(videos)
            .where(
              and(
                eq(videos.theater, w.settings.theater),
                inArray(videos.id, result.ids),
                longResource,
              ),
            )
        : [];
      const found = new Map(
        result.results.map((v) => {
          const raw = resourceSchemas.Video.strip().parse(v);
          return [raw.id, raw];
        }),
      );
      for (const row of rows) found.set(row.id, resourceSchemas.Video.strip().parse(row.metadata));
      const blocked = await excludedVideoIds(w.db, w.settings.theater, result.ids);
      w.results = result.ids.flatMap((id) => {
        const video = found.get(id);
        return video && hasLongDuration(video.durationSeconds) && !blocked.has(id) ? [video] : [];
      });
      counts.scanned = result.ids.length;
      counts.duplicates = rows.length;
      counts.unavailable = result.ids.length - w.results.length;
      return;
    }
    cursor.ids = (await w.youtube.searchPage(query, { regionCode: params.regionCode })).ids;
    cursor.searchFetchedAt = Date.now();
    w.done = false;
    return;
  }
  const ids = cursor.ids;
  const known = ids.length
    ? await w.db
        .select({ id: videos.id, metadata: videos.metadata })
        .from(videos)
        .where(and(eq(videos.theater, w.settings.theater), inArray(videos.id, ids), longResource))
    : [];
  const fresh = await w.youtube.videos(await freshIds(w.db, w.settings.theater, ids));
  stageDurationExclusions(w, fresh);
  const found = new Map([
    ...fresh.filter((v) => !durationExclusion(v)).map((v) => [v.id, publicVideo(v)] as const),
    ...known.map((v) => [v.id, resourceSchemas.Video.strip().parse(v.metadata)] as const),
  ]);
  w.results = ids.flatMap((id) => found.get(id) ?? []);
  counts.scanned = ids.length;
  counts.duplicates = known.length;
  counts.unavailable = ids.length - found.size;
  w.apply.push(async (tx) => {
    const at = Number(cursor.searchFetchedAt ?? Date.now());
    const row = {
      cacheKey: key,
      credentialVersion: version.generation,
      jobId: w.j.id,
      ids,
      bytes:
        Buffer.byteLength(JSON.stringify(ids)) + Buffer.byteLength(JSON.stringify(w.results)) + 256,
      fetchedAt: new Date(at).toISOString(),
      expiresAt: new Date(at + (ids.length ? 900000 : 60000)).toISOString(),
      lastAccess: new Date().toISOString(),
    };
    const [{ bytes }] = await tx
      .select({ bytes: sql<number>`coalesce(sum(${searchCache.bytes}),0)`.mapWith(Number) })
      .from(searchCache)
      .where(and(eq(searchCache.theater, w.settings.theater), ne(searchCache.cacheKey, key)));
    if (bytes + row.bytes > 32 * 1024 * 1024) {
      await tx
        .delete(searchCache)
        .where(
          and(
            eq(searchCache.theater, w.settings.theater),
            eq(searchCache.cacheKey, key),
            eq(searchCache.fillOwner, w.j.id),
          ),
        );
      return;
    }
    await tx
      .update(searchCache)
      .set({ ...row, fillOwner: null, leaseUntil: null })
      .where(
        and(
          eq(searchCache.theater, w.settings.theater),
          eq(searchCache.cacheKey, key),
          eq(searchCache.fillOwner, w.j.id),
        ),
      );
  });
}
export async function execute(w: Work) {
  switch (w.j.kind) {
    case 'import':
      return imports(w);
    case 'search':
      return search(w);
    case 'sync':
      return sync(w);
    case 'discovery':
      return discovery(w);
    case 'refresh': {
      if (w.params.purpose === 'statistics-refresh') return statistics(w);
      if (w.params.purpose !== 'failure-probe') throw new WorkError('RESOURCE_POLICY_CHANGED');
      const fault = policy(w.settings).failureCircuits?.[String(w.params.failureId)];
      if (!fault || fault.phase === 'closed' || (fault.probeJobId && fault.probeJobId !== w.j.id))
        throw new WorkError('RESOURCE_FAILURE_NOT_FOUND');
      if (fault.scope === 'endpoint') {
        const sample = await endpointSample(w.db, w.settings, fault);
        if (!sample) throw new WorkError('RESOURCE_PROBE_NO_SOURCE');
        await w.youtube.request(fault.method, sample);
        return;
      }
      if (fault.scope === 'playlist' && fault.channelId) {
        const [entry] = await w.youtube.channels({ id: fault.channelId });
        if (!entry?.uploads)
          throw new ProviderError('source', 'playlistNotFound', fault.method, fault.params);
        await w.youtube.playlist(entry.uploads);
        w.apply.push(async (tx) => {
          await tx
            .update(channels)
            .set({
              metadata: {
                ...entry.metadata,
                _country: entry.country,
                _defaultLanguage: entry.defaultLanguage,
                _uploads: entry.uploads,
              },
              fetchedAt: sql`now()`,
            })
            .where(
              and(eq(channels.theater, w.settings.theater), eq(channels.id, fault.channelId!)),
            );
          await catalogChanged(tx, w.settings.theater);
        });
        return;
      }
      const [source] =
        fault.method === 'search' && !w.settings.config.queries.length
          ? await w.db
              .select({ id: channels.id })
              .from(channels)
              .where(
                and(
                  eq(channels.theater, w.settings.theater),
                  eq(channels.state, 'active'),
                  eq(channels.sourceBlocked, false),
                ),
              )
              .orderBy(channels.id)
              .limit(1)
          : [];
      if (fault.method === 'search' && !w.settings.config.queries[0] && !source)
        throw new WorkError('RESOURCE_PROBE_NO_SOURCE');
      const search =
        fault.method === 'search'
          ? {
              part: 'snippet',
              type: 'video',
              maxResults: 1,
              ...(w.settings.config.queries[0]
                ? { q: w.settings.config.queries[0] }
                : { channelId: source?.id }),
            }
          : fault.params;
      await w.youtube.request(fault.method, search);
      return;
    }
    case 'test': {
      const id = w.params.videoId!;
      if (!/^[\w-]{11}$/.test(id)) throw new WorkError('RESOURCE_INPUT_INVALID');
      const reqParams = {
        part: 'snippet,statistics,contentDetails,status',
        id,
        maxResults: 50,
      };
      const page = await w.youtube.request('videos', reqParams);
      const candidates = page.items.filter(
        (i) => i.snippet && (!i.status?.privacyStatus || i.status.privacyStatus === 'public'),
      );
      w.results = candidates.map((i) => {
        try {
          return publicVideo(videoMetadata(i));
        } catch {
          throw new ProviderError('transient', 'upstreamInvalid', 'videos', reqParams);
        }
      });
      w.counts.phase = 'test';
      w.counts.scanned = 1;
      w.counts.matched = page.items.filter(
        (i) => !i.status?.privacyStatus || i.status.privacyStatus === 'public',
      ).length;
      w.counts.excluded = 1 - w.counts.matched;
      w.counts.totalInputs = 1;
      w.counts.completedInputs = 1;
      return;
    }
  }
}
