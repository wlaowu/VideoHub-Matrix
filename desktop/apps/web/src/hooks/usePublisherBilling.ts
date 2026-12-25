import { useCallback, useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { publisherApi, publisherError } from '../api/publisher';
import { matchesAccountScope } from '../api/account-scope';
import { useTransientMessage } from './useTransientMessage';
import {
  loadPublisherCreditTimeline,
  publisherCreditPeriod,
  type CreditDays,
  type PublisherCreditTimeline,
} from '../domain/publisher-credit-trend';
import {
  publisherBillingCommand,
  type PublisherBillingCommand,
  type PublisherTariff,
  type PublisherWallet,
  type PublisherPackages,
  type PublisherLedger,
  type PublisherHistory,
  type PublisherOrders,
  type PublisherOrder,
} from '../../../../contracts/publisher-billing';

export type BillingTab = 'ledger' | 'history' | 'packages' | 'orders';
export type BillingQuery = 'config' | 'wallet' | BillingTab;
export type BillingRecordTab = Exclude<BillingTab, 'packages'>;
export const publisherBillingPageSize = 10;
export type BillingQueryState = {
  busy: boolean;
  error: string;
  loadedAt: number | null;
  stale: boolean;
};
export type BillingFilters = { category: string; from: string; to: string };
const queryKinds: BillingQuery[] = ['config', 'wallet', 'ledger', 'history', 'packages', 'orders'];
const emptyStatuses = (): Record<BillingQuery, BillingQueryState> => {
  const value: BillingQueryState = { busy: false, error: '', loadedAt: null, stale: true };
  return {
    config: { ...value },
    wallet: { ...value },
    ledger: { ...value },
    history: { ...value },
    packages: { ...value },
    orders: { ...value },
  };
};
const pendingSchema = z
  .object({
    action: z.literal('create'),
    option_id: z.string(),
    price_version: z.string(),
    request_id: z.string(),
  })
  .strict();
function appendUnique<T>(previous: T[], incoming: T[], identity: (row: T) => string) {
  return [...new Map([...previous, ...incoming].map((row) => [identity(row), row])).values()];
}
function localError(message: string) {
  return { code: 'publisher_billing_client', message };
}
function dateRange(filters: BillingFilters) {
  if (filters.from && filters.to && filters.from > filters.to)
    throw localError('开始日期不能晚于结束日期。');
  const iso = (value: string, end: boolean) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw localError('请选择有效日期。');
    const date = new Date(`${value}T${end ? '23:59:59.999' : '00:00:00.000'}`);
    if (!Number.isFinite(date.getTime())) throw localError('请选择有效日期。');
    return date.toISOString();
  };
  return {
    ...(filters.from ? { from: iso(filters.from, false) } : {}),
    ...(filters.to ? { to: iso(filters.to, true) } : {}),
  };
}
function codeOf(error: unknown) {
  return error && typeof error === 'object' ? Reflect.get(error, 'code') : undefined;
}

