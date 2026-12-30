import { check, fields, identifier, type Body } from './input';

const max = 2147483647;
export function rate(value: unknown) {
  check(typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= max);
  return value;
}

function number(value: unknown, fallback: number) {
  if (value === undefined) return fallback;
  check(typeof value === 'string' && /^[1-9][0-9]{0,9}$/.test(value));
  return rate(Number(value));
}
export function paging(input: Body, keys: string[]) {
  fields(input, ['page', 'pageSize', ...keys]);
  const page = number(input.page, 1);
  const pageSize = number(input.pageSize, 20);
  const skip = (page - 1) * pageSize;
  check(pageSize <= 100 && skip <= max);
  return { page, pageSize, skip };
}

export function filters(input: Body, history = false) {
  const page = paging(input, history ? ['query', 'stationId', 'state'] : ['query', 'stationId']);
  const query = input.query ?? '';
  check(typeof query === 'string' && query.length <= 256 && !/[\x00-\x1f\x7f]/.test(query));
  const stationId =
    input.stationId === undefined || input.stationId === '' ? '' : identifier(input.stationId);
  const state = input.state ?? '';
  check(
    typeof state === 'string' &&
      ['', 'PENDING', 'CONFIRMED', 'REVIEW', 'FAILED', 'fault'].includes(state),
  );
  check(!history || stationId !== 'none');
  return { ...page, query, stationId, state };
}
