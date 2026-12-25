import { AdminError } from './api';

/** An authoritative access rejection invalidates previously displayed server data. */
export function isReadAccessDenied(error: unknown) {
  return error instanceof AdminError && (error.status === 401 || error.status === 403);
}
