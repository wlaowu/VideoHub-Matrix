import { sql } from 'drizzle-orm';
import type { Db } from '../../db/client.ts';
import { pendingLicense } from './member-state.ts';
import { canonical } from './finance-store.ts';

type Reader = Pick<Db, 'execute'>;

export interface AdminPlatformSummary {
  members: {
    total_active: number;
    authorized_active: number;
    pending_review: number;
    new_this_week: number;
    daily_new_7d: number[];
  };
  cards: {
    active_count: number;
    unused_count: number;
    pending_sync_count: number;
    new_this_week: number;
    daily_issued_7d: number[];
  };
  orders: {
    today_points: string;
    today_cny: string;
    total_paid_points: string;
    total_paid_cny: string;
    total_refunded_points: string;
    total_refunded_cny: string;
    net_paid_points: string;
    net_paid_cny: string;
    paid_count: number;
    pending_count: number;
    issue_count: number;
    daily_points_7d: number[];
  };
  resources: {
    candidate_count: number;
    published_count: number;
    channel_count: number;
    active_job_count: number;
    waiting_job_count: number;
  };
}

function toInt(value: unknown): number {
  const num = Number(value ?? 0);
  return Number.isFinite(num) ? Math.trunc(num) : 0;
}

function toSeries(value: unknown): number[] {
  if (!Array.isArray(value)) return [0, 0, 0, 0, 0, 0, 0];
  return value.map((item) => {
    const num = Number(item ?? 0);
    return Number.isFinite(num) ? num : 0;
  });
}

