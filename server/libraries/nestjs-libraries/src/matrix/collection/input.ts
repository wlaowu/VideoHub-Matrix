import { HttpException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';

export type Tx = Prisma.TransactionClient;
export type Body = Record<string, unknown>;
export function fail(status: number, code: string): never {
  throw new HttpException({ version: 1, code }, status);
}
export function check(valid: unknown): asserts valid {
  if (!valid) fail(400, 'INVALID_INPUT');
}
export function fields(obj: unknown, keys: string[]): asserts obj is Body {
  check(
    obj &&
      typeof obj === 'object' &&
      !Array.isArray(obj) &&
      Object.keys(obj).every((k) => keys.includes(k)),
  );
}
export function message(body: Body, keys: string[]) {
  fields(body, ['version', ...keys]);
  check(body.version === 1);
}
export function text(value: unknown) {
  check(
    typeof value === 'string' &&
      value.length > 0 &&
      value.length <= 256 &&
      value.trim() === value &&
      !/[\x00-\x1F]/.test(value),
  );
  return value;
}
export function identifier(value: unknown) {
  const id = text(value);
  check(/^[a-zA-Z0-9_.-]+$/.test(id));
  return id;
}
function digits(value: unknown) {
  const id = text(value);
  check(/^\d+$/.test(id));
  return id;
}
export function creator(value: unknown) {
  fields(value, ['platform', 'creatorUid']);
  check(value.platform === 'douyin');
  return { platform: 'douyin', creatorUid: digits(value.creatorUid) };
}
export function source(value: unknown) {
  const label = identifier(value);
  check(['IMPORT', 'SEARCH', 'SIMILAR', 'HOT'].includes(label));
  return label;
}
// Preserve opaque cursor bytes without trimming. Lone surrogates are not valid UTF-8.
function opaque(value: unknown, maxBytes: number, first: boolean) {
  check(
    typeof value === 'string' &&
      (first || value.length > 0) &&
      Buffer.byteLength(value, 'utf8') <= maxBytes &&
      !/[\uD800-\uDFFF]/u.test(value),
  );
  return value;
}
export function position(value: unknown) {
  fields(value, ['cursor', 'offset', 'search_id', 'backtrace', 'page']);
  if ('cursor' in value) {
    check(Object.keys(value).length === 1);
    return { cursor: digits(value.cursor) };
  }
  const page = digits(value.page);
  check(/^[1-9][0-9]{0,2}$/.test(page) && Number(page) <= 200);
  return {
    offset: digits(value.offset),
    search_id: opaque(value.search_id, 1024, page === '1'),
    backtrace: opaque(value.backtrace, 4096, page === '1'),
    page,
  };
}
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sorted((value as Body)[key])]),
  );
}
export const digest = (value: unknown) =>
  createHash('sha256')
    .update(JSON.stringify(sorted(value)))
    .digest('hex');
export const discovery = 'mock.discovery.page';
export function query(body: Body) {
  message(body, [
    'requestId',
    'policyVersion',
    'scope',
    'assignmentId',
    'batchId',
    'endpoint',
    'params',
    'position',
  ]);
  const { scope, endpoint, params } = body;
  const common = {
    requestId: identifier(body.requestId),
    policyVersion: identifier(body.policyVersion),
    batchId: identifier(body.batchId),
    position: position(body.position),
  };
  if (scope === 'assigned') {
    check(endpoint === 'mock.creator.page' && 'cursor' in common.position);
    return {
      ...common,
      endpoint,
      assignmentId: identifier(body.assignmentId),
      params: creator(params),
    };
  }
  check(scope === 'discovery' && endpoint === discovery && body.assignmentId === undefined);
  fields(params, ['platform', 'query']);
  check(params.platform === 'douyin');
  return {
    ...common,
    endpoint,
    assignmentId: null,
    params: { platform: 'douyin', query: text(params.query) },
  };
}
export function receipt(body: Body) {
  const base = ['orderId', 'requestId', 'executionId', 'receiptId', 'outcome', 'providerRequestId'];
  const ids = {
    orderId: identifier(body?.orderId),
    requestId: identifier(body?.requestId),
    executionId: identifier(body?.executionId),
    receiptId: identifier(body?.receiptId),
  };
  if (body.providerRequestId !== undefined) identifier(body.providerRequestId);
  if (body.outcome !== 'PAGE') {
    message(body, [...base, 'error', 'retryAt', 'scope']);
    check(body.outcome === 'UNKNOWN' || body.outcome === 'ERROR');
    const error = identifier(body.error);
    check(
      [
        '401',
        '402',
        '403',
        '404',
        '429',
        '500',
        'READ_TIMEOUT',
        'DISCONNECTED',
        'INVALID_PAGE',
        'UNEXPECTED_RESPONSE',
      ].includes(error),
    );
    check(body.scope === undefined || body.scope === 'account' || body.scope === 'endpoint');
    if (body.scope !== undefined) check(error === '403' || error === '429');
    if (body.retryAt !== undefined) {
      const stamp = text(body.retryAt);
      check(error === '429' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(stamp));
      const parsed = Date.parse(stamp);
      check(
        Number.isFinite(parsed) &&
          new Date(parsed).toISOString().slice(0, 19) === stamp.slice(0, 19),
      );
    }
    return { ...ids, error };
  }
  message(body, [...base, 'items', 'hasMore', 'nextPosition']);
  check(Array.isArray(body.items) && typeof body.hasMore === 'boolean');
  if (body.items.length > 100 || Buffer.byteLength(JSON.stringify(body)) > 1048576)
    fail(413, 'PAGE_TOO_LARGE');
  if (body.hasMore) position(body.nextPosition);
  else check(body.nextPosition === null);
  return { ...ids, error: null };
}
export function pageData(body: Body, endpoint: string) {
  const items = (body.items as unknown[]).map((item) => {
    if (endpoint === discovery) {
      fields(item, ['platform', 'creatorUid', 'source']);
      return {
        ...creator({ platform: item.platform, creatorUid: item.creatorUid }),
        source: source(item.source),
      };
    }
    fields(item, ['workId']);
    return { workId: digits(item.workId) };
  });
  return {
    items,
    hasMore: body.hasMore as boolean,
    nextPosition: body.nextPosition as Prisma.InputJsonObject | null,
  };
}
