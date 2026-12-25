import { sql } from 'drizzle-orm';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { Db } from './client.ts';

const folder = new URL(
  import.meta.url.endsWith('.ts') ? './migrations/' : './db/migrations/',
  import.meta.url,
);
const journal: { entries: { when: number; tag: string }[] } = JSON.parse(
  readFileSync(new URL('meta/_journal.json', folder), 'utf8'),
);
const expected = journal.entries.map(({ when, tag }) => ({
  when,
  hash: createHash('sha256')
    .update(readFileSync(new URL(tag + '.sql', folder)))
    .digest('hex'),
}));
export const schemaVersion = journal.entries.at(-1)!.tag;

export async function requireReady(db: Db) {
  const { rows } = await db.execute<{ created_at: string; hash: string }>(
    sql`select created_at,hash from application_migrations order by created_at`,
  );
  if (
    rows.length !== expected.length ||
    expected.some(
      ({ when, hash }, i) => Number(rows[i].created_at) !== when || rows[i].hash !== hash,
    )
  )
    throw new Error('DATABASE_MIGRATION_MISMATCH');
  // Resolve every required column without reading secrets or depending on populated tables.
  const result = await db.execute(sql`
 select (select row(video_id,first_seen_at,excluded_revision,first_ingested_at,review_summary,recheck_at) from resource_library_discoveries limit 0),
 (select row(status_checked_at,status_pending,source_hold) from resource_library_videos limit 0),
 (select decision_origin from resource_library_decisions limit 0),
 (select review_cursor from resource_library_cache_state limit 0),
 (select row(next_scan_at,rule_rescan_revision,source_blocked) from resource_library_channels limit 0),
 (select recheck_at from resource_library_removals limit 0),
 (select row(o.id,o.body,o.requested_at) from certificate_operations o limit 0),
 (select row(d.id,d.version,d.sha256,d.size,d.signature,d.schema_min,d.schema_max,d.notes,
             d.minimum_version,d.created_at,d.published_at,d.withdrawn_at) from desktop_releases d limit 0),
 (select paid_at from orders limit 0),
 (select row(desktop_version,desktop_seen_at) from members limit 0),
 (select row(totp_secret,totp_last_step,totp_pending,totp_pending_until,recovery_hashes,
             security_failures,security_retry_at) from super_admin limit 0),
 (select row(e.id,e.action,e.result,e.created_at) from admin_events e limit 0),
 p.current_id,p.revision
 from resource_library_connection r, mail_settings s, review_contacts c, desktop_release_policy p
 where r.id=1 and s.id=1 and c.id=1 and p.id=1
 and (select count(*) from pg_index where indrelid='resource_library_jobs'::regclass
      and indexrelid in (to_regclass('resource_job_history'),to_regclass('resource_job_updated'))
      and indisvalid and indisready)=2
 and exists(select from pg_constraint where conrelid='resource_library_discoveries'::regclass and contype='p'
      and pg_get_constraintdef(oid)='PRIMARY KEY (theater, video_id)')
 and has_table_privilege('resource_library_discoveries','INSERT')
 and has_table_privilege('resource_library_discoveries','UPDATE')
 and exists(select from pg_constraint where conrelid='resource_library_videos'::regclass and conname='resource_video_duration_floor' and convalidated)
 and (select count(*) from resource_library_settings)=2 and (select count(*) from resource_library_cache_state)=2`);
  if (!result.rowCount) throw new Error('DATABASE_NOT_INITIALIZED');
}
