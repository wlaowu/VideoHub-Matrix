import { randomUUID } from 'node:crypto';
import { request as localRequest } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { NextResponse, type NextRequest } from 'next/server';

const test = process.env.MATRIX_CONSOLE_TEST === '1';
const host = '127.0.0.1:' + (test ? '5396' : '5397');
const socketPath = join(
  homedir(),
  '.cache',
  'videohub-matrix',
  'admin-' + (test ? '5399' : '5398') + '.sock',
);
const session = randomUUID();
const cookie = 'matrix-recovery-console';
const deny = (status: number) => NextResponse.json({ unavailable: true }, { status });
const allowed = new Set([
  'balance',
  'restore',
  'disable',
  'enable',
  'transfer',
  'policy',
  'charge',
]);

// Only the dedicated local management socket accepts admin actions.
// No browser credentials, provider addresses or arbitrary routes are forwarded.
function exchange(action: string, body: string) {
  return new Promise<{ status: number; raw: string }>((resolve, reject) => {
    const request = localRequest(
      {
        socketPath,
        agent: false,
        method: action === 'state' ? 'GET' : 'POST',
        path: '/' + action,
        signal: AbortSignal.timeout(9500),
      },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.once('end', () => resolve({ status: res.statusCode ?? 503, raw }));
        res.once('error', reject);
      },
    );
    request.once('error', reject);
    request.end(body);
  });
}

async function bridge(request: NextRequest) {
  const write = request.method === 'POST';
  if (
    process.env.NODE_ENV !== 'development' ||
    request.headers.get('host') !== host ||
    request.headers.get('sec-fetch-site') !== 'same-origin' ||
    request.headers.get('x-matrix-csrf') !== '1' ||
    (write &&
      (request.headers.get('origin') !== 'http://' + host ||
        request.cookies.get(cookie)?.value !== session))
  )
    return deny(403);
  const action = write ? request.nextUrl.searchParams.get('action') : 'state';
  if (!action || (write && !allowed.has(action))) return deny(400);
  try {
    if (Number(request.headers.get('content-length')) > 4096) return deny(413);
    const body = write ? await request.text() : '';
    if (body.length > 4096) return deny(413);
    const { status, raw } = await exchange(action, body);
    if (status !== 200) return deny([400, 403, 409, 413].includes(status) ? status : 503);
    const value = JSON.parse(raw);
    if (value.lab !== 'matrix-recovery-v1') return deny(503);
    const {
      beat,
      active,
      holds,
      events,
      jobs,
      packets,
      offline,
      station,
      stations,
      creators,
      settings,
      finance,
      orders,
      message,
    } = value;
    const response = NextResponse.json(
      {
        beat,
        active,
        holds,
        events,
        jobs,
        packets,
        offline,
        station,
        stations,
        creators,
        settings,
        finance,
        orders,
        message,
      },
      { headers: { 'cache-control': 'no-store' } },
    );
    if (!write && request.cookies.get(cookie)?.value !== session)
      response.cookies.set(cookie, session, {
        httpOnly: true,
        sameSite: 'strict',
        path: '/api/workstation',
      });
    return response;
  } catch {
    return deny(503);
  }
}
export const GET = bridge;
export const POST = bridge;
