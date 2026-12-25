import { and, eq, sql } from 'drizzle-orm';
import type { Tx } from '../../db/client.ts';
import { channels, discoveries, resourceJobs, videos } from '../../db/schema/resources.ts';
import { longResource } from './duration-policy.ts';
import { iso, type SettingsRow } from './management-state.ts';
import { policy } from './policy.ts';
import { visible } from './status.ts';

function reportingDay(now: number) {
  const date = iso(now + 8 * 3600000).slice(0, 10);
  const start = Date.parse(date + 'T00:00:00+08:00');
  const end = start + 86400000;
  const listed = sql`${videos.catalogPublishedAt} >= ${iso(start)} and ${videos.catalogPublishedAt} < ${iso(end)}`;
  const historical = sql`${listed} and ${videos.createdAt} < ${iso(start)}`;
  return { date, start, end, listed, historical };
}

export async function historicalListings(tx: Tx, row: SettingsRow, now: number) {
  const [result] = await tx
    .select({ total: sql<number>`count(*)::int` })
    .from(videos)
    .where(and(eq(videos.theater, row.theater), longResource, reportingDay(now).historical));
  return result.total;
}

export async function dailyCounts(tx: Tx, row: SettingsRow, now: number, version: '1' | '2') {
  const { date, start, end, listed, historical } = reportingDay(now);
  const added = sql`${videos.createdAt} >= ${iso(start)} and ${videos.createdAt} < ${iso(end)}`;
  const [counts] = await tx
    .select({
      held: sql<number>`count(*) filter(where ${added} and (${videos.sourceHold} is not null or ${channels.sourceBlocked}))::int`,
      ingested: sql<number>`count(*) filter(where ${added})::int`,
      published: sql<number>`count(*) filter(where ${listed})::int`,
      effective: sql<number>`count(*) filter(where ${added} and ${visible})::int`,
      available: sql<number>`count(*) filter(where ${visible})::int`,
      historicalPublished: sql<number>`count(*) filter(where ${historical})::int`,
    })
    .from(videos)
    .innerJoin(
      channels,
      and(eq(channels.theater, videos.theater), eq(channels.id, videos.channelId)),
    )
    .where(and(eq(videos.theater, row.theater), longResource));

  // Discovery defines the cohort. Offline rechecks can change its outcome but
  // must not turn a previous day's video into a new discovery.
  const {
    rows: [events],
  } = await tx.execute<{
    discovered: number;
    excluded: number;
    unresolved: number;
    closed: number;
  }>(sql`
    with jobs as (
      select id,cursor,state from ${resourceJobs}
      where theater=${row.theater} and updated_at>=${iso(start)}
    ), decisions as (
      select j.id,j.state, e.key, e.value || coalesce(cursor->'reviewOutcomes'->e.key,'{}') d
      from jobs j cross join lateral jsonb_each(cursor->'publicationDecisions') e
    ), sightings as (
      select key,state from jobs cross join lateral jsonb_each_text(cursor->'discoveryEvents') e
      where e.value::numeric >= ${start} and e.value::numeric < ${end}
      union
      select key,state from decisions where coalesce(to_timestamp((d->>'firstSeenAt')::double precision/1000),
        (d->>'checkedAt')::timestamptz) <@ tstzrange(${iso(start)},${iso(end)},'[)')
    ), found as (
      select s.key, bool_or(s.state in ('queued','running','waiting_quota')) active
      from sightings s left join ${discoveries} h on h.theater=${row.theater} and h.video_id=s.key
      where h.first_seen_at is null or h.first_seen_at>=${iso(start)}
      group by s.key
    ), results as (
      select key,d,id,0 priority from decisions
      union all
      select h.video_id,h.review_summary,null,1 from found f
      join ${discoveries} h on h.theater=${row.theater} and h.video_id=f.key
      where h.review_summary is not null
      union all
      select v.id,v.metadata->'_recheck',null,2 from found f
      join ${videos} v on v.theater=${row.theater} and v.id=f.key
      where v.metadata ? '_recheck'
    ), latest as (
      select distinct on(key) key,d->>'state' state from results
      where (d->>'checkedAt')::timestamptz >= ${iso(start)} and (d->>'checkedAt')::timestamptz < ${iso(end)}
      order by key,(d->>'checkedAt')::timestamptz desc,priority desc,id
    )
    select count(*)::int discovered,
      count(*) filter(where l.state='rejected' and v.state is distinct from 'published')::int excluded,
      count(*) filter(where (l.state is null or l.state='candidate') and (v.state='candidate' or (v.state is null and f.active)))::int unresolved,
      count(*) filter(where (l.state is null or l.state='candidate') and v.state is null and not f.active)::int closed
    from found f left join latest l using(key)
    left join ${videos} v on v.theater=${row.theater} and v.id=f.key`);
  const discoveryStats =
    version === '2' ? await discoveryBreakdown(tx, row, start, end, counts.held) : undefined;
  const tracked = policy(row).trackingStartedAt ?? now;
  const { ingested, published, effective, available, historicalPublished } = counts;
  return {
    date,
    timezone: 'Asia/Shanghai',
    nextResetAt: iso(end),
    trackingStartedAt: iso(tracked),
    complete: tracked <= start,
    ingested,
    published,
    discovered: events.discovered,
    excluded: events.excluded,
    ...(version === '2'
      ? {
          discoveryStats,
          overview: {
            effective: row.config.enabled ? effective : 0,
            available: row.config.enabled ? available : 0,
            unresolved: events.unresolved,
            closedWithoutDecision: events.closed,
            historicalPublished,
          },
        }
      : {}),
  };
}

async function discoveryBreakdown(
  tx: Tx,
  row: SettingsRow,
  start: number,
  end: number,
  held: number,
) {
  const [subscriptions] = await tx
    .select({ total: sql<number>`count(*)::int` })
    .from(channels)
    .where(
      and(
        eq(channels.theater, row.theater),
        sql`${channels.createdAt} >= ${iso(start)} and ${channels.createdAt} < ${iso(end)}`,
      ),
    );
  // Group by job creation day, not refresh time. Skip legacy jobs with no
  // attribution. Subsequent channel syncs do not count as search results.
  const { rows: byQuery } = await tx.execute<{
    query: string;
    searches: number;
    addedChannels: number;
    addedVideos: number;
    duplicates: number;
  }>(sql`
    select j.params->'queries'->>((lane->>'query')::int) as query,
      sum((lane->>'pages')::int)::int as searches,
      sum((lane#>>'{outcome,addedChannels}')::int)::int as "addedChannels",
      sum((lane#>>'{outcome,addedVideos}')::int)::int as "addedVideos",
      sum((lane#>>'{outcome,duplicates}')::int)::int as duplicates
    from ${resourceJobs} j cross join lateral jsonb_array_elements(j.cursor#>'{continuous,lanes}') lane
    where j.theater=${row.theater} and j.kind='discovery' and j.params->>'purpose'='scheduled-discovery-v2'
      and j.created_at>=${iso(start)} and j.created_at<${iso(end)} and lane ? 'outcome'
    group by 1 order by "addedChannels" desc, "addedVideos" desc, query limit 30`);
  return { newChannels: subscriptions.total, held, byQuery };
}
