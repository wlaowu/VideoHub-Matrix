import { sql } from 'drizzle-orm';
import { open } from 'node:fs/promises';
import { constants } from 'node:fs';
import { isAbsolute } from 'node:path';
import { requireReady, schemaVersion } from '../db/readiness.ts';
import { readMailSettings } from './settings/mail-settings.ts';
import type { YoutubeContext } from './youtube/context.ts';
import { pendingLicense } from './youtube/member-state.ts';

export type Monitoring = {
  backupFile?: string;
  collector?: number;
  finance?: number;
  financeHealth?: import('./youtube/compensation.ts').FinanceHealth;
  financeSuccess?: number;
};
async function backupTime(file?: string) {
  if (!file) return { state: 'disabled', at: null };
  try {
    if (!isAbsolute(file)) throw new Error('BACKUP_PATH');
    const handle = await open(
      file,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > 32) throw new Error('BACKUP_MARKER');
      const value = (await handle.readFile('utf8')).trim();
      const ts = Date.parse(value);
      if (new Date(ts).toISOString() !== value || ts > Date.now() + 60000)
        throw new Error('BACKUP_TIME');
      return { state: Date.now() - ts > 36 * 3600000 ? 'stale' : 'recent', at: value };
    } finally {
      await handle.close();
    }
  } catch {
    return { state: 'unknown', at: null };
  }
}
export async function operations(ctx: YoutubeContext, monitor: Monitoring = {}, updates = false) {
  await requireReady(ctx.db);
  const {
    rows: [status],
  } = await ctx.db.execute(sql`
 select current_setting('server_version') as postgres,
 encrypted_credential is not null as credential,verified_at,
 (select count(*)::int from resource_library_jobs where state='waiting_quota') as waiting,
 (select count(*)::int from resource_library_jobs where state='failed' and updated_at>=now()-interval '24 hours') as failed,
 (select count(*)::int from members where not archived and review_state='approved' and not exists (select 1 from member_closure_requests c where c.member_id=members.id) and (key_id is null or encrypted_key is null or provision_conflict)) as provisioning,
 (select count(*)::int from cards left join members on members.card_id=cards.id where ${pendingLicense} and not exists (select 1 from member_closure_requests c where c.member_id=members.id)) as licenses,
 (select count(*)::int from orders where state='unknown') as payments,
 (select count(*)::int from order_refunds where state in ('freezing','resolving') and coalesce(issue,'') not in ('refund_check','refund_transferred','refund_cancelled')) as refunds,
 (select count(*)::int from order_refunds where state='frozen' or (state in ('freezing','resolving') and issue in ('refund_check','refund_transferred','refund_cancelled'))) as manual_refunds,
 (select count(*)::int from member_closure_requests where closed_at is null) as closures,
 least((select min(created_at) from orders where state='unknown'),
       (select min(created_at) from order_refunds where state in ('freezing','frozen','resolving')),
       (select min(requested_at) from member_closure_requests where closed_at is null)) as oldest_pending_at
 from resource_library_connection where id=1`);
  const mail = await readMailSettings(ctx).then(
    (view) => (view.active ? 'configured' : 'disabled'),
    () => 'error',
  );
  return {
    ...status,
    schema: schemaVersion,
    uptime: Math.floor(process.uptime()),
    power: !!ctx.power,
    updates,
    mail,
    backup: await backupTime(monitor.backupFile),
    collector: monitor.collector ?? null,
    finance: monitor.finance ?? null,
    finance_health: monitor.financeHealth ?? null,
    finance_success: monitor.financeSuccess ?? null,
  };
}
