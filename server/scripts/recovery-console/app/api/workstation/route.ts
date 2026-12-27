import { randomUUID } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';

const test = process.env.MATRIX_CONSOLE_TEST === '1';
const host = '127.0.0.1:' + (test ? '5396' : '5397');
const lab = 'http://127.0.0.1:' + (test ? '5399' : '5398');
const session = randomUUID();
const cookie = 'matrix-recovery-console';
const deny = (status: number) => NextResponse.json({ unavailable: true }, { status });

async function bridge(request: NextRequest) {
  // This local session only grants the two fixture operations below.
  // Never forward browser credentials, query strings or arbitrary provider URLs.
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
  if (write && action !== 'balance' && action !== 'restore') return deny(400);
  try {
    const result = await fetch(lab + '/__recovery/' + action, {
      method: write ? 'POST' : 'GET',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(3500),
      headers: { origin: lab, 'x-matrix-lab': '1' },
    });
    if (!result.ok) return deny(result.status === 409 ? 409 : 503);
    const value = await result.json();
    if (value.lab !== 'matrix-recovery-v1') return deny(503);
    const { beat, active, holds, events, jobs, packets, offline } = value;
    const response = NextResponse.json(
      { beat, active, holds, events, jobs, packets, offline },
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
