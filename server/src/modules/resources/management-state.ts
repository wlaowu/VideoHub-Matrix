import { createHash } from 'node:crypto';
import type { Policy } from './policy.ts';
import { HttpFailure } from '../../http/failure.ts';
import type { resourceJobs } from '../../db/schema/resources.ts';

export type { Settings as SettingsRow } from './theaters.ts';
export type Job = typeof resourceJobs.$inferSelect;
export type Input = { kind: 'video' | 'channel' | 'handle'; id: string; format?: 'shorts' };
export interface Params extends Record<string, unknown> {
  inputs?: Input[];
  purpose?: string;
  target?: string;
  channelId?: string;
  seedChannelId?: string;
  continuous?: boolean;
  lanes?: import('./discovery-plan.ts').SearchLane[];
  rulesVersion?: string;
  queries?: string[];
  query?: string;
  regionCode?: string;
  searchRegions?: string[];
  videoId?: string;
  lane?: string;
  ruleRescan?: boolean;
  ruleRescanRevision?: string;
  forceRefresh?: boolean;
}
export type Source = {
  kind: 'channel' | 'video';
  id: string;
  title?: string;
  thumbnail?: string;
  publishedAt?: string;
};
export type DiscoveryState = Policy & {
  failureManual?: Record<string, number>;
};
export { activeStates } from './policy.ts';
export function fail(code: string, status = 409): never {
  throw new HttpFailure(status, code);
}
export const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const iso = (v: number | string) => new Date(v).toISOString();
export function identity(kind: Job['kind'], params: Params, cursor: Job['cursor'] = {}) {
  const resolved = cursor.sources as Source[] | undefined;
  const verified = cursor.verifications as Source[] | undefined;
  const inputs =
    params.inputs?.map((input, i) => {
      const v =
        resolved?.[i] ?? (verified?.[i]?.id ? { kind: 'channel', id: verified[i].id } : input);
      return [
        v.kind === 'video' ? 'video' : 'channel',
        v.kind === 'handle' ? v.id.toLowerCase() : v.id,
      ];
    }) ?? [];
  const targets = [...new Map(inputs.map((x) => [x.join(':'), x])).values()].sort((a, b) =>
    a.join(':').localeCompare(b.join(':')),
  );
  if (params.channelId && (kind === 'sync' || params.purpose === 'failure-probe'))
    targets.push(['channel', params.channelId]);
  if (params.seedChannelId) targets.push(['channel', params.seedChannelId]);
  const sourceType =
    params.purpose === 'channel-preview'
      ? 'other'
      : targets.length > 1
        ? 'batch'
        : (targets[0]?.[0] ?? 'other');
  return {
    sourceType,
    key: digest(
      params.purpose === 'channel-preview'
        ? ['preview', targets]
        : targets.length
          ? targets
          : [
              params.purpose === 'statistics-refresh' ? params.purpose : kind,
              params.target ?? 'video',
              params.query ?? params.videoId ?? params.queries ?? '',
            ],
    ),
    operation: digest([
      kind,
      params.purpose === 'channel-collect' ? '' : (params.purpose ?? ''),
      params.target ?? 'video',
      params.lane ?? null,
      params.seedChannelId ?? null,
      params.purpose === 'channel-explore' ? params.queries : null,
      targets,
      params.query?.trim(),
      params.videoId,
      params.continuous ?? false,
      ...(params.regionCode ? [params.regionCode] : []),
      ...(params.searchRegions ? [params.searchRegions] : []),
    ]),
  };
}
export function parseInput(value: string): Input {
  const video = /^[A-Za-z0-9_-]{11}$/,
    channel = /^UC[A-Za-z0-9_-]{22}$/,
    handle = /^@[A-Za-z0-9_.\p{L}\p{N}-]{1,100}$/u;
  if (video.test(value)) return { kind: 'video', id: value };
  if (channel.test(value)) return { kind: 'channel', id: value };
  if (handle.test(value)) return { kind: 'handle', id: value };
  const url = URL.parse(value);
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'].includes(url.hostname)
  )
    return fail('RESOURCE_LINK_INVALID', 400);
  const [, prefix, tail] = url.pathname.split('/');
  if (prefix.startsWith('@') && url.hostname !== 'youtu.be') {
    let id;
    try {
      id = decodeURIComponent(prefix);
    } catch {
      return fail('RESOURCE_LINK_INVALID', 400);
    }
    if (handle.test(id)) return { kind: 'handle', id };
  }
  if (prefix === 'channel' && channel.test(tail ?? '') && url.hostname !== 'youtu.be')
    return { kind: 'channel', id: tail };
  const id =
    url.hostname === 'youtu.be'
      ? url.pathname.slice(1)
      : prefix === 'watch'
        ? url.searchParams.get('v')
        : ['shorts', 'live'].includes(prefix)
          ? tail
          : null;
  if (id && video.test(id))
    return { kind: 'video', id, ...(prefix === 'shorts' ? { format: 'shorts' } : {}) };
  return fail('RESOURCE_LINK_INVALID', 400);
}
