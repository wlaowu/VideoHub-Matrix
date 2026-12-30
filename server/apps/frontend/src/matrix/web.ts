import { destinations, type Destination } from './navigation';
// Both the sidebar and Next proxy use the same allowlist. Adding an upstream
// page to the source tree must not make it a Matrix route.
export const matrixHome = '/launches';

export function isMatrixPage(path: string): path is Destination {
  return Object.prototype.hasOwnProperty.call(destinations, path);
}

export function collectionPreview(configured: string | undefined, host: string) {
  const local = 'http://127.0.0.1:5397';
  return (host === '127.0.0.1' || host === 'localhost') && configured === local ? local : null;
}

export function isMatrixAdmin(user: { orgId?: string; role?: string } | null) {
  return !!user?.orgId && (user.role === 'ADMIN' || user.role === 'SUPERADMIN');
}

export function isMatrixMember(
  user: {
    orgId?: string;
    role?: string;
    matrixOperator?: boolean;
    mustChangePassword?: boolean;
  } | null,
) {
  return (
    !!user?.orgId &&
    !user.mustChangePassword &&
    (isMatrixAdmin(user) || (user.role === 'USER' && user.matrixOperator === true))
  );
}

const writes = new Set([
  '/auth/login',
  '/user/logout',
  '/user/change-password',
  '/matrix/members',
  '/matrix/channels/transfer',
  '/matrix/members/disable',
  ...['approve', 'reject', 'enable', 'disable', 'unbind', 'transfer'].map(
    (action) => '/matrix/workstations/' + action,
  ),
]);
const reads = new Set([
  '/matrix/members',
  '/matrix/workstations',
  '/user/self',
  '/integrations/list',
  '/posts',
  '/posts/list',
  '/posts/tags',
  '/notifications',
  '/notifications/list',
]);

// The browser sets Origin and preflights the custom header for cross-origin APIs.
export async function matrixRequest(url: string, options: RequestInit) {
  // A separate local API port also requires credentials for HttpOnly cookies.
  options.credentials = 'include';
  if (options.method === 'POST' && writes.has(url)) {
    // customFetch rebuilds headers from the original options after this hook.
    options.headers = {
      ...options.headers,
      'Content-Type': 'application/json',
      'X-Matrix-CSRF': '1',
    };
    return options;
  }
  if ((!options.method || options.method === 'GET') && reads.has(url.split('?')[0])) {
    return options;
  }
  throw new Error('Unavailable Matrix API operation');
}
