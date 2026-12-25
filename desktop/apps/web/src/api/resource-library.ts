import { invoke } from '@tauri-apps/api/core';
import { z } from 'zod';
import {
  resourceQuerySchema,
  resourceResultSchema,
  resourceErrorSchema,
  type Theater,
  type ResourceError,
  type ResourceQuery,
  type ResourceResult,
} from '../../../../contracts/resource-library';

const messages: Record<ResourceError['code'], string> = {
  resource_input: '请检查筛选条件，最小值不能超过最大值。',
  resource_protocol: '资源服务返回的资料格式不兼容，请联系服务提供方。',
  resource_session: '软件登录已失效，请重新登录。',
  resource_access: '当前账号无权读取资源库，请查看账号与授权。',
  resource_denied: '资源入口拒绝本次访问，请核对账号权限或服务地址后重试。',
  resource_unavailable_denied: '资源库服务尚未就绪，请联系服务提供方。',
  resource_scope: '软件会话已变化，请重新打开资源库。',
  resource_unavailable: '资源库服务尚未就绪，请联系服务提供方。',
  resource_discovery_unsupported: '精选资源服务准备中，仍可浏览全部资源。',
  resource_summary_unsupported: '平台统计服务待更新，仍可正常浏览资源。',
  resource_not_found: '该资源不存在或当前不可见，请刷新列表。',
  resource_version: '当前软件版本不满足资源服务要求，请联系提供方升级。',
  resource_rate_limited: '读取过于频繁，请稍后刷新。',
  resource_busy: '资源读取繁忙，请稍后重试。',
  resource_timeout: '读取资源超时，请稍后重试。',
  resource_network: '暂时无法连接资源服务，请检查网络后重试。',
  resource_redirect: '资源服务地址发生重定向，请联系服务提供方。',
  resource_cancelled: '已取消资源读取。',
  resource_expired: '资源可见期已变化，请刷新资源。',
};
export function resourceFailure(cause: unknown) {
  const parsed = resourceErrorSchema.safeParse(cause);
  const code =
    cause instanceof z.ZodError
      ? 'resource_protocol'
      : parsed.success
        ? parsed.data.code
        : 'resource_unavailable';
  return {
    code,
    message: messages[code] ?? messages.resource_unavailable,
    denied: [
      'resource_session',
      'resource_access',
      'resource_scope',
      'resource_denied',
      'resource_unavailable_denied',
    ].includes(code),
  };
}
export function cancelResourceRequest(request: string) {
  void invoke('publisher_resource_cancel', { request }).catch(() => {
    // UI generations still discard the response if a backend cancellation cannot be acknowledged.
    if (import.meta.env.DEV) console.warn('资源取消未获确认；旧响应仍会丢弃。');
  });
}

const youtubeEnvelope = z.object({
  protocolVersion: z.literal(5),
  resourceLibraryVersion: z.literal(1),
  data: z.record(z.string(), z.unknown()),
  serverTime: z.iso.datetime().optional(),
  validUntil: z.iso.datetime().nullable().optional(),
  discovery: z.unknown().optional(),
});

async function youtubeResource(
  scope: string,
  request: string,
  query: ResourceQuery,
  theater: Theater,
) {
  const params: Record<string, string> = { kind: query.kind, theater };
  switch (query.kind) {
    case 'videos':
      for (const [key, value] of Object.entries(query.filters))
        if (value != null) params[key] = String(value);
      params.pageSize = '20';
      break;
    case 'video':
      params.videoId = query.id;
      break;
    case 'channel':
      params.channelId = query.id;
      break;
    case 'channels':
      Object.assign(params, { page: String(query.page), pageSize: '20', q: query.q });
      break;
    case 'discovery':
      Object.assign(params, { page: String(query.page), board: query.board });
      break;
  }
  const raw = await invoke<unknown>('youtube_access', {
    command: { action: 'resource_query', scope, params },
  });
  const error = z.object({ error_code: z.string() }).safeParse(raw);
  if (error.success) throw { code: error.data.error_code };
  const value = youtubeEnvelope.parse(raw);
  const data = value.data;
  if (query.kind === 'summary') {
    const { asOf, validUntil } = data;
    if (typeof asOf !== 'string' || typeof validUntil !== 'string')
      throw { code: 'resource_protocol' };
    // The wire summary carries its own server timestamps; the shared reader subtracts elapsed time.
    data.validForMs = Date.parse(validUntil) - Date.parse(asOf);
  } else if (query.kind === 'videos' || query.kind === 'discovery') {
    if (!value.serverTime || (query.kind === 'videos' && !value.validUntil))
      throw { code: 'resource_protocol' };
    const until = value.validUntil ?? value.serverTime;
    Object.assign(data, {
      serverTime: value.serverTime,
      validUntil: until,
      validForMs: Date.parse(until) - Date.parse(value.serverTime),
    });
    if (query.kind === 'discovery') {
      const board = z.object({ board: z.literal(query.board) }).parse(value.discovery);
      data.discovery = {
        ...board,
        ...(typeof value.discovery === 'object' ? value.discovery : {}),
      };
    }
  }
  return { scope, request_id: request, result: { kind: query.kind, data } };
}