export async function readAdminSummary(db: Reader): Promise<AdminPlatformSummary> {
  const result = await db.execute(sql`
    with days as (
      select generate_series(
        (statement_timestamp() at time zone 'Asia/Shanghai')::date - 6,
        (statement_timestamp() at time zone 'Asia/Shanghai')::date,
        interval '1 day'
      )::date as day
    ),
    member_stats as (
      select
        count(*) filter (where not m.archived)::int as total_active,
        count(*) filter (
          where not m.archived
            and m.review_state = 'approved'
            and c.id is not null
            and c.revoked_at is null
            and c.enabled
            and c.device is not null
            and c.activated + c.days * interval '24 hours' > statement_timestamp()
        )::int as authorized_active,
        count(*) filter (where not m.archived and m.review_state = 'pending')::int as pending_review,
        count(*) filter (
          where not m.archived
            and m.created_at >= statement_timestamp() - interval '7 days'
        )::int as new_this_week
      from members m
      left join cards c on c.id = m.card_id
    ),
    member_7d as (
      select coalesce(array_agg(coalesce(cnt, 0) order by d.day), array[0,0,0,0,0,0,0]) as series
      from days d
      left join (
        select (created_at at time zone 'Asia/Shanghai')::date as day, count(*)::int as cnt
        from members
        where not archived
          and (created_at at time zone 'Asia/Shanghai')::date >= (statement_timestamp() at time zone 'Asia/Shanghai')::date - 6
        group by 1
      ) s on s.day = d.day
    ),
    card_stats as (
      select
        count(*) filter (
          where cards.revoked_at is null
            and cards.enabled
            and cards.activated is not null
            and cards.activated + cards.days * interval '24 hours' > statement_timestamp()
        )::int as active_count,
        count(*) filter (
          where cards.revoked_at is null
            and cards.enabled
            and cards.activated is null
            and members.id is null
        )::int as unused_count,
        count(*) filter (
          where ${pendingLicense}
        )::int as pending_sync_count,
        count(*) filter (
          where cards.revoked_at is null
            and cards.created_at >= statement_timestamp() - interval '7 days'
        )::int as new_this_week
      from cards
      left join members on members.card_id = cards.id
    ),
    card_7d as (
      select coalesce(array_agg(coalesce(cnt, 0) order by d.day), array[0,0,0,0,0,0,0]) as series
      from days d
      left join (
        select (created_at at time zone 'Asia/Shanghai')::date as day, count(*)::int as cnt
        from cards
        where revoked_at is null
          and (created_at at time zone 'Asia/Shanghai')::date >= (statement_timestamp() at time zone 'Asia/Shanghai')::date - 6
        group by 1
      ) s on s.day = d.day
    ),
    order_stats as (
      select
        coalesce(sum(points) filter (
          where state = 'paid'
            and (paid_at at time zone 'Asia/Shanghai')::date = (statement_timestamp() at time zone 'Asia/Shanghai')::date
        ), 0)::text as today_points,
        coalesce(sum(amount) filter (
          where state = 'paid'
            and (paid_at at time zone 'Asia/Shanghai')::date = (statement_timestamp() at time zone 'Asia/Shanghai')::date
        ), 0)::text as today_cny,
        coalesce(sum(points) filter (where state = 'paid'), 0)::text as total_paid_points,
        coalesce(sum(amount) filter (where state = 'paid'), 0)::text as total_paid_cny,
        count(*) filter (where state = 'paid')::int as paid_count,
        count(*) filter (where state in ('draft', 'unknown'))::int as pending_count,
        count(*) filter (where state in ('unknown', 'rejected'))::int as issue_count
      from orders
    ),
    refund_stats as (
      select coalesce(sum(points), 0) as refunded_points, coalesce(sum(amount), 0) as refunded_cny
      from order_refunds where state = 'transferred'
    ),
    order_7d as (
      select coalesce(array_agg(coalesce(pts, 0)::float8 order by d.day), array[0,0,0,0,0,0,0]::float8[]) as series
      from days d
      left join (
        select (paid_at at time zone 'Asia/Shanghai')::date as day, sum(points)::float8 as pts
        from orders
        where state = 'paid'
          and (paid_at at time zone 'Asia/Shanghai')::date >= (statement_timestamp() at time zone 'Asia/Shanghai')::date - 6
        group by 1
      ) s on s.day = d.day
    ),
    resource_stats as (
      select
        (select count(*)::int from resource_library_videos where state = 'candidate') as candidate_count,
        (select count(*)::int from resource_library_videos where state = 'published') as published_count,
        (select count(*)::int from resource_library_channels where state <> 'hidden') as channel_count,
        (select count(*)::int from resource_library_jobs where state in ('queued', 'running')) as active_job_count,
        (select count(*)::int from resource_library_jobs where state = 'waiting_quota') as waiting_job_count
    )
    select
      ms.total_active,
      ms.authorized_active,
      ms.pending_review,
      ms.new_this_week as members_new_week,
      m7.series as members_7d,
      cs.active_count as cards_active,
      cs.unused_count as cards_unused,
      cs.pending_sync_count as cards_pending_sync,
      cs.new_this_week as cards_new_week,
      c7.series as cards_7d,
      os.today_points,
      os.today_cny,
      os.total_paid_points,
      os.total_paid_cny,
      rf.refunded_points::text as total_refunded_points,
      rf.refunded_cny::text as total_refunded_cny,
      (os.total_paid_points::numeric - rf.refunded_points)::text as net_paid_points,
      (os.total_paid_cny::numeric - rf.refunded_cny)::text as net_paid_cny,
      os.paid_count,
      os.pending_count,
      os.issue_count,
      o7.series as orders_7d,
      rs.candidate_count,
      rs.published_count,
      rs.channel_count,
      rs.active_job_count,
      rs.waiting_job_count
    from member_stats ms, member_7d m7, card_stats cs, card_7d c7, order_stats os, refund_stats rf, order_7d o7, resource_stats rs
  `);

  const row = (result.rows[0] ?? {}) as Record<string, unknown>;
  return {
    members: {
      total_active: toInt(row.total_active),
      authorized_active: toInt(row.authorized_active),
      pending_review: toInt(row.pending_review),
      new_this_week: toInt(row.members_new_week),
      daily_new_7d: toSeries(row.members_7d),
    },
    cards: {
      active_count: toInt(row.cards_active),
      unused_count: toInt(row.cards_unused),
      pending_sync_count: toInt(row.cards_pending_sync),
      new_this_week: toInt(row.cards_new_week),
      daily_issued_7d: toSeries(row.cards_7d),
    },
    orders: {
      today_points: canonical(String(row.today_points ?? '0')),
      today_cny: canonical(String(row.today_cny ?? '0')),
      total_paid_points: canonical(String(row.total_paid_points ?? '0')),
      total_paid_cny: canonical(String(row.total_paid_cny ?? '0')),
      total_refunded_points: canonical(String(row.total_refunded_points ?? '0')),
      total_refunded_cny: canonical(String(row.total_refunded_cny ?? '0')),
      net_paid_points: canonical(String(row.net_paid_points ?? '0')),
      net_paid_cny: canonical(String(row.net_paid_cny ?? '0')),
      paid_count: toInt(row.paid_count),
      pending_count: toInt(row.pending_count),
      issue_count: toInt(row.issue_count),
      daily_points_7d: toSeries(row.orders_7d),
    },
    resources: {
      candidate_count: toInt(row.candidate_count),
      published_count: toInt(row.published_count),
      channel_count: toInt(row.channel_count),
      active_job_count: toInt(row.active_job_count),
      waiting_job_count: toInt(row.waiting_job_count),
    },
  };
}
