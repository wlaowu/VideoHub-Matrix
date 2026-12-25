import { z } from 'zod';

export class HttpFailure extends Error {
  readonly status: number;
  readonly retryAfterSeconds?: number;
  readonly publicMessage?: string;
  constructor(
    status: number,
    code: string,
    retryAfterSeconds?: number,
    publicMessage?: string,
    cause?: unknown,
  ) {
    super(code, cause === undefined ? undefined : { cause });
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
    this.publicMessage = publicMessage;
  }
}

export function assertResponse<T>(schema: { parse: (value: unknown) => T }, value: unknown): T {
  try {
    return schema.parse(value);
  } catch (error) {
    if (error instanceof z.ZodError)
      throw new HttpFailure(500, 'RESPONSE_VALIDATION_FAILED', undefined, undefined, error);
    throw error;
  }
}