export function createResourceReader(scope: string, youtube = false, theater: Theater = 'zh') {
  type Entry = { promise: Promise<ResourceResult>; refs: number; cancel: () => void };
  const pending = new Map<string, Entry>();
  return {
    direct: youtube,
    read(query: ResourceQuery, cache?: { action: 'load' | 'check' | 'reload'; detailId?: string }) {
      const input = resourceQuerySchema.parse(query);
      const options =
        input.kind === 'discovery' || (input.kind === 'videos' && !input.filters.videoId)
          ? cache
          : undefined;
      const key = JSON.stringify([input, options]);
      let entry = pending.get(key);
      if (!entry) {
        const request = crypto.randomUUID();
        let stopped = false,
          started = false;
        const began = performance.now();
        // StrictMode can mount, clean up and remount before the first microtask.
        // A request cancelled before dispatch must never reach the native transport.
        const promise = Promise.resolve()
          .then(() => {
            if (stopped) throw { code: 'resource_cancelled' };
            started = true;
            if (youtube) return youtubeResource(scope, request, input, theater);
            return invoke<unknown>('publisher_resource_query', {
              request,
              scope,
              query: input,
              cache: options && { ...options, theater },
            });
          })
          .then((raw) => {
            if (stopped) throw { code: 'resource_cancelled' };
            const result = resourceResultSchema.parse(raw);
            if (result.scope !== scope || result.request_id !== request)
              throw { code: 'resource_scope' };
            if (result.result.kind !== input.kind) throw { code: 'resource_protocol' };
            if (result.result.kind === 'summary') {
              result.result.data.validForMs = Math.max(
                0,
                result.result.data.validForMs - Math.ceil(performance.now() - began),
              );
              if (!result.result.data.validForMs) throw { code: 'resource_expired' };
              return result.result;
            }
            const data = result.result.data;
            if (
              result.result.kind !== input.kind ||
              data.items.length > data.pageSize ||
              data.items.length > data.total ||
              new Set(data.items.map((item) => item.id)).size !== data.items.length
            )
              throw { code: 'resource_protocol' };
            if (
              (input.kind === 'videos' ||
                input.kind === 'channels' ||
                input.kind === 'discovery') &&
              (data.pageSize !== 20 ||
                data.page !== (input.kind === 'videos' ? input.filters.page : input.page))
            )
              throw { code: 'resource_protocol' };
            if (
              (input.kind === 'channel' || input.kind === 'video') &&
              result.result.data.items[0]?.id !== input.id
            )
              throw { code: 'resource_protocol' };
            if (result.result.kind === 'videos' || result.result.kind === 'discovery') {
              const catalog = result.result.data;
              const server = Date.parse(catalog.serverTime);
              const until = Date.parse(catalog.validUntil);
              const expiries = catalog.items.map((item) => Date.parse(item.expiresAt));
              if (
                (catalog.cache?.supported
                  ? until > (expiries.length ? Math.min(...expiries) : Infinity) ||
                    catalog.validForMs > 300000
                  : until !== (expiries.length ? Math.min(...expiries) : server)) ||
                catalog.validForMs > until - server ||
                catalog.items.some(
                  (item) =>
                    Date.parse(item.firstIngestedAt) > server ||
                    Date.parse(item.expiresAt) <= server ||
                    (Date.parse(item.expiresAt) - server !== 300000 &&
                      Date.parse(item.expiresAt) - Date.parse(item.firstIngestedAt) !==
                        7 * 86400000),
                )
              )
                throw { code: 'resource_protocol' };
              catalog.validForMs = Math.max(
                0,
                catalog.validForMs - Math.ceil(performance.now() - began),
              );
              if ((catalog.items.length || catalog.cache?.supported) && catalog.validForMs === 0)
                throw { code: 'resource_expired' };
            }
            return result.result;
          });
        entry = {
          promise,
          refs: 0,
          cancel: () => {
            stopped = true;
            if (started && !youtube) cancelResourceRequest(request);
          },
        };
        const current = entry;
        pending.set(key, current);
        void promise.then(
          () => {
            if (pending.get(key) === current) pending.delete(key);
          },
          () => {
            if (pending.get(key) === current) pending.delete(key);
          },
        );
      }
      const current = entry;
      current.refs++;
      let released = false;
      return {
        promise: current.promise,
        release: () => {
          if (released) return;
          released = true;
          if (--current.refs === 0 && pending.get(key) === current) {
            pending.delete(key);
            current.cancel();
          }
        },
      };
    },
    close() {
      for (const entry of pending.values()) entry.cancel();
      pending.clear();
    },
  };
}
export type ResourceReader = ReturnType<typeof createResourceReader>;
