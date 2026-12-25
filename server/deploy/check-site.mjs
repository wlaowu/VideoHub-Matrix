// Independent synthetic check. Hand its exit status to an external alerting system.
import { readFile } from 'node:fs/promises';
import { connect } from 'node:tls';
import { once } from 'node:events';
const origin = process.env.YOUTUBE_ORIGIN;
const url = new URL(origin);
if (url.origin !== origin || url.protocol !== 'https:') throw new Error('INVALID_ORIGIN');
async function probe(path) {
  const res = await fetch(origin + path, {
    signal: AbortSignal.timeout(10000),
    redirect: 'error',
    cache: 'no-store',
  });
  if (res.status !== 200 || !(await res.json()).ready) throw new Error('NOT_READY');
}
async function updates() {
  const response = await fetch(origin + '/api/desktop/v1/updates/latest', {
    signal: AbortSignal.timeout(15000),
    redirect: 'error',
    cache: 'no-store',
  });
  if (response.status === 204) return;
  if (response.status !== 200) throw new Error('MANIFEST_UNAVAILABLE');
  const { version, platforms } = await response.json();
  const artifact = platforms?.['windows-x86_64'];
  if (
    !/^\d+\.\d+\.\d+$/.test(version) ||
    !/^[a-f0-9]{64}$/.test(artifact?.sha256) ||
    artifact.url !== origin + '/downloads/desktop/' + version + '/' + artifact.sha256 + '.exe' ||
    !Number.isSafeInteger(artifact.size) ||
    artifact.size < 2
  )
    throw new Error('MANIFEST_INVALID');
  const head = await fetch(artifact.url, {
    method: 'HEAD',
    signal: AbortSignal.timeout(10000),
    redirect: 'error',
    cache: 'no-store',
  });
  if (head.status !== 200 || Number(head.headers.get('content-length')) !== artifact.size)
    throw new Error('INSTALLER_UNAVAILABLE');
}
async function certificate() {
  const host = url.hostname;
  const socket = connect({
    host,
    port: Number(url.port || 443),
    servername: host,
    rejectUnauthorized: true,
  });
  try {
    await once(socket, 'secureConnect', { signal: AbortSignal.timeout(10000) });
    const expiry = Date.parse(socket.getPeerCertificate().valid_to);
    if (!(expiry > Date.now() + 14 * 86400000)) throw new Error('CERTIFICATE_EXPIRING');
  } finally {
    socket.destroy();
  }
}
async function backup() {
  const marker = process.env.YOUTUBE_BACKUP_STATUS_FILE;
  if (!marker) return;
  const age = Date.now() - Date.parse((await readFile(marker, 'utf8')).trim());
  if (!(age >= -60000 && age < 36 * 3600000)) throw new Error('BACKUP_STALE');
}
await Promise.all(
  Object.entries({
    health: () => probe('/health'),
    ready: () => probe('/ready'),
    updates,
    certificate,
    backup,
  }).map(async ([check, run]) => {
    try {
      await run();
    } catch {
      console.error('VIDEOHUB_CHECK_FAILED', check);
      process.exitCode = 1;
    }
  }),
);
