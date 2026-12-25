import { X509Certificate, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, opendir, readFile, rename, unlink } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { connect } from 'node:tls';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const hostName = /^(?=.{1,253}$)(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z][a-z\d-]{1,62}$/;
const hour = 60 * 60 * 1000;
const period = 6 * hour;
const maxRequests = 32;
const maxInspections = 128;
const readFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const cooldown = 5 * 60 * 1000;
const timestamp = (time) => new Date(time).toISOString();
const missing = (error) => error?.code === 'ENOENT';
const inaccessible = (error) => ['EACCES', 'EPERM', 'ENXIO'].includes(error?.code);

export function validateConfig(config) {
  const { domain, lineage, statusDirectory, queueDirectory, stateDirectory, appUid, autoRenew } =
    config;
  const { renewalMode = 'native' } = config;
  const paths = [statusDirectory, queueDirectory, stateDirectory];
  if (
    !hostName.test(domain) ||
    typeof lineage !== 'string' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,252}$/.test(lineage) ||
    paths.some((path) => typeof path !== 'string' || !isAbsolute(path)) ||
    new Set(paths).size !== paths.length ||
    !Number.isSafeInteger(appUid) ||
    appUid <= 0 ||
    typeof autoRenew !== 'boolean' ||
    !['native', 'gateway'].includes(renewalMode)
  )
    throw new Error('CERTIFICATE_CONFIG_INVALID');
  return {
    domain,
    lineage,
    statusDirectory,
    queueDirectory,
    stateDirectory,
    appUid,
    autoRenew,
    renewalMode,
  };
}

async function atomic(directory, name, data, mode) {
  const temporary = join(directory, '.' + randomUUID());
  try {
    const file = await open(temporary, 'wx', mode);
    try {
      await file.chmod(mode);
      await file.writeFile(JSON.stringify(data) + '\n');
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporary, join(directory, name));
    const parent = await open(directory, constants.O_RDONLY | constants.O_DIRECTORY);
    try {
      await parent.sync();
    } finally {
      await parent.close();
    }
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

async function jsonOr(path, fallback) {
  try {
    const handle = await open(path, readFlags);
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size > 65536) throw new Error('CERTIFICATE_FILE_INVALID');
      return JSON.parse(await handle.readFile('utf8'));
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (!missing(error)) throw error;
    return fallback;
  }
}

async function removeEntry(path) {
  try {
    await unlink(path);
  } catch (error) {
    // The application may have removed the entry or replaced it with a directory.
    if (!missing(error) && error?.code !== 'EISDIR') throw error;
  }
}

async function cleanTemporary(path, appUid, now) {
  const info = await lstat(path).catch((error) => {
    if (!missing(error)) throw error;
  });
  if (info?.isFile() && info.uid === appUid && now - info.mtimeMs >= hour) await removeEntry(path);
}

async function queueBatch(directory, cursor) {
  // Keep a bounded window in lexical order, wrapping after the last inspected entry.
  // Persistent entries (e.g. fresh temporary files) cannot pin the next cycle.
  const names = [];
  const compare = (a, b) => {
    const aWrapped = a <= cursor;
    const bWrapped = b <= cursor;
    if (aWrapped !== bWrapped) return aWrapped ? 1 : -1;
    return a < b ? -1 : a > b ? 1 : 0;
  };
  for await (const entry of await opendir(directory)) {
    const name = entry.name;
    if (name.startsWith('.')) {
      if (!entry.isFile() || !uuid.test(name.slice(1))) continue;
    } else if (
      (!entry.isFile() && !entry.isSymbolicLink()) ||
      !name.endsWith('.json') ||
      !uuid.test(name.slice(0, -5))
    )
      continue;
    names.push(name);
    if (names.length === 2 * maxInspections) {
      names.sort(compare);
      names.length = maxInspections;
    }
  }
  return names.sort(compare).slice(0, maxInspections);
}

function withinDispatchWindow(requestedAt, now) {
  const age = now - Date.parse(requestedAt);
  return age >= -10_000 && age < hour;
}

async function requestAt(directory, file, config, now) {
  const full = join(directory, file);
  const handle = await open(full, readFlags);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.uid !== config.appUid || info.mode & 0o077 || info.size > 4096)
      throw new Error('CERTIFICATE_REQUEST_FILE_INVALID');
    const buffer = Buffer.alloc(4097);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead !== info.size) throw new Error('CERTIFICATE_REQUEST_FILE_INVALID');
    const input = JSON.parse(buffer.subarray(0, bytesRead).toString('utf8'));
    const keys = ['requestId', 'requestedAt', 'operation', 'reason'];
    if (input.operation === 'settings') keys.push('warningDays', 'criticalDays');
    if (
      typeof input.requestId !== 'string' ||
      !uuid.test(input.requestId) ||
      file !== input.requestId + '.json' ||
      !withinDispatchWindow(input.requestedAt, now) ||
      input.requestedAt !== timestamp(Date.parse(input.requestedAt)) ||
      typeof input.reason !== 'string' ||
      input.reason.trim().length < 2 ||
      input.reason.length > 240 ||
      !['renew', 'test', 'settings'].includes(input.operation) ||
      Object.keys(input).length !== keys.length ||
      !keys.every((key) => Object.hasOwn(input, key))
    )
      throw new Error('CERTIFICATE_REQUEST_INVALID');
    if (
      input.operation === 'settings' &&
      (!Number.isInteger(input.warningDays) ||
        input.warningDays < 7 ||
        input.warningDays > 60 ||
        !Number.isInteger(input.criticalDays) ||
        input.criticalDays < 1 ||
        input.criticalDays > 14 ||
        input.warningDays <= input.criticalDays)
    )
      throw new Error('CERTIFICATE_THRESHOLDS_INVALID');
    return input;
  } finally {
    await handle.close();
  }
}

