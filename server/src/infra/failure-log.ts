import { getSystemErrorMap } from 'node:util';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { HttpFailure } from '../http/failure.ts';
import { WorkError } from '../modules/resources/policy.ts';
import { ProviderError, type FaultCategory } from '../modules/resources/provider.ts';
import { PowerFailure } from './powertokens.ts';

const systemCodes = new Set([...getSystemErrorMap().values()].map(([code]) => code));
const names = new Set([
  'Error',
  'TypeError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'AbortError',
  'TimeoutError',
  'HttpFailure',
  'PowerFailure',
  'WorkError',
  'ProviderError',
  'DrizzleQueryError',
  'DatabaseError',
  'ZodError',
]);
const internalCode = /^[A-Z0-9_]{1,64}$/;
const upstreamCode = /^[a-z_]{1,80}$/;
const providerCategories = new Set<FaultCategory>([
  'credential',
  'source',
  'quota',
  'transient',
  'input',
  'rejected',
]);
const sourceUrl = new URL('../', import.meta.url).href;
const sourceDirectory = fileURLToPath(sourceUrl);
const bundlePath = fileURLToPath(import.meta.url);

function stackLocations(error: Error) {
  const stack = error.stack;
  const header = Error.prototype.toString.call(error);
  if (typeof stack !== 'string' || !stack.startsWith(header + '\n')) return [];
  return stack
    .slice(header.length + 1)
    .split('\n')
    .flatMap((line) => {
      const location = /^    at (?:[^()]* \()?(.+?):(\d+):(\d+)\)?$/.exec(line);
      if (!location) return [];
      const [, file, row, column] = location;
      const relative =
        file === bundlePath || file === import.meta.url
          ? bundlePath.split(/[/\\]/).at(-1)!
          : file.startsWith(sourceUrl)
            ? file.slice(sourceUrl.length)
            : file.startsWith(sourceDirectory)
              ? file.slice(sourceDirectory.length).replaceAll('\\', '/')
              : file.startsWith('node:')
                ? file
                : '';
      return /^(?:node:)?[\w/-]+(?:\.[\w-]+)*$/.test(relative)
        ? [relative + ':' + row + ':' + column]
        : [];
    });
}

type FailureDetails = { errorCode: string; status?: number; category?: FaultCategory };

function typedDetails(error: Error, event: string): FailureDetails | undefined {
  if (error instanceof PowerFailure) {
    return {
      errorCode:
        typeof error.code === 'string' && upstreamCode.test(error.code) ? error.code : event,
      ...(Number.isInteger(error.status) && error.status >= 100 && error.status <= 599
        ? { status: error.status }
        : {}),
    };
  }
  if (error instanceof ProviderError) {
    return {
      errorCode: internalCode.test(error.message) ? error.message : event,
      ...(providerCategories.has(error.category) ? { category: error.category } : {}),
    };
  }
  if (
    (error instanceof HttpFailure || error instanceof WorkError) &&
    internalCode.test(error.message)
  )
    return { errorCode: error.message };
}

export function logFailure(
  event: string,
  failure: unknown,
  request?: { method?: string; path: string; requestId: string },
) {
  let error = failure;
  let details: FailureDetails | undefined;
  let errorCode = event;
  const stack: string[] = [];
  // Driver errors can wrap messages containing SQL parameters. Extract only validated
  // diagnostics and frame locations from each error.
  for (let depth = 0; depth < 3 && error instanceof Error; depth++) {
    stack.push(...stackLocations(error));
    const code = (error as NodeJS.ErrnoException).code;
    details ??= typedDetails(error, event);
    if (
      code &&
      (systemCodes.has(code) || (error instanceof pg.DatabaseError && /^[A-Z0-9]{5}$/.test(code)))
    )
      errorCode = code;
    error = error.cause;
  }
  const name = failure instanceof Error ? failure.constructor.name : 'NonError';
  console.error(
    JSON.stringify({
      level: 'error',
      event,
      method: request?.method,
      path: request?.path,
      requestId: request?.requestId,
      errorName: names.has(name) || name === 'NonError' ? name : 'Error',
      ...(details ?? { errorCode }),
      stack,
    }),
  );
}
