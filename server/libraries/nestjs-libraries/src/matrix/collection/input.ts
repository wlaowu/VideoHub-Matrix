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
export const canonicalJson = (value: unknown) => JSON.stringify(sorted(value));
export const digest = (value: unknown) =>
  createHash('sha256').update(canonicalJson(value)).digest('hex');
export const discovery = 'mock.discovery.page';
export const resolveCreator = 'mock.creator.resolve';
export const profile = 'mock.creator.profile';
export const catalog = 'mock.catalog.page';
export const isDiscovery = (endpoint: string) =>
  endpoint === discovery || endpoint === profile || endpoint === resolveCreator;

export function secId(value: unknown) {
  const id = text(value);
  check(/^[A-Za-z0-9_-]+$/.test(id));
  return id;
}
export function assignedCreator(params: unknown) {
  fields(params, ['platform', 'creatorUid', 'secUserId']);
  return creator({ platform: params.platform, creatorUid: params.creatorUid });
}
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
    check(common.position.cursor !== undefined);
    if (endpoint === catalog) {
      const key = assignedCreator(params);
      return {
        ...common,
        endpoint,
        assignmentId: identifier(body.assignmentId),
        params: { ...key, secUserId: secId((params as Body).secUserId) },
      };
    }
    check(endpoint === 'mock.creator.page');
    return {
      ...common,
      endpoint,
      assignmentId: identifier(body.assignmentId),
      params: creator(params),
    };
  }
  check(scope === 'discovery' && body.assignmentId === undefined);
  if (endpoint === profile) {
    check(common.position.cursor === '0');
    fields(params, ['platform', 'secUserId']);
    check(params.platform === 'douyin');
    return {
      ...common,
      endpoint,
      assignmentId: null,
      params: { platform: 'douyin', secUserId: secId(params.secUserId) },
    };
  }
  if (endpoint === resolveCreator) {
    fields(params, ['platform', 'type', 'value']);
    check(params.platform === 'douyin' && common.position.cursor === '0');
    const type = identifier(params.type),
      value = text(params.value);
    check(['HANDLE', 'NICKNAME', 'PROFILE', 'VIDEO', 'AUTO', 'SHORT_LINK'].includes(type));
    if (type === 'VIDEO') digits(value);
    if (type === 'PROFILE') secId(value);
    if (type === 'HANDLE') identifier(value);
    if (type === 'SHORT_LINK') check(/^https:\/\/v\.douyin\.com\/[a-zA-Z0-9_-]+\/?$/.test(value));
    return { ...common, endpoint, assignmentId: null, params: { platform: 'douyin', type, value } };
  }
  check(endpoint === discovery);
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
function positive(value: unknown) {
  check(typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 2147483647);
  return value;
}
export function isCatalogText(value: unknown): value is string {
  // Only catalog text treats Unicode White_Space and U+FEFF alike. Preserve the original.
  return (
    typeof value === 'string' &&
    /[^\p{White_Space}\uFEFF]/u.test(value) &&
    !/[\u0000\uD800-\uDFFF]/u.test(value)
  );
}
function literal(value: unknown) {
  check(isCatalogText(value));
  return value;
}
export function work(item: unknown) {
  fields(item, ['workId', 'title', 'episode', 'publishedAt', 'durationMs', 'mixId']);
  const stamp = text(item.publishedAt);
  check(
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(stamp) &&
      Number.isFinite(Date.parse(stamp)) &&
      new Date(stamp).toISOString() === stamp,
  );
  return {
    workId: digits(item.workId),
    title: literal(item.title),
    episode: item.episode === null ? null : positive(item.episode),
    publishedAt: stamp,
    durationMs: positive(item.durationMs),
    mixId: item.mixId === null ? null : digits(item.mixId),
  };
}
export const classificationFields = [
  'contentForm',
  'classificationStatus',
  'classificationReason',
  'classificationRevision',
];
const contentForms = new Set([
  'SERIES_EPISODE',
  'STANDALONE',
  'COLLECTION_ITEM',
  'PLATFORM_SERIES',
  'CLIP',
  'EXPLAINER',
  'UNKNOWN',
  'REVIEW_REQUIRED',
]);

// These are observations from a catalog page, never a production or screening decision.
// Omitted fields must remain absent so old pages retain their exact digest.
function classification(item: Body) {
  const result: Record<string, string | number | null> = {};
  for (const key of classificationFields) {
    if (!(key in item)) continue;
    const value = item[key];
    if (value === null) result[key] = null;
    else if (key === 'contentForm') {
      check(typeof value === 'string' && contentForms.has(value));
      result[key] = value;
    } else if (key === 'classificationReason') result[key] = literal(value);
    else if (key === 'classificationRevision' && typeof value === 'number') {
      check(Number.isSafeInteger(value) && value >= 0);
      result[key] = value;
    } else result[key] = identifier(value);
  }
  return result;
}