const exec = promisify(execFile);
function run(file, args, timeout) {
  return exec(file, args, {
    timeout,
    killSignal: 'SIGKILL',
    maxBuffer: 256 * 1024,
    env: {
      PATH: '/usr/sbin:/usr/bin:/sbin:/bin',
      LANG: 'C',
    },
  });
}
async function certificate(config) {
  const leaf = new X509Certificate(
    await readFile('/etc/letsencrypt/live/' + config.lineage + '/fullchain.pem'),
  );
  return {
    issuer: leaf.issuer.replaceAll('\n', ', ').slice(0, 480),
    serial: leaf.serialNumber,
    fingerprint: leaf.fingerprint256.replaceAll(':', '').toLowerCase(),
    validFrom: leaf.validFromDate.toISOString(),
    validUntil: leaf.validToDate.toISOString(),
    hostnameMatches: leaf.checkHost(config.domain, { subject: 'never' }) !== undefined,
  };
}
function probe(config) {
  return new Promise((resolve, reject) => {
    const socket = connect(
      {
        host: '127.0.0.1',
        port: 443,
        servername: config.domain,
        rejectUnauthorized: true,
      },
      () => {
        const leaf = socket.getPeerX509Certificate();
        socket.destroy();
        if (leaf) resolve(leaf.fingerprint256.replaceAll(':', '').toLowerCase());
        else reject(new Error('CERTIFICATE_TLS_UNAVAILABLE'));
      },
    );
    socket.setTimeout(4000, () => socket.destroy(new Error('CERTIFICATE_TLS_UNAVAILABLE')));
    socket.once('error', reject);
  });
}

function classified(code) {
  return [
    'CERTIFICATE_READ_FAILED',
    'CERTIFICATE_NOT_DEPLOYED',
    'CERTIFICATE_TLS_UNAVAILABLE',
  ].includes(code)
    ? code
    : 'CERTIFICATE_OPERATION_FAILED';
}