export function usePublisherBilling(
  account: string,
  profile: string,
  ready: boolean,
  workspaceReady: boolean,
  capable: boolean,
  session: string,
) {
  const [config, setConfig] = useState<PublisherTariff | null>(null);
  const [wallet, setWallet] = useState<PublisherWallet | null>(null);
  const [packages, setPackages] = useState<PublisherPackages | null>(null);
  const [ledger, setLedger] = useState<PublisherLedger | null>(null);
  const [history, setHistory] = useState<PublisherHistory | null>(null);
  const [orders, setOrders] = useState<PublisherOrders | null>(null);
  const [statuses, setStatuses] = useState(emptyStatuses);
  const [tab, setTab] = useState<BillingTab>('ledger');
  const [recordPages, setRecordPages] = useState({ ledger: 1, history: 1, orders: 1 });
  const failedPages = useRef(new Map<BillingRecordTab, number>());
  const pageFlights = useRef(new Set<BillingRecordTab>());
  const [filters, setFilters] = useState<BillingFilters>({ category: '', from: '', to: '' });
  const [filterError, setFilterError] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useTransientMessage();
  const [storageError, setStorageError] = useState('');
  const [pending, setPending] = useState<z.infer<typeof pendingSchema> | null>(null);
  const [order, setOrder] = useState<PublisherOrder | null>(null);
  const [orderId, setOrderId] = useState<string | null>(null);
  const [orderOpen, setOrderOpen] = useState(false);
  const [detailBusy, setDetailBusy] = useState(false);
  const [mutationBusy, setMutationBusy] = useState(false);
  const [trendDays, setTrendDays] = useState<CreditDays>(30);
  const [trendQuantity, setTrendQuantity] = useState(false);
  const [trend, setTrend] = useState<PublisherCreditTimeline | null>(null);
  const [trendState, setTrendState] = useState<BillingQueryState>({
    busy: false,
    error: '',
    loadedAt: null,
    stale: true,
  });
  const trendVersion = useRef(0),
    trendFlight = useRef(false),
    trendQueued = useRef(false);
  const trendView = useRef({ days: trendDays, state: trendState });
  trendView.current = { days: trendDays, state: trendState };
  const epoch = useRef(0),
    detailEpoch = useRef(0),
    mutating = useRef(false);
  const owner = JSON.stringify([account, profile, session]);
  const identity = useRef(owner);
  identity.current = owner;
  const inFlight = useRef(new Set<BillingQuery>()),
    queued = useRef(new Set<BillingQuery>());
  const revisions = useRef<Partial<Record<BillingQuery, number>>>({});
  const values = useRef({ ledger, history, orders, statuses, filters, tab, pending, recordPages });
  values.current = { ledger, history, orders, statuses, filters, tab, pending, recordPages };
  const active = useRef(false),
    scroll = useRef(0);
  const storageKey = 'publisher-checkout-v1:' + profile;
  const current = (generation: number, scope: string) =>
    generation === epoch.current && identity.current === scope;
  async function call(command: PublisherBillingCommand) {
    const generation = epoch.current,
      scope = owner;
    const reply = await publisherApi.publisherBilling(command);
    if (!current(generation, scope)) throw localError('软件账号已改变，请重新读取。');
    const matches = await matchesAccountScope(reply.owner, account, profile);
    if (!current(generation, scope) || !matches)
      throw localError('积分记录与当前软件账号不匹配，请重新读取。');
    return reply;
  }
  const status = (kind: BillingQuery, patch: Partial<BillingQueryState>) =>
    setStatuses((old) => ({ ...old, [kind]: { ...old[kind], ...patch } }));
  async function query(kind: BillingQuery, more = false): Promise<number | null> {
    if (!ready || !capable) return null;
    const sequence = (revisions.current[kind] ?? 0) + 1;
    revisions.current[kind] = sequence;
    let range: { from?: string; to?: string } = {};
    try {
      if (kind === 'ledger') range = dateRange(values.current.filters);
    } catch (cause) {
      setFilterError(publisherError(cause));
      queued.current.delete(kind);
      return null;
    }
    if (inFlight.current.has(kind)) {
      queued.current.add(kind);
      return null;
    }
    const generation = epoch.current,
      scope = owner;
    inFlight.current.add(kind);
    status(kind, { busy: true, error: '', stale: true });
    const cursor =
      kind === 'ledger'
        ? values.current.ledger?.nextCursor
        : kind === 'history'
          ? values.current.history?.nextCursor
          : kind === 'orders'
            ? values.current.orders?.nextCursor
            : null;
    const command: PublisherBillingCommand =
      kind === 'ledger'
        ? publisherBillingCommand.parse({
            action: kind,
            category: values.current.filters.category || null,
            cursor: more ? (cursor ?? null) : null,
            ...range,
          })
        : kind === 'history' || kind === 'orders'
          ? { action: kind, cursor: more ? (cursor ?? null) : null }
          : { action: kind };
    let fillFirstPage = false;
    try {
      const reply = await call(command);
      if (!current(generation, scope) || revisions.current[kind] !== sequence) return null;
      if (reply.kind !== kind) throw localError('积分响应类型不匹配，请重试。');
      let repeated = false;
      let count = 0;
      switch (reply.kind) {
        case 'config':
          setConfig(reply.data);
          break;
        case 'wallet':
          setWallet(reply.data);
          break;
        case 'packages':
          setPackages(reply.data);
          break;
        case 'ledger': {
          repeated = !!more && !!cursor && reply.data.nextCursor === cursor;
          const items = more
            ? appendUnique(values.current.ledger?.items ?? [], reply.data.items, (r) => r.id)
            : reply.data.items;
          count = items.length;
          const value = {
            ...reply.data,
            nextCursor: repeated ? null : reply.data.nextCursor,
            items,
          };
          values.current.ledger = value;
          setLedger(value);
          break;
        }
        case 'history': {
          repeated = !!more && !!cursor && reply.data.nextCursor === cursor;
          const items = more
            ? appendUnique(
                values.current.history?.items ?? [],
                reply.data.items,
                (r) => r.requestId,
              )
            : reply.data.items;
          count = items.length;
          const value = {
            ...reply.data,
            nextCursor: repeated ? null : reply.data.nextCursor,
            items,
          };
          values.current.history = value;
          setHistory(value);
          break;
        }
        case 'orders': {
          repeated = !!more && !!cursor && reply.data.nextCursor === cursor;
          const items = more
            ? appendUnique(values.current.orders?.items ?? [], reply.data.items, (r) => r.id)
            : reply.data.items;
          count = items.length;
          const value = {
            ...reply.data,
            nextCursor: repeated ? null : reply.data.nextCursor,
            items,
          };
          values.current.orders = value;
          setOrders(value);
          break;
        }
      }
      if (!more && (kind === 'ledger' || kind === 'history' || kind === 'orders')) {
        values.current.recordPages = { ...values.current.recordPages, [kind]: 1 };
        setRecordPages((old) => ({ ...old, [kind]: 1 }));
        failedPages.current.delete(kind);
        fillFirstPage = count < publisherBillingPageSize && !!values.current[kind]?.nextCursor;
      }
      status(kind, {
        loadedAt: Date.now(),
        stale: false,
        error: repeated ? '分页位置重复，已保留记录，请刷新后继续。' : '',
      });
      if (repeated && (kind === 'ledger' || kind === 'history' || kind === 'orders'))
        failedPages.current.delete(kind);
      return repeated ? null : count;
    } catch (cause) {
      if (current(generation, scope) && revisions.current[kind] === sequence)
        status(kind, { error: publisherError(cause) });
      return null;
    } finally {
      if (current(generation, scope)) {
        inFlight.current.delete(kind);
        if (queued.current.delete(kind)) void query(kind);
        else if (fillFirstPage && (kind === 'ledger' || kind === 'history' || kind === 'orders'))
          void changeRecordPage(kind, 1);
        else status(kind, { busy: false });
      }
    }
  }
  async function changeRecordPage(kind: BillingRecordTab, page: number) {
    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      inFlight.current.has(kind) ||
      pageFlights.current.has(kind)
    )
      return;
    const data = values.current[kind];
    if (!data) return;
    if (
      page * publisherBillingPageSize <= data.items.length ||
      (!data.nextCursor &&
        page <= Math.max(1, Math.ceil(data.items.length / publisherBillingPageSize)))
    ) {
      setRecordPages((old) => ({ ...old, [kind]: page }));
      return;
    }
    if (
      !data.nextCursor ||
      (page !== values.current.recordPages[kind] + 1 &&
        !(
          page === values.current.recordPages[kind] &&
          data.items.length < page * publisherBillingPageSize
        ))
    )
      return;
    const generation = epoch.current,
      scope = owner;
    failedPages.current.set(kind, page);
    pageFlights.current.add(kind);
    const deadline = performance.now() + 30_000;
    try {
      for (let attempt = 0; attempt < 50 && performance.now() < deadline; attempt++) {
        const count = await query(kind, true);
        if (!current(generation, scope) || count === null) return;
        if (count >= page * publisherBillingPageSize || !values.current[kind]?.nextCursor) {
          failedPages.current.delete(kind);
          if (count > (page - 1) * publisherBillingPageSize)
            setRecordPages((old) => ({ ...old, [kind]: page }));
          return;
        }
      }
      if (current(generation, scope))
        status(kind, { error: '记录分页尚未完整读取，请重试继续。已读取的记录已保留。' });
    } finally {
      if (current(generation, scope)) pageFlights.current.delete(kind);
    }
  }
  function retryRecords(kind: BillingRecordTab) {
    const page = failedPages.current.get(kind);
    if (page) void changeRecordPage(kind, page);
    else void query(kind);
  }
  function readPending() {
    try {
      const raw = localStorage.getItem(storageKey);
      const value = raw ? pendingSchema.parse(JSON.parse(raw)) : null;
      if (value) publisherBillingCommand.parse(value);
      setPending(value);
      setStorageError('');
    } catch {
      setStorageError('本机未完成充值记录暂不可读，已暂停新建充值。请保留数据并重试读取。');
    }
  }
  async function readTrend(days = trendView.current.days) {
    if (!ready || !capable) return;
    const sequence = ++trendVersion.current;
    trendView.current.days = days;
    setTrendDays(days);
    setTrend(null);
    setTrendState((old) => ({ ...old, busy: true, error: '' }));
    if (trendFlight.current) {
      trendQueued.current = true;
      return;
    }
    trendFlight.current = true;
    const generation = epoch.current,
      scope = owner;
    const period = publisherCreditPeriod(days);
    const valid = () => current(generation, scope) && sequence === trendVersion.current;
    try {
      const data = await loadPublisherCreditTimeline(
        period,
        async (cursor) => {
          const reply = await call({
            action: 'ledger',
            category: null,
            cursor,
            limit: 100,
            from: period.from,
            to: period.to,
          });
          if (reply.kind !== 'ledger') throw localError('趋势响应类型不匹配，请重试。');
          return reply.data;
        },
        valid,
      );
      if (valid()) {
        setTrend(data);
        setTrendState({ busy: false, error: '', loadedAt: Date.now(), stale: false });
      }
    } catch (cause) {
      if (valid()) setTrendState((old) => ({ ...old, busy: false, error: publisherError(cause) }));
    } finally {
      if (current(generation, scope)) {
        trendFlight.current = false;
        if (trendQueued.current) {
          trendQueued.current = false;
          void readTrend();
        }
        // The wallet may have been read before the settlements included in this trend.
        // Re-read its authoritative balance instead of deriving it from the chart.
        if (valid()) void query('wallet');
      }
    }
  }
  useEffect(() => {
    epoch.current++;
    inFlight.current = new Set();
    queued.current = new Set();
    revisions.current = {};
    trendVersion.current++;
    trendFlight.current = false;
    trendQueued.current = false;
    setTrend(null);
    setTrendState({ busy: false, error: '', loadedAt: null, stale: true });
    setConfig(null);
    setWallet(null);
    setPackages(null);
    setLedger(null);
    setHistory(null);
    setOrders(null);
    setRecordPages({ ledger: 1, history: 1, orders: 1 });
    failedPages.current.clear();
    pageFlights.current = new Set();
    setStatuses(emptyStatuses());
    setPending(null);
    setOrder(null);
    setOrderId(null);
    setOrderOpen(false);
    setDetailBusy(false);
    setError('');
    setMessage('');
    setStorageError('');
    setMutationBusy(false);
    mutating.current = false;
    const initialGeneration = epoch.current,
      initialOwner = owner;
    // StrictMode may mount, clean up, and mount again before the first paint.
    // Start reads only for the generation that survives that cycle.
    queueMicrotask(() => {
      if (!current(initialGeneration, initialOwner)) return;
      if (ready) {
        readPending();
        if (capable) {
          void query('config');
          void query('wallet');
        } else if (workspaceReady) {
          const generation = epoch.current,
            scope = owner;
          void call({ action: 'tariff' })
            .then((reply) => {
              if (current(generation, scope) && reply.kind === 'tariff') {
                setConfig(reply.data.tariff);
              }
            })
            .catch((cause) => {
              if (current(generation, scope)) status('config', { error: publisherError(cause) });
            });
        }
      }
    });
    return () => {
      epoch.current++;
      detailEpoch.current++;
      trendVersion.current++;
    };
  }, [account, profile, session, ready, capable]);
  useEffect(() => {
    if (!ready || !capable) return;
    const updatePrices = () => {
      if (document.visibilityState === 'hidden') return;
      if (!inFlight.current.has('config')) void query('config');
      if (active.current) {
        if (!trendFlight.current) void readTrend();
      } else if (!inFlight.current.has('wallet')) void query('wallet');
    };
    const timer = window.setInterval(updatePrices, 60_000);
    window.addEventListener('focus', updatePrices);
    document.addEventListener('visibilitychange', updatePrices);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', updatePrices);
      document.removeEventListener('visibilitychange', updatePrices);
    };
  }, [account, profile, session, ready, capable]);
  function enter() {
    active.current = true;
    const refreshTrend =
      !trendFlight.current &&
      (trendView.current.state.stale || trendView.current.state.loadedAt === null);
    // A new or running trend already finishes by re-reading the wallet.
    // A cached trend still needs an independent balance check on entry.
    const walletAfterTrend = refreshTrend || trendFlight.current;
    for (const kind of ['config', 'wallet', values.current.tab] as BillingQuery[]) {
      const value = values.current.statuses[kind];
      if (
        !(kind === 'wallet' && walletAfterTrend) &&
        !inFlight.current.has(kind) &&
        (kind === 'config' || kind === 'wallet' || value.stale || value.loadedAt === null)
      )
        void query(kind);
    }
    if (refreshTrend) void readTrend();
  }
  function chooseTab(next: BillingTab) {
    setTab(next);
    setError('');
    const value = values.current.statuses[next];
    if (value.stale || value.loadedAt === null) void query(next);
  }
  function refresh() {
    setStatuses((old) => {
      const next = { ...old };
      for (const kind of queryKinds) next[kind] = { ...old[kind], stale: true };
      return next;
    });
    void query('config');
    void query('wallet');
    void query(values.current.tab);
    void readTrend();
  }
  function changeFilters(next: BillingFilters) {
    setFilters(next);
    values.current.filters = next;
    setFilterError('');
    setLedger(null);
    setRecordPages((old) => ({ ...old, ledger: 1 }));
    failedPages.current.delete('ledger');
    void query('ledger');
  }
  async function mutate(action: () => Promise<void>) {
    if (!ready || mutating.current) return false;
    const generation = epoch.current,
      scope = owner;
    mutating.current = true;
    setMutationBusy(true);
    setError('');
    setMessage('');
    try {
      await action();
      return current(generation, scope);
    } catch (cause) {
      if (current(generation, scope)) setError(publisherError(cause));
      return false;
    } finally {
      if (current(generation, scope)) {
        mutating.current = false;
        setMutationBusy(false);
      }
    }
  }
  function invalidate() {
    setTrendState((old) => ({ ...old, stale: true }));
    setStatuses((old) => ({
      ...old,
      wallet: { ...old.wallet, stale: true },
      ledger: { ...old.ledger, stale: true },
      history: { ...old.history, stale: true },
      orders: { ...old.orders, stale: true },
    }));
    if (active.current) {
      void query('wallet');
      void query(values.current.tab);
      void readTrend();
    }
  }
  function clearPending(command: z.infer<typeof pendingSchema>) {
    try {
      if (localStorage.getItem(storageKey) === JSON.stringify(command))
        localStorage.removeItem(storageKey);
      setPending(null);
    } catch {
      setStorageError('订单已可查询，但本机充值记录未能更新。请恢复存储后沿原编号核对。');
      throw localError('本机充值记录未能更新，请保留原编号并重试核对。');
    }
  }
  async function purchase(optionId: string) {
    if (!workspaceReady || storageError || !packages) return false;
    return mutate(async () => {
      const command = values.current.pending ?? {
        action: 'create' as const,
        option_id: optionId,
        price_version: packages.priceVersion,
        request_id: crypto.randomUUID(),
      };
      if (command.option_id !== optionId) throw localError('请先核对上一笔充值结果。');
      try {
        localStorage.setItem(storageKey, JSON.stringify(command));
        setPending(command);
      } catch {
        setStorageError('充值意图未能保存，请恢复本机存储后重试。');
        throw localError('充值意图尚未保存，尚未创建订单。');
      }
      try {
        const reply = await call(command);
        if (reply.kind !== 'order') throw localError('订单响应类型不匹配。');
        setOrder(reply.data);
        setOrderId(reply.data.id);
        clearPending(command);
        if (active.current) setOrderOpen(true);
        invalidate();
        setMessage('订单已创建，请核对付款和到账状态。');
      } catch (cause) {
        if (
          [
            'PRODUCT_VERSION_CHANGED',
            'PRODUCT_NOT_FOUND',
            'OPERATOR_PAYMENT_FORBIDDEN',
            'PAYMENTS_NOT_READY',
            'INPUT_INVALID',
            'PRODUCT_OPTION_UNAVAILABLE',
            'PRODUCT_CATALOG_UNAVAILABLE',
          ].includes(String(codeOf(cause)))
        ) {
          clearPending(command);
          void query('packages');
        }
        throw cause;
      }
    });
  }
  async function readOrder(id: string, refreshOrder = false) {
    const request = ++detailEpoch.current,
      generation = epoch.current,
      scope = owner;
    setOrder((previous) => (previous?.id === id ? previous : null));
    setOrderId(id);
    setOrderOpen(true);
    setDetailBusy(true);
    setError('');
    try {
      const reply = await call({ action: refreshOrder ? 'refresh' : 'get', id });
      if (!current(generation, scope) || request !== detailEpoch.current) return;
      if (reply.kind !== 'order') throw localError('订单响应类型不匹配。');
      setOrder(reply.data);
      setOrderId(reply.data.id);
      if (refreshOrder) invalidate();
    } catch (cause) {
      if (current(generation, scope) && request === detailEpoch.current)
        setError(publisherError(cause));
    } finally {
      if (current(generation, scope) && request === detailEpoch.current) setDetailBusy(false);
    }
  }
  async function checkPending() {
    const command = values.current.pending;
    if (!command) return;
    await mutate(async () => {
      const reply = await call({ action: 'by_key', request_id: command.request_id });
      if (reply.kind !== 'order') throw localError('订单响应类型不匹配。');
      setOrder(reply.data);
      setOrderId(reply.data.id);
      clearPending(command);
      if (active.current) setOrderOpen(true);
      invalidate();
    });
  }
  async function pay(id: string) {
    const generation = epoch.current,
      scope = owner;
    await mutate(async () => {
      await publisherApi.openPublisherPayment(id);
      if (current(generation, scope)) setMessage('已打开原订单付款页，请返回核对付款与到账。');
    });
  }
  const leave = useCallback(() => {
    active.current = false;
    detailEpoch.current++;
    setOrderOpen(false);
    setOrderId(null);
    setDetailBusy(false);
  }, []);
  return {
    config,
    wallet,
    packages,
    ledger,
    history,
    orders,
    statuses,
    tab,
    recordPages,
    changeRecordPage,
    retryRecords,
    filters,
    filterError,
    error,
    message,
    storageError,
    pending,
    order,
    orderId,
    orderOpen,
    detailBusy,
    mutationBusy,
    trend,
    trendState,
    trendDays,
    trendQuantity,
    setTrendQuantity,
    readTrend,
    scroll,
    query,
    enter,
    leave,
    chooseTab,
    refresh,
    changeFilters,
    purchase,
    checkPending,
    readOrder,
    pay,
    readPending,
    closeOrder: () => {
      detailEpoch.current++;
      setOrderOpen(false);
      setOrderId(null);
      setDetailBusy(false);
      setError('');
    },
    invalidate,
  };
}
export type PublisherBillingState = ReturnType<typeof usePublisherBilling>;
