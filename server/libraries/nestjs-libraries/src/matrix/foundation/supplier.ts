import { assertFoundationVersion, MatrixFoundationError } from './contracts';

export type SupplierProvider = 'mock' | 'tikhub';
export type SupplierScope = 'discovery' | 'assigned';
export type SupplierEndpoint =
  | 'mock.discovery.page'
  | 'mock.creator.profile'
  | 'mock.creator.resolve'
  | 'mock.catalog.page'
  | 'mock.creator.page';
export type CursorKind = 'app' | 'v5';
export type SupplierStrategy = {
  version: 1;
  provider: SupplierProvider;
  endpoint: SupplierEndpoint;
  scope: SupplierScope;
  cursorKind: CursorKind;
  maxItems: number;
  maxPages: number;
  retryableErrors: readonly string[];
};

const endpoints = new Set<SupplierEndpoint>([
  'mock.discovery.page',
  'mock.creator.profile',
  'mock.creator.resolve',
  'mock.catalog.page',
  'mock.creator.page',
]);
const retryableErrors = ['429', '500', 'DISCONNECTED', 'READ_TIMEOUT'] as const;

export function strategy(input: Record<string, unknown>): SupplierStrategy {
  assertFoundationVersion(input.version);
  if (input.provider !== 'mock' && input.provider !== 'tikhub')
    throw new MatrixFoundationError(403, 'POLICY', 'PROVIDER_DISABLED');
  if (!endpoints.has(input.endpoint as SupplierEndpoint))
    throw new MatrixFoundationError(400, 'INPUT', 'INVALID_ENDPOINT');
  if (input.scope !== 'discovery' && input.scope !== 'assigned')
    throw new MatrixFoundationError(400, 'INPUT', 'INVALID_SCOPE');
  const endpoint = input.endpoint as SupplierEndpoint;
  const scope = input.scope as SupplierScope;
  const assigned = endpoint === 'mock.catalog.page' || endpoint === 'mock.creator.page';
  const discovery =
    endpoint === 'mock.discovery.page' ||
    endpoint === 'mock.creator.profile' ||
    endpoint === 'mock.creator.resolve';
  if ((scope === 'assigned' && !assigned) || (scope === 'discovery' && !discovery))
    throw new MatrixFoundationError(409, 'POLICY', 'SCOPE_ENDPOINT_MISMATCH');
  return {
    version: 1,
    provider: input.provider as SupplierProvider,
    endpoint,
    scope,
    cursorKind: endpoint === 'mock.discovery.page' ? 'v5' : 'app',
    maxItems: endpoint === 'mock.catalog.page' ? 20 : 100,
    maxPages: endpoint === 'mock.catalog.page' ? 200 : 1000,
    retryableErrors,
  };
}

function text(value: unknown, label: string) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096)
    throw new MatrixFoundationError(400, 'INPUT', 'INVALID_' + label.toUpperCase());
  return value;
}

function cursor(value: unknown, kind: CursorKind) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new MatrixFoundationError(409, 'CONFLICT', 'NEXT_POSITION_REQUIRED');
  const data = value as Record<string, unknown>;
  if (kind === 'app') {
    if (Object.keys(data).length !== 1 || !/^\d{1,256}$/.test(String(data.cursor ?? '')))
      throw new MatrixFoundationError(409, 'CONFLICT', 'INVALID_APP_CURSOR');
    return { cursor: String(data.cursor) };
  }
  const keys = ['offset', 'search_id', 'backtrace', 'page'];
  if (
    Object.keys(data).some((key) => !keys.includes(key)) ||
    keys.some((key) => typeof data[key] !== 'string')
  )
    throw new MatrixFoundationError(409, 'CONFLICT', 'INVALID_V5_CURSOR');
  if (!/^\d{1,256}$/.test(data.offset as string) || !/^\d{1,3}$/.test(data.page as string))
    throw new MatrixFoundationError(409, 'CONFLICT', 'INVALID_V5_CURSOR');
  return {
    offset: data.offset as string,
    search_id: data.search_id as string,
    backtrace: data.backtrace as string,
    page: data.page as string,
  };
}

export function validatePage(
  input: Record<string, unknown>,
  request: Pick<SupplierStrategy, 'version' | 'cursorKind' | 'maxItems'>,
) {
  assertFoundationVersion(input.version);
  if (!Array.isArray(input.items) || input.items.length > request.maxItems)
    throw new MatrixFoundationError(413, 'INPUT', 'PAGE_TOO_LARGE');
  if (typeof input.hasMore !== 'boolean')
    throw new MatrixFoundationError(400, 'INPUT', 'INVALID_PAGE');
  if (input.hasMore)
    return {
      version: 1 as const,
      items: input.items,
      hasMore: true,
      nextPosition: cursor(input.nextPosition, request.cursorKind),
    };
  if (input.nextPosition !== null)
    throw new MatrixFoundationError(409, 'CONFLICT', 'TERMINAL_POSITION_REQUIRED');
  return { version: 1 as const, items: input.items, hasMore: false, nextPosition: null };
}

export function retryBoundary(
  errorCode: string,
  state: 'UNSENT' | 'IN_FLIGHT' | 'UNKNOWN' | 'ACKED',
) {
  if (state === 'ACKED') return 'EVIDENCE_ONLY' as const;
  if (errorCode === '429') return state === 'UNSENT' ? ('WAIT' as const) : ('REVIEW' as const);
  if ((retryableErrors as readonly string[]).includes(errorCode) && state === 'UNSENT')
    return 'RETRY' as const;
  return 'REVIEW' as const;
}
