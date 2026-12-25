import type { PublisherLedger } from '../../../../contracts/publisher-billing';

export type CreditDays = 7 | 30 | 90;
export type CreditPeriod = { days: CreditDays; start: number; from: string; to: string };
const dayMs = 86_400_000;
const beijing = 28_800_000;
export function publisherCreditPeriod(days: CreditDays, now = Date.now()): CreditPeriod {
  const start = (Math.floor((now + beijing) / dayMs) - days + 1) * dayMs - beijing;
  return { days, start, from: new Date(start).toISOString(), to: new Date(now).toISOString() };
}
function invalid(message: string) {
  return { code: 'publisher_trend_incomplete', message };
}
export function publisherCreditTimeline(entries: PublisherLedger['items'], period: CreditPeriod) {
  const points = Array.from({ length: period.days }, (_, index) => ({
    date: new Date(period.start + index * dayMs + beijing).toISOString().slice(0, 10),
    spent: 0,
    settled: 0,
    refunded: 0,
    recharged: 0,
  }));
  const seen = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    const time = Date.parse(entry.createdAt);
    if (!Number.isFinite(time)) throw invalid('流水时间无法核对，请重试趋势查询。');
    if (time < period.start || time > Date.parse(period.to)) continue;
    const point = points[Math.floor((time - period.start) / dayMs)];
    if (entry.category === 'ai_charge') {
      if (entry.spentDelta < 0) throw invalid('结算流水方向无法核对，请重试趋势查询。');
      point.spent += entry.spentDelta;
      point.settled++;
    } else if (entry.category === 'service_refund')
      point.refunded += Math.max(0, entry.availableDelta);
    else if (entry.category === 'recharge' || entry.category === 'recharge_bonus')
      point.recharged += Math.max(0, entry.availableDelta);
  }
  const totals = { spent: 0, settled: 0, refunded: 0, recharged: 0 };
  for (const point of points) {
    for (const key of ['spent', 'settled', 'refunded', 'recharged'] as const) {
      totals[key] += point[key];
      if (!Number.isSafeInteger(totals[key]))
        throw invalid('统计超出精确展示范围，请缩短时间范围。');
    }
  }
  return { points, ...totals, activeDays: points.filter((p) => p.settled > 0).length, period };
}
export type PublisherCreditTimeline = ReturnType<typeof publisherCreditTimeline>;

/** A period is complete only after all its cursor pages have arrived. */
export async function loadPublisherCreditTimeline(
  period: CreditPeriod,
  read: (cursor: string | null) => Promise<PublisherLedger>,
  current: () => boolean,
) {
  const entries = new Map<string, PublisherLedger['items'][number]>();
  const cursors = new Set<string>();
  let cursor: string | null = null;
  const deadline = performance.now() + 90_000;
  const assertCurrent = () => {
    if (!current()) throw invalid('账号或趋势范围已改变，请重新读取。');
    if (performance.now() > deadline) throw invalid('趋势读取时间较长，请缩短范围后重试。');
  };
  for (let page = 0; page < 50; page++) {
    assertCurrent();
    const result = await read(cursor);
    assertCurrent();
    for (const row of result.items) {
      const previous = entries.get(row.id);
      if (previous && JSON.stringify(previous) !== JSON.stringify(row))
        throw invalid('流水在读取时发生变化，请重新查询。');
      entries.set(row.id, row);
    }
    if (!result.nextCursor) return publisherCreditTimeline([...entries.values()], period);
    if (cursors.has(result.nextCursor)) throw invalid('趋势分页位置重复，尚未完整读取，请重试。');
    cursors.add(result.nextCursor);
    cursor = result.nextCursor;
  }
  throw invalid('所选范围记录较多，尚未完整读取。请缩短范围后查看趋势。');
}