function optionalWork(input: unknown) {
  const item = input as Body;
  const extras: Record<string, Prisma.InputJsonValue | null> = classification(item);
  if ('classificationHistory' in item) {
    const history = item.classificationHistory;
    if (history === null) extras.classificationHistory = null;
    else {
      check(Array.isArray(history));
      extras.classificationHistory = history.map((entry) => {
        fields(entry, classificationFields);
        check(Object.keys(entry).length > 0);
        return classification(entry);
      });
    }
  }
  for (const key of [
    'mixName',
    'workType',
    'topics',
    'suggestWords',
    'homePosition',
    'mixPosition',
    'pinned',
  ]) {
    if (!(key in item)) continue;
    const value = item[key];
    if (value === null) {
      extras[key] = null;
      continue;
    }
    if (key === 'pinned') {
      check(typeof value === 'boolean');
      extras[key] = value;
    } else if (key === 'topics' || key === 'suggestWords') {
      check(Array.isArray(value) && value.length <= 100);
      extras[key] = value.map(text);
    } else if (key === 'homePosition' || key === 'mixPosition') {
      check(
        typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 2147483647,
      );
      extras[key] = value;
    } else extras[key] = text(value);
  }
  const stamp = item.publishedAt ?? null;
  if (stamp !== null)
    check(
      typeof stamp === 'string' &&
        /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(stamp) &&
        Number.isFinite(Date.parse(stamp)) &&
        new Date(stamp).toISOString() === stamp,
    );
  return {
    workId: digits(item.workId),
    title: item.title == null ? null : literal(item.title),
    episode: item.episode == null ? null : positive(item.episode),
    publishedAt: stamp as string | null,
    durationMs: item.durationMs == null ? null : positive(item.durationMs),
    mixId: item.mixId == null ? null : digits(item.mixId),
    ...extras,
  };
}
export function pageData(body: Body, endpoint: string, paired = false) {
  const raw = body.items as unknown[];
  if (endpoint === catalog) {
    if (raw.length > 20) fail(413, 'PAGE_TOO_LARGE');
    check(paired || raw.length > 0);
  }
  if (endpoint === profile)
    check(raw.length === 1 && body.hasMore === false && body.nextPosition === null);
  const items = raw.map((item) => {
    if (endpoint === resolveCreator) {
      check(paired && raw.length <= 50 && !body.hasMore && body.nextPosition === null);
      fields(item, [
        'platform',
        'creatorUid',
        'secUserId',
        'handle',
        'displayName',
        'avatar',
        'followers',
        'workId',
      ]);
      return {
        ...creator({ platform: item.platform, creatorUid: item.creatorUid }),
        secUserId: secId(item.secUserId),
        handle: item.handle == null ? null : identifier(item.handle),
        displayName: text(item.displayName),
        avatar: item.avatar == null ? null : identifier(item.avatar),
        followers: item.followers == null ? null : digits(item.followers),
        workId: item.workId == null ? null : digits(item.workId),
      };
    }
    if (endpoint === catalog) return paired ? optionalWork(item) : work(item);
    if (endpoint === profile) {
      fields(item, [
        'platform',
        'creatorUid',
        'secUserId',
        'displayName',
        'source',
        ...(paired ? ['handle', 'followers', 'avatar'] : []),
      ]);
      check(item.source === 'IMPORT');
      const displayName = literal(item.displayName);
      return {
        ...creator({ platform: item.platform, creatorUid: item.creatorUid }),
        secUserId: secId(item.secUserId),
        displayName,
        source: item.source,
        ...(item.handle !== undefined ? { handle: identifier(item.handle) } : {}),
        ...(item.followers !== undefined ? { followers: digits(item.followers) } : {}),
        ...(item.avatar !== undefined ? { avatar: identifier(item.avatar) } : {}),
      };
    }
    if (endpoint === discovery) {
      fields(item, [
        'platform',
        'creatorUid',
        'source',
        ...(paired ? ['workId', 'secUserId'] : []),
      ]);
      return {
        ...creator({ platform: item.platform, creatorUid: item.creatorUid }),
        source: source(item.source),
        ...(item.workId !== undefined ? { workId: digits(item.workId) } : {}),
        ...(item.secUserId !== undefined ? { secUserId: secId(item.secUserId) } : {}),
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
