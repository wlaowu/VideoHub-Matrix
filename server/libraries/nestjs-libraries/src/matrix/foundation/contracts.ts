import { HttpException } from '@nestjs/common';

export const FOUNDATION_VERSION = 1 as const;
export type ErrorCategory =
  | 'INPUT'
  | 'AUTH'
  | 'POLICY'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'UPSTREAM'
  | 'UNAVAILABLE'
  | 'INTERNAL';

export type FoundationErrorPayload = {
  version: 1;
  category: ErrorCategory;
  code: string;
  retryAfterSeconds?: number;
  details?: Record<string, unknown>;
};

export class MatrixFoundationError extends HttpException {
  readonly category: ErrorCategory;
  readonly code: string;
  readonly retryAfterSeconds?: number;

  constructor(status: number, category: ErrorCategory, code: string, retryAfterSeconds?: number) {
    const retry =
      retryAfterSeconds === undefined ? undefined : Math.max(1, Math.ceil(retryAfterSeconds));
    super(
      {
        version: FOUNDATION_VERSION,
        category,
        code,
        ...(retry === undefined ? {} : { retryAfterSeconds: retry }),
      } satisfies FoundationErrorPayload,
      status,
    );
    this.category = category;
    this.code = code;
    this.retryAfterSeconds = retry;
  }
}

export function retryAfterSeconds(until: Date | null | undefined, now = new Date()) {
  if (!until) return 1;
  return Math.max(1, Math.ceil((until.getTime() - now.getTime()) / 1000));
}

export function retryAfterHeader(until: Date | null | undefined, now = new Date()) {
  return String(retryAfterSeconds(until, now));
}

export function errorPayload(value: unknown): FoundationErrorPayload {
  if (value instanceof MatrixFoundationError) return value.getResponse() as FoundationErrorPayload;
  if (value instanceof HttpException) {
    const response = value.getResponse();
    if (response && typeof response === 'object' && !Array.isArray(response)) {
      const data = response as Record<string, unknown>;
      if (typeof data.code === 'string') {
        return {
          version: FOUNDATION_VERSION,
          category: (typeof data.category === 'string'
            ? data.category
            : 'INTERNAL') as ErrorCategory,
          code: data.code,
          ...(typeof data.retryAfterSeconds === 'number'
            ? { retryAfterSeconds: Math.max(1, Math.ceil(data.retryAfterSeconds)) }
            : {}),
        };
      }
    }
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const data = value as Record<string, unknown>;
    if (typeof data.code === 'string' && typeof data.category === 'string') {
      return {
        version: FOUNDATION_VERSION,
        category: data.category as ErrorCategory,
        code: data.code,
        ...(typeof data.retryAfterSeconds === 'number'
          ? { retryAfterSeconds: Math.max(1, Math.ceil(data.retryAfterSeconds)) }
          : {}),
      };
    }
  }
  return { version: FOUNDATION_VERSION, category: 'INTERNAL', code: 'INTERNAL_ERROR' };
}

export function assertFoundationVersion(version: unknown): asserts version is 1 {
  if (version !== FOUNDATION_VERSION)
    throw new MatrixFoundationError(409, 'CONFLICT', 'VERSION_UNSUPPORTED');
}
