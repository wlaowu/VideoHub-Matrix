import { sql, type SQL } from 'drizzle-orm';
import type { z } from 'zod';
import type { resourceSchemas } from '../../../packages/business-contracts/src/resource-library-v1.ts';
import type { Tx } from '../../db/client.ts';
import { resourceJobs, jobKind } from '../../db/schema/resources.ts';
import { activeStates, identity, type Job, type SettingsRow } from './management-state.ts';

type Query = z.infer<typeof resourceSchemas.Query>;

// Most history rows are scans of one channel. Never fetch their checkpoints.
// For imports collapse to the resolved ids (sources precede verifications), without
// titles, thumbnails or verification payloads. Keep localeCompare and Unicode
// handle folding in identity(), including the exact historic SHA-256 historyFor.
const active = sql`j.state in (${sql.join(
  activeStates.map((s) => sql`${s}`),
  sql`,`,
)})`;
const otherKinds = sql`j.kind in (${sql.join(
  jobKind.enumValues.filter((k) => k !== 'sync').map((k) => sql`${k}`),
  sql`,`,
)})`;
// A legacy sync without a unique channel uses the general identity path.
const scanChannel = sql`case when not (j.params ?| array['inputs','seedChannelId'])
  and (j.params->>'purpose') is distinct from 'channel-preview'
  then j.params->>'channelId' end`;
// Decompress each checkpoint field once per batch, not once per input.
// Support both the current sparse maps and older array-shaped checkpoints.
export const resolvedInputs = sql`(with proof as materialized (
      select cursor->'sources' sources,cursor->'verifications' verifications)
    select jsonb_agg(jsonb_build_object(
      'kind',case when sources #>> array[(n-1)::text,'id'] is not null
                    then coalesce(sources #>> array[(n-1)::text,'kind'],'channel')
                  when verifications #>> array[(n-1)::text,'id'] <> '' then 'channel'
                  else i->>'kind' end,
      'id',coalesce(sources #>> array[(n-1)::text,'id'],
                    nullif(verifications #>> array[(n-1)::text,'id'],''),
                    i->>'id')) order by n)
      from proof cross join jsonb_array_elements(params->'inputs') with ordinality inputs(i,n))`;
const signature = sql`jsonb_strip_nulls(jsonb_build_object(
    'inputs',case when params ? 'inputs' then ${resolvedInputs} end,
    'channelId',params->'channelId','seedChannelId',params->'seedChannelId',
    'purpose',params->'purpose','target',params->'target',
    'query',params->'query','videoId',params->'videoId','queries',params->'queries'))
`;

// A single channel may have years of scans. Aggregate timestamps before touching
// UUIDs, then use resource_job_sync_channel to break ties at those timestamps.
// A group can also contain imports, probes and exploration jobs for this channel.
async function scanMembers(tx: Tx, scope: SQL, q: Query) {
  const { rows } = await tx.execute<{
    channel: string | null;
    size: number;
    running: string | null;
    finished: string | null;
  }>(sql`
    select ${scanChannel} as channel,count(*)::int as size,
      (max(created_at) filter(where ${active}))::text as running,
      (max(created_at) filter(where not (${active})))::text as finished
    from ${resourceJobs} j where ${scope} and j.kind='sync'
    group by 1`);
  const others = rows.some((r) => r.channel === null)
    ? sql`(${otherKinds} or (j.kind='sync' and (${scanChannel}) is null))`
    : otherKinds;
  const index = rows.flatMap(({ channel, size, running, finished }) => {
    if (channel === null) return [];
    const { key, sourceType } = identity('sync', { channelId: channel });
    if (!matches(q, key, sourceType)) return [];
    return [{ channel, key, size, running, finished }];
  });
  if (!index.length) return { others };
  // Expose a single selected channel as a scalar to the planner so the
  // history drawer can seek into the channel index instead of a second scan.
  const scans =
    index.length === 1
      ? sql`(values (${index[0].channel}::text,${index[0].key}::text,${index[0].size}::int,
      ${index[0].running}::timestamptz,${index[0].finished}::timestamptz))
      as s(channel,key,size,running,finished)`
      : sql`jsonb_to_recordset(${JSON.stringify(index)}::jsonb)
    as s(channel text,key text,size integer,running timestamptz,finished timestamptz)`;
  if (!q.groupBy)
    return {
      others,
      sqlMembers: sql`
    select j.id,j.created_at,s.key,${active} as active,1 as weight
    from ${scans} join ${resourceJobs} j on j.params->>'channelId'=s.channel
    where ${scope} and j.kind='sync' and (${scanChannel}) is not null`,
    };
  // Each scan summary contributes its count exactly once, even when both
  // an active job and a previous result are present.
  return {
    others,
    sqlMembers: sql`select m.id,m.created_at,s.key,v.active,v.weight
    from ${scans}
    cross join lateral (values (true,s.running,s.size),
                               (false,s.finished,case when s.running is null then s.size else 0 end))
                    as v(active,stamp,weight)
    cross join lateral (
      select j.id,j.created_at from ${resourceJobs} j
      where ${scope} and j.kind='sync' and j.params->>'channelId'=s.channel
        and (${scanChannel}) is not null and j.created_at=v.stamp and (${active})=v.active
      order by j.id limit 1
    ) m where v.stamp is not null`,
  };
}

