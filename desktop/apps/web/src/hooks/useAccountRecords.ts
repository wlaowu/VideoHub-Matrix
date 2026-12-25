import { matchesAccountScope } from '../api/account-scope';
import { useEffect, useRef, useState } from 'react';
import type { AccountRecords, OrderDetail } from '../../../../contracts/account-records';
import { publisherApi, publisherError } from '../api/publisher';
type Data<K extends AccountRecords['kind']> = Extract<AccountRecords, { kind: K }>['data'];
export type RecordTab = 'history' | 'ledger' | 'orders';
type RecordsState = {
  summary: Data<'summary'> | null;
  ledger: Data<'ledger'>['entries'];
  history: Data<'history'>['requests'];
  orders: Data<'orders'>['orders'];
  ledgerCursor: number | null;
  historyCursor: string | null;
  ordersCursor: Data<'orders'>['nextBefore'];
  ordersLoaded: boolean;
};
function empty(): RecordsState {
  return {
    summary: null,
    ledger: [],
    history: [],
    orders: [],
    ledgerCursor: null,
    historyCursor: null,
    ordersCursor: null,
    ordersLoaded: false,
  };
}
async function owned(record: AccountRecords, account: string, profile: string) {
  if (record.owner.account_id !== account) return false;
  if (
    (record.kind === 'orders' ||
      record.kind === 'order' ||
      record.kind === 'refunds' ||
      record.kind === 'catalog') &&
    record.data.accountId !== account
  )
    return false;
  return matchesAccountScope(record.owner, account, profile);
}
export function useAccountRecords(account: string, profile: string, ready: boolean) {
  const [data, setData] = useState(empty);
  const [tab, setTab] = useState<RecordTab>('history');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('点击刷新，查看当前发布业务的积分与记录。');
  const [error, setError] = useState('');
  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);
  const [detailError, setDetailError] = useState('');
  const request = useRef(0),
    detailRequest = useRef(0),
    identity = useRef(profile),
    loading = useRef(false);
  identity.current = ready ? profile : '';
  useEffect(() => {
    request.current++;
    detailRequest.current++;
    loading.current = false;
    setData(empty());
    setBusy(false);
    setError('');
    setDetail(null);
    setDetailId(null);
    setDetailBusy(false);
    setDetailError('');
    setNotice('点击刷新，查看当前发布业务的积分与记录。');
    return () => {
      request.current++;
      detailRequest.current++;
      identity.current = '';
    };
  }, [profile, ready]);
  const load = async (more = false, selected = tab) => {
    if (loading.current || !ready) return;
    const epoch = ++request.current,
      owner = profile;
    loading.current = true;
    setBusy(true);
    setError('');
    try {
      const results =
        selected === 'orders'
          ? [
              await publisherApi.commerce({
                kind: 'orders',
                cursor: more ? data.ordersCursor : null,
              }),
            ]
          : more
            ? [
                await publisherApi.billing(
                  selected === 'history'
                    ? { kind: 'history', cursor: data.historyCursor }
                    : { kind: 'ledger', cursor: data.ledgerCursor },
                ),
              ]
            : await Promise.all([
                publisherApi.billing({ kind: 'summary' }),
                publisherApi.billing({ kind: 'ledger' }),
                publisherApi.billing({ kind: 'history' }),
              ]);
      if (epoch !== request.current || identity.current !== owner) return;
      if (!(await Promise.all(results.map((r) => owned(r, account, owner)))).every(Boolean))
        throw { code: 'account_protocol_invalid', message: '记录与当前账号不匹配，请刷新账号。' };
      if (epoch !== request.current || identity.current !== owner) return;
      setData((previous) => {
        const next = { ...previous };
        for (const record of results) {
          switch (record.kind) {
            case 'summary':
              next.summary = record.data;
              break;
            case 'ledger':
              next.ledger = more
                ? [...previous.ledger, ...record.data.entries]
                : record.data.entries;
              next.ledgerCursor = record.data.nextBeforeVersion ?? null;
              break;
            case 'history':
              next.history = more
                ? [...previous.history, ...record.data.requests]
                : record.data.requests;
              next.historyCursor = record.data.nextBeforeRequestId ?? null;
              break;
            case 'orders':
              next.orders = more
                ? [
                    ...new Map(
                      [...previous.orders, ...record.data.orders].map((r) => [r.id, r]),
                    ).values(),
                  ]
                : record.data.orders;
              next.ordersCursor = record.data.nextBefore;
              next.ordersLoaded = true;
              break;
          }
        }
        return next;
      });
      const summary = results.find((r) => r.kind === 'summary')?.data ?? data.summary;
      setNotice(
        selected === 'orders'
          ? '这里只显示本账号的视频发布业务订单；充值尚未开放。'
          : `${summary?.operatorExempt ? '内部豁免' : summary?.billingMode === 'trial' ? '积分试算' : '尚未定价'} · 当前不扣平台积分；上游服务用量另计。`,
      );
    } catch (cause) {
      if (epoch === request.current && identity.current === owner) setError(publisherError(cause));
    } finally {
      if (epoch === request.current) {
        loading.current = false;
        setBusy(false);
      }
    }
  };
  const closeDetail = () => {
    detailRequest.current++;
    setDetailId(null);
    setDetail(null);
    setDetailError('');
    setDetailBusy(false);
  };
  const openDetail = async (id: string) => {
    if (!ready) return;
    const epoch = ++detailRequest.current,
      owner = profile;
    setDetailId(id);
    setDetail(null);
    setDetailError('');
    setDetailBusy(true);
    try {
      const record = await publisherApi.commerce({
        kind: 'order',
        cursor: { source: 'business', id },
      });
      if (epoch !== detailRequest.current || identity.current !== owner) return;
      if (
        record.kind !== 'order' ||
        record.data.accountId !== account ||
        record.data.order.id !== id ||
        !(await owned(record, account, owner))
      )
        throw {
          code: 'account_protocol_invalid',
          message: '订单记录与当前账号不匹配，请刷新账号。',
        };
      if (epoch === detailRequest.current && identity.current === owner) setDetail(record);
    } catch (cause) {
      if (epoch === detailRequest.current && identity.current === owner)
        setDetailError(publisherError(cause));
    } finally {
      if (epoch === detailRequest.current && identity.current === owner) setDetailBusy(false);
    }
  };
  return {
    data,
    tab,
    busy,
    notice,
    error,
    detail,
    detailId,
    detailBusy,
    detailError,
    load,
    openDetail,
    closeDetail,
    chooseTab: (next: RecordTab) => {
      setTab(next);
      if (next === 'orders' && !data.ordersLoaded) void load(false, next);
    },
  };
}
