import { sql } from 'drizzle-orm';
import type { Tx } from '../../db/client.ts';
import type { SettingsRow } from './management-state.ts';

// A scheduling hint only. No correctness depends on it surviving rollback or
// restart: a sweep wraps back to the beginning, including any skipped locks.
const resume = new Map<SettingsRow['theater'], { at: string; id: string }>();

// Called inside scheduler maintenance. The caller invalidates jobsVersion on rowCount.
// Only a successful job cannot be retried. Do not reset updated_at (result TTL),
// counts, review evidence, source aliases, verification details or unknown fields.
export async function trimJobHistory(tx: Tx, theater: SettingsRow['theater']) {
  const after = resume.get(theater);
  // Bound the work before decompressing any TOASTed checkpoint, even if
  // millions of historical jobs exist and none are eligible.
  const scratch = sql`array['ids','channelIds','tokens','uploads']`;
  const { rows } = await tx.execute<{ id: string; at: string; trimmed: boolean }>(sql`
    with scan as materialized (
      select id,updated_at,results,cursor from resource_library_jobs
      where theater=${theater} and updated_at<now()-interval '30 days'
        ${after ? sql`and (updated_at,id)>(${after.at}::timestamptz,${after.id}::uuid)` : sql``}
      order by updated_at,id limit 500
    ), candidates as (
      select j.id from scan s join resource_library_jobs j on s.id=j.id
      where (s.results <> '[]'::jsonb or s.cursor ?| ${scratch})
        and j.theater=${theater} and j.state='succeeded'
        and j.updated_at<now()-interval '30 days'
        and j.error_code is null and j.lease_owner is null and j.lease_until is null
        and j.updated_at=s.updated_at
        and not (j.cursor ?| array['requestTicket','statusPending','waitingBudget','blockedBy',
            'failureDeferred','waitingAuthors','fetched','previewState','page','exploration'])
        and j.cursor->>'pageToken' is null
        and not exists (
          select 1 from resource_library_search_cache c
          where c.theater=${theater} and (c.job_id=j.id or c.fill_owner=j.id)
          and (c.expires_at>now() or c.lease_until>now())
        )
      order by j.updated_at, j.id limit 100 for update of j skip locked
    ), trimmed as (
      update resource_library_jobs j set results='[]'::jsonb,
        cursor=j.cursor - ${scratch}
      from candidates c where j.id=c.id returning j.id
    )
    select s.id,s.updated_at::text as at,t.id is not null as trimmed
    from scan s left join trimmed t on s.id=t.id order by s.updated_at,s.id`);
  const changed = rows.filter((r) => r.trimmed);
  if (changed.length === 100) resume.set(theater, changed[99]);
  else if (rows.length === 500) resume.set(theater, rows[499]);
  else resume.delete(theater);
  return { rowCount: changed.length };
}
