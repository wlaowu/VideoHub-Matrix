import { requireReady } from './db/readiness.ts';
import { adminEvents } from './db/schema/operations.ts';
import { adminSecurity, readAdminSecurity } from './modules/auth/security.ts';
import {
  desktopReleases,
  desktopStatistics,
  trackDesktop,
  type ReleaseConfig,
} from './modules/releases/index.ts';
import { operations, type Monitoring } from './modules/operations.ts';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { type Db } from './db/client.ts';
import { validPassword } from './infra/crypto.ts';
import { changePassword, csrfFor, login, logout, session } from './modules/auth/admin.ts';
import type { Profile } from './modules/resources/status.ts';
import { readResourceAdmin } from './modules/resources/admin-read.ts';
import {
  accountEntries,
  accountLogout,
  accountModelAccess,
  accountStatus,
  activateAccountCard,
  logoutOtherAccounts,
  requireActiveAccount,
} from './modules/account/access.ts';
import { readAdminReferences, readMemberReferences } from './modules/channel-references/index.ts';
import { changeAccountPassword, handleAccountAuth } from './modules/account/auth.ts';
import { financeRoute, handleFinance } from './modules/youtube/finance.ts';
import { accountReadRoute, readAccount } from './modules/youtube/account-read.ts';
import { exportAdminCsv } from './modules/youtube/admin-export.ts';
import { readAdminSummary } from './modules/youtube/admin-summary.ts';
import { adminMemberRoute, handleMemberAdmin } from './modules/youtube/admin.ts';
import type { YoutubeContext } from './modules/youtube/context.ts';
import { serveWeb } from './http/static.ts';
import { encodeJson, parseJson } from './http/json.ts';
import { PowerFailure, type PowerTokens } from './infra/powertokens.ts';
import { HttpFailure } from './http/failure.ts';
import { logFailure } from './infra/failure-log.ts';
import { applyCommand } from './modules/resources/commands.ts';
import { readCatalog } from './modules/resources/catalog.ts';
import {
  readMailSettings,
  saveMailSettings,
  testMailSettings,
} from './modules/settings/mail-settings.ts';
import { certificateAdmin, type CertificateConfig } from './modules/certificates/index.ts';
import { readReviewContacts, saveReviewContacts } from './modules/settings/review-contacts.ts';
async function body(req: IncomingMessage, maxBytes = 16384) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json')
    throw new HttpFailure(415, 'JSON_REQUIRED');
  let bytes = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > maxBytes) {
      req.resume();
      throw new HttpFailure(413, 'BODY_TOO_LARGE');
    }
    chunks.push(chunk);
  }
  try {
    return parseJson(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpFailure(400, 'JSON_INVALID');
  }
}
function json(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  });
  res.end(encodeJson(value));
}
export function createApp(options: {
  db: Db;
  work?: YoutubeContext['work'];
  origin: string;
  csrfSecret: Buffer;
  webRoot?: string;
  mailer?: YoutubeContext['mailer'];
  smtpEnv?: YoutubeContext['smtpEnv'];
  profile?: Profile;
  resourceVault?: Buffer;
  power?: PowerTokens;
  memberVault?: Buffer;
  expectedKeyPrefix?: string;
  pointsPerYuan?: string;
  certificates?: CertificateConfig;
  releases?: ReleaseConfig;
  monitoring?: Monitoring;
  devWeb?: (req: IncomingMessage, res: ServerResponse) => Promise<boolean>;
}) {
  const { db, csrfSecret } = options,
    url = new URL(options.origin);
  if (
    options.origin !== url.origin ||
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) ||
    csrfSecret.length < 32
  )
    throw new Error('SERVER_CONFIG_INVALID');
  const secure = url.protocol === 'https:';
  const profile = options.profile ?? (secure ? 'production' : 'local-development');
  const youtube: YoutubeContext = {
    work: options.work,
    db,
    power: options.power,
    memberVault: options.memberVault,
    pointsPerYuan: options.pointsPerYuan ?? '10',
    expectedKeyPrefix: options.expectedKeyPrefix ?? '',
    secret: csrfSecret,
    origin: url.origin,
    mailer: options.mailer,
    smtpEnv: options.smtpEnv,
  };
  const updates = desktopReleases(db, url.origin, options.releases);
  const certificates = certificateAdmin(db, url.hostname, options.certificates);
  const attempts = new Map<string, number[]>();
  let verifying = 0;
  async function handle(
    req: IncomingMessage,
    res: ServerResponse,
    request: { path: string; challenge: boolean },
  ) {
    if (req.headers.host !== url.host) throw new HttpFailure(403, 'HOST_REJECTED');
    const peer = req.socket.remoteAddress ?? '';
    if (
      secure &&
      (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer) ||
        req.headers['x-forwarded-proto'] !== 'https')
    )
      throw new HttpFailure(403, 'PROXY_REJECTED');
    if (req.method === 'GET' && req.url === '/health') {
      request.path = '/health';
      await db.execute(sql`select 1`);
      return json(res, 200, { service: 'videobuddy-youtube', ready: true });
    }
    if (req.url === '/ready' && req.method === 'GET') {
      request.path = '/ready';
      await requireReady(db);
      return json(res, 200, { ready: true });
    }
    const raw = req.url ?? '/';
    if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\'))
      throw new HttpFailure(404, 'ROUTE_NOT_FOUND');
    const target = new URL(raw, url.origin);
    const path = target.pathname;
    if (path !== raw.split('?')[0]) throw new HttpFailure(404, 'ROUTE_NOT_FOUND');
    const method = req.method ?? '';
    if (path === '/api/desktop/v1/updates/latest') {
      request.path = path;
      if (method !== 'GET') throw new HttpFailure(405, 'METHOD_NOT_ALLOWED');
      if (path !== raw) throw new HttpFailure(400, 'INVALID_QUERY');
      const manifest = await updates.latest();
      if (manifest) return json(res, 200, manifest);
      res.writeHead(204, { 'cache-control': 'no-store' });
      return res.end();
    }
    if (path.startsWith('/downloads/desktop/')) {
      request.path = '/downloads/desktop/*';
      if (method !== 'GET' && method !== 'HEAD') throw new HttpFailure(405, 'METHOD_NOT_ALLOWED');
      return updates.download(req, res);
    }
    const account =
      /^\/api\/account\/v1\/(send-code|register|login|reset|status|activate-card|logout|password|logout-others|model-access|entries|channel-references)$/.exec(
        path,
      )?.[1];
    if (account) {
      request.path = path;
      if (method !== 'POST') throw new HttpFailure(405, 'METHOD_NOT_ALLOWED');
      if (target.search) throw new HttpFailure(400, 'INVALID_QUERY');
      const authorization = req.headers.authorization;
      const input = await body(req);
      if (account === 'status') {
        const view = await accountStatus(youtube, authorization, input);
        if ('member_id' in view && typeof view.member_id === 'string')
          await trackDesktop(db, view.member_id, req.headers['x-videohub-version']).catch((error) =>
            logFailure('VERSION_REPORT_FAILED', error),
          );
        return json(res, 200, view);
      }
      if (account === 'activate-card')
        return json(res, 200, await activateAccountCard(youtube, authorization, input));
      if (account === 'logout')
        return json(res, 200, await accountLogout(youtube, authorization, input));
      if (account === 'channel-references') {
        await requireActiveAccount(youtube, authorization);
        return json(res, 200, await readMemberReferences(db, input));
      }
      if (account === 'entries') {
        const access = await requireActiveAccount(youtube, authorization);
        return json(res, 200, await accountEntries(youtube, access, input));
      }
      if (account === 'password' || account === 'logout-others' || account === 'model-access') {
        const access = await requireActiveAccount(youtube, authorization);
        const action =
          account === 'password'
            ? changeAccountPassword
            : account === 'logout-others'
              ? logoutOtherAccounts
              : accountModelAccess;
        return json(res, 200, await action(youtube, access, input));
      }
      const ip = secure ? req.headers['x-real-ip'] : peer;
      if (typeof ip !== 'string' || !isIP(ip)) throw new HttpFailure(403, 'CLIENT_IP_INVALID');
      return json(res, 200, await handleAccountAuth(youtube, account, input, ip));
    }
    if (path === '/api/youtube/v1/resources') {
      request.path = path;
      if (method !== 'POST') throw new HttpFailure(405, 'METHOD_NOT_ALLOWED');
      if (target.search) throw new HttpFailure(400, 'INVALID_QUERY');
      return json(
        res,
        200,
        await readCatalog(
          db,
          profile,
          req.headers.authorization,
          await body(req),
          req.headers['x-videohub-catalog-lease'] === 'rolling-v1',
        ),
      );
    }
    if (path === '/admin' || path.startsWith('/admin/')) request.path = '/admin/*';
    if (path.startsWith('/assets/')) request.path = '/assets/*';
    if (await options.devWeb?.(req, res)) return;
    if (options.webRoot && (await serveWeb(options.webRoot, req, res))) return;
    const member = adminMemberRoute(method, path);
    const finance = financeRoute(method, path);
    const accountRead = accountReadRoute(path);
    const summary = path === '/admin-api/summary';
    const csvExport = path === '/admin-api/export';
    const mailSettings = path === '/admin-api/mail-settings';
    const mailTest = path === '/admin-api/mail-settings/test';
    const reviewContacts = path === '/admin-api/review-contacts';
    const security = path === '/admin-api/security';
    const settings = mailSettings || reviewContacts || security;
    const overview = path === '/admin-api/operations';
    const versions = path === '/admin-api/desktop-releases';
    const statistics = path === '/admin-api/desktop-releases/statistics';
    const upload = path === '/admin-api/desktop-releases/upload';
    const update =
      /^\/admin-api\/desktop-releases\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/(publish|withdraw|delete-draft)$/.exec(
        path,
      );
    const extraRead = overview || versions || statistics;
    const certificateStatus = path === '/admin-api/certificates/status';
    const certificateCommand = path === '/admin-api/certificates/commands';
    const certificateId =
      /^\/admin-api\/certificates\/commands\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(
        path,
      )?.[1];
    const channelReferences = path === '/admin-api/channel-references';
    const resource =
      /^\/admin-api\/resource-library\/(commands|status|automation|channels|videos|candidates|jobs|rankings)$/.exec(
        path,
      )?.[1];
    const command = resource === 'commands';
    const auth = /^\/admin-api\/auth\/(session|login|logout|password)$/.exec(path)?.[1];
    if (
      !member &&
      !finance &&
      !accountRead &&
      !summary &&
      !csvExport &&
      !mailTest &&
      !resource &&
      !channelReferences &&
      !extraRead &&
      !upload &&
      !update &&
      !certificateStatus &&
      !certificateCommand &&
      !certificateId &&
      !auth &&
      !settings
    )
      throw new HttpFailure(404, 'ROUTE_NOT_FOUND');
    request.path = path.replace(/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/gi, ':id');
    const reading = method === 'GET';
    if (
      settings || certificateId
        ? method !== 'GET' && method !== 'POST'
        : !member &&
          !finance &&
          method !==
            (accountRead ||
            summary ||
            csvExport ||
            channelReferences ||
            extraRead ||
            certificateStatus ||
            certificateId ||
            (resource && !command) ||
            auth === 'session'
              ? 'GET'
              : 'POST')
    )
      throw new HttpFailure(405, 'METHOD_NOT_ALLOWED');
    if (
      (auth ||
        extraRead ||
        settings ||
        summary ||
        mailTest ||
        certificateStatus ||
        certificateId ||
        !reading) &&
      target.search
    )
      throw new HttpFailure(400, 'INVALID_QUERY');
    if (!reading && req.headers.origin !== url.origin)
      throw new HttpFailure(403, 'ORIGIN_REJECTED');
    const cookie = (value: string, age: number) =>
      'videobuddy_console=' +
      value +
      '; Path=/admin-api; HttpOnly; SameSite=Lax; Max-Age=' +
      age +
      (secure ? '; Secure' : '');
    const audit = (action = auth ?? request.path.slice('/admin-api/'.length)) => {
      res.once('finish', () => {
        if (request.challenge) return;
        const success = res.statusCode < 400;
        if (success && (update || upload)) return;
        const write = Promise.resolve()
          .then(() =>
            db.insert(adminEvents).values({ action, result: success ? 'success' : 'failure' }),
          )
          .catch((error) => logFailure('AUDIT_FAILED', error));
        options.work?.track(write);
      });
    };
    if (auth === 'login') {
      const input = z
        .object({
          password: z.string().min(1).max(128),
          second_factor: z.string().max(64).optional(),
        })
        .strict()
        .parse(await body(req));
      const ip = secure ? req.headers['x-real-ip'] : peer;
      if (typeof ip !== 'string' || !isIP(ip)) throw new HttpFailure(403, 'CLIENT_IP_INVALID');
      const now = Date.now();
      let bucket = attempts.get(ip)?.filter((time) => time > now - 60000);
      if (!bucket?.length) {
        if (attempts.size >= 4096) {
          for (const [key, b] of attempts) if ((b.at(-1) ?? 0) <= now - 60000) attempts.delete(key);
        }
        if (attempts.size >= 4096 && !bucket) throw new HttpFailure(429, 'LOGIN_LIMIT');
        bucket = [];
      }
      if (bucket.length >= 12 || verifying >= 4) throw new HttpFailure(429, 'LOGIN_LIMIT');
      bucket.push(now);
      attempts.set(ip, bucket);
      verifying++;
      try {
        const token = await login(db, input.password, input.second_factor, csrfSecret, audit);
        if (!token) throw new HttpFailure(401, 'LOGIN_REJECTED');
        res.setHeader('set-cookie', cookie(token, 28800));
        return json(res, 200, { csrf: csrfFor(csrfSecret, token) });
      } finally {
        verifying--;
      }
    }
    const token =
      /(?:^|;\s*)videobuddy_console=([0-9a-f]{64})(?:;|$)/.exec(req.headers.cookie ?? '')?.[1] ??
      '';
    if (!(await session(db, token))) throw new HttpFailure(401, 'SESSION_EXPIRED');
    if (resource && reading) {
      const { headers, envelope } = await readResourceAdmin(
        db,
        profile,
        Boolean(options.resourceVault),
        resource,
        target.searchParams,
      );
      for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
      return json(res, 200, envelope);
    }
    const csrf = csrfFor(csrfSecret, token);
    if (reading) {
      if (overview)
        return json(res, 200, await operations(youtube, options.monitoring, !!options.releases));
      if (security) return json(res, 200, await readAdminSecurity(db));
      if (statistics) return json(res, 200, await desktopStatistics(db));
      if (versions) return json(res, 200, await updates.list());
      if (csvExport) audit();
      if (certificateStatus) return json(res, 200, await certificates.status());
      if (certificateId) return json(res, 200, await certificates.get(certificateId));
      if (channelReferences)
        return json(res, 200, await readAdminReferences(db, target.searchParams));
      if (summary) return json(res, 200, await readAdminSummary(db));
      if (csvExport) {
        const { filename, csv } = await exportAdminCsv(db, target.searchParams);
        res.writeHead(200, {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="${filename}"`,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'no-referrer',
        });
        res.end(csv);
        return;
      }
      if (mailSettings) return json(res, 200, await readMailSettings(youtube));
      if (reviewContacts) return json(res, 200, await readReviewContacts(db));
      if (accountRead)
        return json(
          res,
          200,
          await readAccount(
            db,
            youtube.power,
            youtube.pointsPerYuan!,
            accountRead,
            target.searchParams,
          ),
        );
      if (finance) return json(res, 200, await handleFinance(youtube, method, target, undefined));
      if (member)
        return json(res, 200, await handleMemberAdmin(youtube, method, target, undefined));
      return json(res, 200, { csrf });
    }
    const provided = req.headers['x-csrf-token'];
    if (
      typeof provided !== 'string' ||
      !/^\w{64}$/.test(provided) ||
      !timingSafeEqual(Buffer.from(provided), Buffer.from(csrf))
    )
      throw new HttpFailure(403, 'CSRF_REJECTED');
    audit();
    if (upload) return json(res, 200, await updates.upload(req, token));
    if (update)
      return json(res, 200, await updates.change(update[1], update[2], await body(req), token));
    if (security)
      return json(res, 200, await adminSecurity(db, csrfSecret, token, await body(req, 4096)));
    if (certificateId) {
      z.strictObject({}).parse(await body(req, 128));
      return json(res, 202, await certificates.retry(certificateId));
    }
    if (certificateCommand) return json(res, 202, await certificates.submit(await body(req, 4096)));
    if (mailSettings) return json(res, 200, await saveMailSettings(youtube, await body(req)));
    if (mailTest) return json(res, 200, await testMailSettings(youtube, await body(req)));
    if (reviewContacts)
      return json(res, 200, await saveReviewContacts(youtube, await body(req, 3 * 1024 * 1024)));
    if (finance)
      return json(res, 200, await handleFinance(youtube, method, target, await body(req)));
    if (member)
      return json(
        res,
        200,
        await handleMemberAdmin(youtube, method, target, await body(req), csrf),
      );
    if (command)
      return json(
        res,
        200,
        await applyCommand(db, await body(req, 262144), profile, options.resourceVault),
      );
    if (auth === 'password') {
      const input = z
        .object({
          currentPassword: z.string().max(128),
          newPassword: z.string().refine(validPassword),
          second_factor: z.string().max(64).optional(),
        })
        .strict()
        .parse(await body(req));
      if (verifying >= 4) throw new HttpFailure(429, 'LOGIN_LIMIT');
      verifying++;
      try {
        if (
          !(await changePassword(
            db,
            token,
            input.currentPassword,
            input.newPassword,
            input.second_factor,
            csrfSecret,
          ))
        )
          throw new HttpFailure(401, 'LOGIN_REJECTED');
      } finally {
        verifying--;
      }
    } else {
      z.object({})
        .strict()
        .parse(await body(req));
      await logout(db, token);
    }
    res.setHeader('set-cookie', cookie('', 0));
    return json(res, 200, { ok: true });
  }
  return createServer({ headersTimeout: 10000, requestTimeout: 900000 }, (req, res) => {
    const receiving = setTimeout(
      () => req.destroy(),
      req.method === 'POST' && req.url === '/admin-api/desktop-releases/upload' ? 900000 : 20000,
    ).unref();
    req.once('close', () => clearTimeout(receiving));
    req.once('end', () => clearTimeout(receiving));
    const supplied = req.headers['x-request-id'];
    const requestId =
      typeof supplied === 'string' &&
      /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(supplied)
        ? supplied
        : randomUUID();
    res.setHeader('X-Request-Id', requestId);
    const request = { method: req.method, path: '<unmatched>', challenge: false, requestId };
    if (req.method === 'POST' && req.url === '/admin-api/desktop-releases/upload')
      options.work?.receiving(req);
    const handling = handle(req, res, request).catch((error: unknown) => {
      if (
        !(error instanceof z.ZodError) &&
        (!(error instanceof HttpFailure) || error.status >= 500)
      )
        logFailure('SERVICE_UNAVAILABLE', error, request);
      if (res.destroyed || res.headersSent) return;
      if (error instanceof HttpFailure) {
        request.challenge = error.message === 'SECOND_FACTOR_REQUIRED';
        const retry = error.retryAfterSeconds;
        if (retry !== undefined) res.setHeader('Retry-After', String(retry));
        return json(res, error.status, {
          code: error.message,
          error: error.publicMessage ?? '请求未完成',
          ...(retry === undefined ? {} : { retry_after_seconds: retry }),
        });
      }
      if (error instanceof PowerFailure)
        return json(res, 502, {
          code: 'POWER_UNCONFIRMED',
          error: '中转服务暂不可用，请稍后重试。',
        });
      if (error instanceof z.ZodError) return json(res, 400, { code: 'INVALID_INPUT' });
      return json(res, 503, { code: 'SERVICE_UNAVAILABLE' });
    });
    options.work?.track(handling);
  });
}
