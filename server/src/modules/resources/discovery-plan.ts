import { targetedQuery } from './source-policy.ts';
import { createHash } from 'node:crypto';
import type { Settings } from './theaters.ts';

import { englishSearchRegions } from '../../../packages/business-contracts/src/resource-library-v1.ts';

type Region = (typeof englishSearchRegions)[number];
export type SearchLane = {
  region?: Region;
  type: 'video' | 'channel';
  query: number;
  key: string;
  resumeAt?: number;
  singlePage?: boolean;
  order?: 'date' | 'relevance';
};
export type DiscoverySchedule = {
  startedAt?: number;
  fingerprint?: string;
  nextLane?: number;
  completed?: Record<string, number>;
};

function normalizedQueries(settings: Settings) {
  return [
    ...new Set(
      settings.config.queries
        .filter((q) => !targetedQuery(settings.config, q))
        .map((q) => q.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')),
    ),
  ];
}

export function discoveryFingerprint(settings: Settings, queries = normalizedQueries(settings)) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        settings.theater === 'en' ? ['rotation-v4', englishSearchRegions] : 'rotation-v3',
        settings.theater,
        String(settings.rulesRevision),
        queries,
      ]),
    )
    .digest('hex');
}

export function discoveryPlan(settings: Settings, now: number) {
  const state = settings.discoveryState.schedule as DiscoverySchedule | undefined;
  const queries = normalizedQueries(settings);
  const fingerprint = discoveryFingerprint(settings, queries);
  const lanes: SearchLane[] = [];
  const paced = settings.theater === 'en';
  const interval = (paced ? 3 : 1) * 3600000;
  const previous = state?.startedAt ?? 0;
  // Anchor to the last scheduled slot, not the time a late poll happened to run.
  // Missed slots coalesce. Never replay a burst after maintenance.
  const slotAt = previous ? previous + Math.floor((now - previous) / interval) * interval : now;
  const day = Math.floor(now / 86400000);
  const filters = new Map<string, SearchLane>();
  function append(
    type: SearchLane['type'],
    query: number,
    order: 'date' | 'relevance' = 'relevance',
    region?: Region,
  ) {
    const filter = `${type}:${query}:${order}:${region}`;
    const cached = filters.get(filter);
    if (cached) {
      lanes.push(cached);
      return;
    }
    const key = createHash('sha256')
      .update(
        JSON.stringify([
          settings.theater,
          queries[query],
          type,
          order,
          region ?? null,
          String(settings.rulesRevision),
        ]),
      )
      .digest('hex');
    const lane = {
      type,
      query,
      key,
      ...(region ? { region } : {}),
      ...(paced && type === 'video' ? { order } : {}),
    };
    filters.set(filter, lane);
    lanes.push(lane);
  }
  // A slot uses three video searches and one channel search. Each term
  // must visit every region in both orders, even for 1, 6 or 30 terms.
  if (paced) {
    const regions = englishSearchRegions;
    for (let i = 0; i < queries.length * regions.length * 6; i++) {
      const query = i % queries.length;
      const pass = Math.floor(i / queries.length);
      append(
        'video',
        query,
        (query + pass) % 2 === 0 ? 'relevance' : 'date',
        regions[(query + Math.floor(pass / 2)) % regions.length],
      );
      if (i % 3 === 2) {
        const index = Math.floor(i / 3);
        append(
          'channel',
          index % queries.length,
          'relevance',
          regions[((index % queries.length) + Math.floor(index / queries.length)) % regions.length],
        );
      }
    }
  } else {
    for (let i = 0; i < queries.length; i++) {
      const query = (i + day) % queries.length;
      append('video', query);
      if (i % 3 === 2 || (queries.length < 3 && i === queries.length - 1)) append('channel', query);
    }
  }
  const changed = state?.fingerprint !== undefined && state.fingerprint !== fingerprint;
  const start = paced && lanes.length && !changed ? (state?.nextLane ?? 0) % lanes.length : 0;
  const batch: SearchLane[] = [];
  const terms: string[] = [];
  let nextLane: number | undefined;
  const visited = new Set<string>();
  for (let step = 0; step < lanes.length; step++) {
    const index = (start + step) % lanes.length;
    const lane = lanes[index];
    if (visited.has(lane.key)) continue;
    visited.add(lane.key);
    if ((state?.completed?.[lane.key] ?? 0) > now - 86400000) continue;
    if (!paced) {
      batch.push(lane);
      continue;
    }
    const term = queries[lane.query];
    if (!terms.includes(term)) terms.push(term);
    nextLane = (index + 1) % lanes.length;
    batch.push({ ...lane, query: terms.indexOf(term), singlePage: true, resumeAt: nextLane });
    if (batch.length === 4) break;
  }
  return {
    queries: paced ? terms : queries,
    lanes: batch,
    nextLane,
    fingerprint,
    slotAt,
    due: settings.config.autoDiscovery && batch.length > 0 && (!previous || slotAt > previous),
  };
}
