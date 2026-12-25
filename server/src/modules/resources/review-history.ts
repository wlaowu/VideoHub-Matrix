import { eq, sql } from 'drizzle-orm';
import type { Theater } from '../../../packages/business-contracts/src/resource-library-v1.ts';
import type { Db } from '../../db/client.ts';
import { resourceCache } from '../../db/schema/resources.ts';

// Page the immutable pre-0014 evidence through the job primary key, without taking
// the collector connection lock. Live ingestion writes its own summary atomically.
const complete = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
export async function indexReviewHistory(db: Db, theater: Theater) {
  return db.transaction(async (tx) => {
    const [cache] = await tx
      .select({ reviewCursor: resourceCache.reviewCursor })
      .from(resourceCache)
      .where(eq(resourceCache.theater, theater));
    if (cache.reviewCursor === complete) return false;
    const { rows } = await tx.execute<{ id: string }>(sql`
      select id from resource_library_jobs
      where theater=${theater} ${cache.reviewCursor ? sql`and id > ${cache.reviewCursor}::uuid` : sql` `}
      order by id limit 64`);
    if (rows.length) {
      await tx.execute(sql`
        with jobs as materialized (
          select id, updated_at, cursor->'publicationDecisions' decisions, cursor->'reviewOutcomes' outcomes
          from resource_library_jobs where theater=${theater} and id in (${sql.join(
            rows.map((r) => sql`${r.id}::uuid`),
            sql`,`,
          )})
        ), entries as (
          select j.id,j.updated_at, e.key,
            jsonb_build_object('taskId',j.id) || e.value || coalesce(j.outcomes->e.key,'{}') d
          from jobs j cross join lateral jsonb_each(
            coalesce(j.outcomes,'{}') || coalesce(j.decisions,'{}')
          ) e
        ), latest as (
          select distinct on (key) key, d, updated_at
          from entries order by key,d->>'checkedAt' desc nulls last, updated_at desc,id
        )
        insert into resource_library_discoveries as h
          (theater,video_id,first_seen_at,first_ingested_at,review_summary)
        select ${theater},l.key,coalesce(v.created_at,l.updated_at),v.created_at,l.d
        from latest l left join resource_library_videos v on v.theater=${theater} and v.id=l.key
        order by l.key
        on conflict (theater, video_id) do update set
          review_summary = case when h.review_summary is null or
            coalesce(h.review_summary->>'checkedAt','') < excluded.review_summary->>'checkedAt'
            then excluded.review_summary else h.review_summary end,
          first_ingested_at=coalesce(h.first_ingested_at,excluded.first_ingested_at)`);
    }
    const more = rows.length === 64;
    await tx
      .update(resourceCache)
      .set({ reviewCursor: more ? rows.at(-1)!.id : complete })
      .where(
        sql`${resourceCache.theater}=${theater} and ${resourceCache.reviewCursor} is not distinct from ${cache.reviewCursor}::uuid`,
      );
    return more;
  });
}