export async function cycle(config, adapters = {}) {
  const clock = adapters.clock ?? Date.now;
  const command = adapters.run ?? run;
  const readCertificate = adapters.certificate ?? (() => certificate(config));
  const served = adapters.probe ?? (() => probe(config));
  const statePath = join(config.stateDirectory, 'state.json');
  const state = await jsonOr(statePath, {
    thresholds: { warningDays: 30, criticalDays: 7 },
    next: 0,
    lastOperationAt: null,
    lastRenewalError: null,
    automatic: [],
  });
  const jobs = join(config.statusDirectory, 'jobs');
  const saveState = () => atomic(config.stateDirectory, 'state.json', state, 0o600);
  const saveReceipt = (job) => atomic(jobs, job.id + '.json', job, 0o644);

  async function publish() {
    let managed = null;
    let servedFingerprint = null;
    let error = state.lastRenewalError;
    try {
      managed = await readCertificate();
      try {
        servedFingerprint = await served();
        if (!managed.hostnameMatches || servedFingerprint !== managed.fingerprint)
          error = 'CERTIFICATE_NOT_DEPLOYED';
      } catch {
        error = 'CERTIFICATE_TLS_UNAVAILABLE';
      }
    } catch {
      error = 'CERTIFICATE_READ_FAILED';
    }
    await atomic(
      config.statusDirectory,
      'status.json',
      {
        version: 1,
        domain: config.domain,
        checkedAt: timestamp(clock()),
        managed,
        servedFingerprint,
        error,
        thresholds: state.thresholds,
        autoRenewEnabled: config.autoRenew,
        nextAutoRenewAt: config.autoRenew ? timestamp(Math.max(state.next, clock())) : null,
        automatic: state.automatic,
      },
      0o644,
    );
  }

  async function renew(operation) {
    const before = await readCertificate().catch(() => {
      throw new Error('CERTIFICATE_READ_FAILED');
    });
    if (!before.hostnameMatches) throw new Error('CERTIFICATE_NOT_DEPLOYED');
    const test = operation === 'test';
    if (config.renewalMode === 'gateway') {
      // The site-owned helper handles both Certbot and its gateway's conditional reload.
      await command(
        join(import.meta.dirname, 'renew-gateway.sh'),
        ['--cert-name', config.lineage, ...(test ? ['--dry-run'] : [])],
        300_000,
      );
      const candidate = await readCertificate();
      const changed = before.fingerprint !== candidate.fingerprint;
      if (
        (test && changed) ||
        !candidate.hostnameMatches ||
        (await served().catch(() => null)) !== candidate.fingerprint
      )
        throw new Error('CERTIFICATE_NOT_DEPLOYED');
      return test || changed ? 'succeeded' : 'not_due';
    }
    await command(
      '/usr/bin/certbot',
      [
        'renew',
        '--cert-name',
        config.lineage,
        '--non-interactive',
        '--no-directory-hooks',
        '--no-random-sleep-on-renew',
        ...(test ? ['--dry-run'] : []),
      ],
      300_000,
    );
    if (test) return 'succeeded';
    const candidate = await readCertificate();
    if (!candidate.hostnameMatches) throw new Error('CERTIFICATE_NOT_DEPLOYED');
    if ((await served().catch(() => null)) !== candidate.fingerprint) {
      await command('/usr/sbin/nginx', ['-t'], 15_000);
      await command('/usr/bin/systemctl', ['reload', 'nginx.service'], 15_000);
      let matched = false;
      for (let attempt = 0; attempt < 4; attempt++) {
        if ((await served().catch(() => null)) === candidate.fingerprint) {
          matched = true;
          break;
        }
        await delay(500);
      }
      if (!matched) throw new Error('CERTIFICATE_NOT_DEPLOYED');
    }
    return before.fingerprint === candidate.fingerprint ? 'not_due' : 'succeeded';
  }

  async function execute(input, automatic = false) {
    const now = clock();
    const job = {
      id: input.requestId,
      operation: input.operation,
      requestedAt: input.requestedAt,
      startedAt: timestamp(now),
      finishedAt: null,
      state: 'running',
      error: null,
    };
    const persist = async () => {
      if (automatic) {
        state.automatic = [job, ...state.automatic.filter((row) => row.id !== job.id)].slice(0, 20);
        await saveState();
      } else await saveReceipt(job);
    };
    if (
      input.operation !== 'settings' &&
      state.lastOperationAt !== null &&
      now - state.lastOperationAt < cooldown
    ) {
      Object.assign(job, {
        state: 'throttled',
        error: 'CERTIFICATE_COOLDOWN',
        finishedAt: timestamp(now),
      });
      await persist();
      return;
    }
    await persist();
    if (input.operation !== 'settings') state.lastOperationAt = now;
    if (automatic) state.next = now + period;
    await saveState();
    try {
      if (input.operation === 'settings') {
        state.thresholds = { warningDays: input.warningDays, criticalDays: input.criticalDays };
        job.state = 'succeeded';
      } else {
        job.state = await renew(input.operation);
        if (input.operation === 'renew') state.lastRenewalError = null;
      }
    } catch (error) {
      Object.assign(job, { state: 'failed', error: classified(error?.message) });
      if (input.operation === 'renew') state.lastRenewalError = job.error;
    }
    job.finishedAt = timestamp(clock());
    await saveState();
    await persist();
  }

  function interrupted(job) {
    return {
      ...job,
      state: 'failed',
      error: 'CERTIFICATE_OPERATION_INTERRUPTED',
      finishedAt: timestamp(clock()),
    };
  }
  state.automatic = state.automatic.map((job) => {
    if (job.state !== 'running') return job;
    state.lastRenewalError = 'CERTIFICATE_OPERATION_INTERRUPTED';
    return interrupted(job);
  });
  await saveState();

  const queue = await open(
    config.queueDirectory,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
  );
  try {
    // Fix the queue directory identity for the whole cycle.
    const directory = '/proc/self/fd/' + queue.fd;
    const requests = [];
    for (const file of await queueBatch(directory, state.queueCursor ?? '')) {
      state.queueCursor = file;
      const path = join(directory, file);
      if (file.startsWith('.')) {
        await cleanTemporary(path, config.appUid, clock());
        continue;
      }
      // Only ENOENT authorizes a new job. Preserve unreadable receipts for reconciliation.
      let previous;
      try {
        previous = await jsonOr(join(jobs, file), undefined);
      } catch (error) {
        if (
          inaccessible(error) ||
          error?.code === 'ELOOP' ||
          error instanceof SyntaxError ||
          error?.message === 'CERTIFICATE_FILE_INVALID'
        )
          continue;
        throw error;
      }
      if (previous !== undefined) {
        if (previous?.id !== file.slice(0, -5)) continue;
        if (previous.state === 'running') {
          await saveReceipt(interrupted(previous));
          if (previous.operation === 'renew')
            state.lastRenewalError = 'CERTIFICATE_OPERATION_INTERRUPTED';
        }
        await removeEntry(path);
        continue;
      }
      try {
        requests.push(await requestAt(directory, file, config, clock()));
        if (requests.length === maxRequests) break;
      } catch (error) {
        // Leave the intent in place on transient filesystem failures.
        if (missing(error) || inaccessible(error)) continue;
        if (error?.code && error.code !== 'ELOOP') throw error;
        await removeEntry(path);
      }
    }
    requests.sort((a, b) => a.requestedAt.localeCompare(b.requestedAt));
    await publish();
    for (const input of requests) {
      // A preceding renewal may have taken several minutes.
      if (withinDispatchWindow(input.requestedAt, clock())) await execute(input);
      await removeEntry(join(directory, input.requestId + '.json'));
    }
  } finally {
    await queue.close();
  }
  if (
    config.autoRenew &&
    clock() >= state.next &&
    (state.lastOperationAt === null || clock() - state.lastOperationAt >= cooldown)
  )
    await execute(
      { requestId: randomUUID(), operation: 'renew', requestedAt: timestamp(clock()) },
      true,
    );
  await saveState();
  await publish();
}

async function main(file) {
  const info = await lstat(file);
  if (process.getuid() !== 0 || !info.isFile() || info.uid !== 0 || info.mode & 0o077)
    throw new Error('PRIVATE_CERTIFICATE_CONFIG_REQUIRED');
  const config = validateConfig(await jsonOr(file, null));
  for (const [directory, writable] of [
    [config.statusDirectory, false],
    [join(config.statusDirectory, 'jobs'), false],
    [config.stateDirectory, false],
    [config.queueDirectory, true],
  ]) {
    const info = await lstat(directory);
    if (!info.isDirectory() || info.uid !== 0 || info.mode & (writable ? 0o002 : 0o022))
      throw new Error('CERTIFICATE_DIRECTORY_INVALID');
  }
  await cycle(config);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main(process.argv[2] ?? '/etc/videobuddy-youtube/certificates.json');
  } catch {
    process.stderr.write('CERTIFICATE_WORKER_FAILED\n');
    process.exitCode = 1;
  }
}