function matches(q: Query, key: string, sourceType: string) {
  return (
    (!q.historyFor || q.historyFor === key) &&
    (!q.sourceType || q.sourceType === 'all' || q.sourceType === sourceType)
  );
}

export async function historyPage(tx: Tx, q: Query, theater: SettingsRow['theater']) {
  const scope = sql`j.theater in (${theater},'global')`;
  const { others, sqlMembers } = await scanMembers(tx, scope, q);
  const { rows: signatures } = await tx.execute<{ kind: Job['kind']; p: Job['params'] }>(sql`
    select distinct kind,${signature} p from ${resourceJobs} j where ${scope} and ${others}`);
  const index = signatures.flatMap(({ kind, p }) => {
    const { key, sourceType } = identity(kind, p);
    return matches(q, key, sourceType) ? [{ kind, p, key }] : [];
  });
  const members: SQL[] = sqlMembers ? [sqlMembers] : [];
  if (index.length)
    members.push(sql`
      select j.id,j.created_at,s.key, ${active} as active,1 as weight
      from ${resourceJobs} j
      join jsonb_to_recordset(${JSON.stringify(index)}::jsonb) as s(kind resource_job_kind,p jsonb,key text)
        on s.kind=j.kind and s.p=${signature}
      where ${scope} and ${others}`);
  if (!members.length) return { total: 0, page: [] };
  // Group order follows the newest member, independent of the active representative.
  const candidates = q.groupBy
    ? sql`
    select key,max(created_at) created_at,
      (array_agg(id order by created_at desc,id))[1] as sort_id,
      (array_agg(id order by created_at desc,id) filter(where active))[1] as representative,
      sum(weight)::int as size,
      (array_agg(id order by created_at desc,id) filter(where not active))[1] as recent
    from members group by key`
    : sql`select key,created_at,id as sort_id,id as representative,1 as size,null::uuid as recent from members`;
  const { rows } = await tx.execute<{
    total: number;
    id: string | null;
    size: number;
    recent: string | null;
    state: Job['state'];
    counts: Job['counts'];
  }>(sql`
    with members as (
      ${sql.join(members, sql` union all `)}
    ), candidates as materialized (${candidates}), page as (
      select * from candidates order by created_at desc,sort_id
      limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}
    )
    select t.total,coalesce(p.representative,p.sort_id) as id,p.size,p.recent,r.state,r.counts
    from (select count(*)::int total from candidates) t
    left join page p on true left join ${resourceJobs} r on r.id=p.recent
    order by p.created_at desc,p.sort_id`);
  return { total: rows[0].total, page: rows.flatMap((r) => (r.id ? [{ ...r, id: r.id }] : [])) };
}
