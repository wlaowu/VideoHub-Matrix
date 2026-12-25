import { bypassProxy } from './no-proxy.ts';
import https from 'node:https';
import { isIP } from 'node:net';
import tls, { checkServerIdentity } from 'node:tls';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { parseJson, encodeJson } from '../http/json.ts';
import { integrationId } from './crypto.ts';
import { rateUnits, decimal } from './decimal.ts';
import { mailProxySocket, parseMailProxy, smtpHost } from './mail-proxy.ts';

export const POWER_TIMEOUT_MS = 15_000;
const integerFields = new Set(['amount_micro_cny', 'generation', 'license_revision']);
const int64 = z.union([z.bigint(), z.number().int().safe().transform(BigInt)]).pipe(
  z
    .bigint()
    .min(-(2n ** 63n))
    .max(2n ** 63n - 1n),
);
const ledger = z.object({
  currency: z.literal('CNY'),
  next_cursor: z.string(),
  entries: z
    .array(
      z.object({
        kind: z.string().min(1),
        id: z.string().min(1),
        created_at: z.iso.datetime({ offset: true }),
        amount_micro_cny: int64,
      }),
    )
    .max(50),
});
const status = z.object({
  key_id: z.string(),
  external_user_id: z.string(),
  generation: int64,
  active: z.boolean(),
  account_state: z.string().default(''),
  currency: z.string().optional(),
  available: z.string().optional(),
  license_enabled: z.boolean().optional(),
  license_revision: int64.optional(),
  license_expires_at: z.string().nullable().optional(),
});
type Action =
  | 'status'
  | 'entries'
  | 'provision'
  | 'rotate'
  | 'set-license'
  | 'recharge'
  | 'refunds/freeze'
  | 'refunds/status'
  | 'refunds/resolve'
  | 'prepare-removal'
  | 'retire-binding'
  | 'close-account';
export class PowerFailure extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) {
    super('PowerTokens 请求未确认');
    this.status = status;
    this.code = code;
  }
}
type ProxyConfig = NonNullable<ReturnType<typeof parseMailProxy>>;
class PowerProxyAgent extends https.Agent {
  #proxy: ProxyConfig;
  #host: string;
  #port: number;
  #ca?: Buffer;
  constructor(proxy: ProxyConfig, host: string, port: number, ca?: Buffer) {
    super({ keepAlive: true, keepAliveMsecs: 15_000, maxSockets: 16 });
    this.#proxy = proxy;
    this.#host = host;
    this.#port = port;
    this.#ca = ca;
  }
  override createConnection(
    _options: https.RequestOptions,
    callback?: (err: Error | null, stream: tls.TLSSocket) => void,
  ): undefined {
    void mailProxySocket(this.#proxy, this.#host, this.#port, 12_000).then(
      (socket) => {
        const secure = tls.connect({
          socket,
          ...(isIP(this.#host) ? {} : { servername: this.#host }),
          minVersion: 'TLSv1.2',
          rejectUnauthorized: true,
          checkServerIdentity: (_name, cert) => checkServerIdentity(this.#host, cert),
          ca: this.#ca,
        });
        callback?.(null, secure);
      },
      (error: unknown) => {
        callback?.(error instanceof Error ? error : new Error('POWER_PROXY_UNAVAILABLE'), null!);
      },
    );
    return undefined;
  }
}

export class PowerTokens {
  #shutdown = new AbortController();
  stop() {
    this.#shutdown.abort();
    if (this.#agent) this.#agent.destroy();
  }
  #base: string;
  #token: string;
  #ca?: Buffer;
  #agent: https.Agent | false;
  constructor(base: string, token: string, ca?: Buffer, proxyUrl?: string, noProxy?: string) {
    const url = new URL(base);
    const host = smtpHost(url.hostname);
    if (
      url.protocol !== 'https:' ||
      !host ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !token.trim()
    )
      throw new Error('POWER_CONFIG_INVALID');
    const loopback = ['127.0.0.1', 'localhost', '::1'].includes(host);
    let agent: https.Agent | false = loopback
      ? false
      : new https.Agent({ keepAlive: true, keepAliveMsecs: 15_000, maxSockets: 16 });
    if (proxyUrl?.trim() && !bypassProxy(host, Number(url.port || 443), noProxy, false)) {
      const proxy = parseMailProxy(proxyUrl.trim());
      if (!proxy) throw new Error('POWER_PROXY_INVALID');
      agent = new PowerProxyAgent(proxy, host, url.port ? Number(url.port) : 443, ca);
    }
    this.#base = url.href.replace(/\/$/, '');
    this.#token = token;
    this.#ca = ca;
    this.#agent = agent;
  }
  static async fromEnv(env: NodeJS.ProcessEnv) {
    if (env.YOUTUBE_POWER_TOKEN && env.YOUTUBE_POWER_TOKEN_FILE)
      throw new Error('POWER_TOKEN_AMBIGUOUS');
    const token = env.YOUTUBE_POWER_TOKEN_FILE
      ? (await readFile(env.YOUTUBE_POWER_TOKEN_FILE, 'utf8')).trim()
      : env.YOUTUBE_POWER_TOKEN;
    const explicitProxy = env.YOUTUBE_POWER_PROXY?.trim();
    if (explicitProxy && !parseMailProxy(explicitProxy)) throw new Error('POWER_PROXY_INVALID');
    const envProxy = [env.HTTPS_PROXY, env.https_proxy, env.ALL_PROXY, env.all_proxy].find(
      (candidate) => candidate && parseMailProxy(candidate.trim()),
    );
    return new PowerTokens(
      env.YOUTUBE_POWER_BASE || '',
      token || '',
      env.YOUTUBE_POWER_CA_FILE ? await readFile(env.YOUTUBE_POWER_CA_FILE) : undefined,
      explicitProxy || envProxy,
      env.NO_PROXY ?? env.no_proxy,
    );
  }
  async request(
    action: Action,
    body: Record<string, unknown>,
    idempotencyKey?: string,
  ): Promise<unknown> {
    const strict = action === 'prepare-removal' || action === 'retire-binding';
    return new Promise((resolve, reject) => {
      const req = https.request(
        this.#base + '/api/integrations/v1/' + action,
        {
          method: 'POST',
          agent: this.#agent,
          ca: this.#ca,
          minVersion: 'TLSv1.2',
          signal: AbortSignal.any([this.#shutdown.signal, AbortSignal.timeout(POWER_TIMEOUT_MS)]),
          headers: {
            Authorization: 'Bearer ' + this.#token,
            'Content-Type': 'application/json',
            ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
          },
        },
        async (res) => {
          const code = res.statusCode ?? 503;
          const ok = code === 200 || (!strict && code === 201);
          const limit = strict || !ok ? 4096 : 1024 * 1024;
          try {
            const chunks: Buffer[] = [];
            let size = 0;
            for await (const chunk of res) {
              size += chunk.length;
              if (size > limit) throw new Error('POWER_RESPONSE_TOO_LARGE');
              chunks.push(chunk);
            }
            const value = parseJson(Buffer.concat(chunks).toString('utf8'), integerFields);
            if (!ok) {
              const e = z.object({ error: z.string().regex(/^[a-z_]{1,80}$/) }).safeParse(value);
              throw new PowerFailure(code, e.success ? e.data.error : 'unknown');
            }
            resolve(value);
          } catch (error) {
            res.destroy();
            reject(
              error instanceof PowerFailure ? error : new PowerFailure(503, 'invalid_receipt'),
            );
          }
        },
      );
      req.on('error', () => reject(new PowerFailure(503, 'outcome_unknown')));
      req.end(encodeJson(body));
    });
  }
  get modelBase() {
    return this.#base + '/v1';
  }
  async provision(member: string, email: string) {
    return this.keyReceipt(
      await this.request(
        'provision',
        { external_user_id: member, email },
        integrationId(member, 'provision'),
      ),
    );
  }
  private keyReceipt(value: unknown) {
    const receipt = z
      .object({ key_id: z.uuid(), generation: int64, api_key: z.string().default('') })
      .safeParse(value);
    if (!receipt.success || receipt.data.generation < 1n)
      throw new PowerFailure(503, 'invalid_receipt');
    return receipt.data;
  }
  async rotate(member: string, key: string, generation: bigint) {
    const receipt = this.keyReceipt(
      await this.request(
        'rotate',
        { key_id: key, generation },
        integrationId(member, `rotate:${key}:${generation}`),
      ),
    );
    if (receipt.key_id !== key || receipt.generation <= generation || !receipt.api_key)
      throw new PowerFailure(503, 'invalid_receipt');
    return receipt;
  }
  async memberStatus(member: string, key: string) {
    return this.checkedStatus(
      await this.request('status', { key_id: key, external_user_id: member }),
      member,
      key,
    );
  }
  private checkedStatus(value: unknown, member: string, key: string) {
    const parsed = status.safeParse(value);
    if (!parsed.success) throw new PowerFailure(503, 'invalid_receipt');
    const info = parsed.data;
    if (
      !member ||
      info.key_id !== key ||
      info.external_user_id !== member ||
      info.generation < 1n ||
      (info.active && ['disabled', 'deleted'].includes(info.account_state))
    )
      throw new PowerFailure(503, 'binding_mismatch');
    return info;
  }
  #walletCache = new Map<
    string,
    { member: string; until: number; state: Promise<z.infer<typeof status>> }
  >();
  invalidateWallet(key: string) {
    this.#walletCache.delete(key);
  }
  cachedStatus(member: string, key: string) {
    return this.walletState(member, key);
  }
  private walletState(member: string, key: string) {
    const now = Date.now();
    const cached = this.#walletCache.get(key);
    if (cached?.member === member && cached.until > now) return cached.state;
    const state = this.memberStatus(member, key);
    const entry = { member, until: Infinity, state };
    if (this.#walletCache.size >= 4096) {
      for (const [id, v] of this.#walletCache) if (v.until <= now) this.#walletCache.delete(id);
      if (this.#walletCache.size >= 4096)
        this.#walletCache.delete(this.#walletCache.keys().next().value!);
    }
    this.#walletCache.set(key, entry);
    state.then(
      () => {
        entry.until = Date.now() + 10_000;
      },
      () => {
        if (this.#walletCache.get(key) === entry) this.#walletCache.delete(key);
      },
    );
    return state;
  }
  async wallet(member: string, key: string, rate: string) {
    const state = await this.walletState(member, key);
    const match = /^(-?)(\d{1,20})(?:\.(\d{1,6}))?$/.exec(state.available ?? '');
    if (state.currency !== 'CNY' || !match) throw new PowerFailure(503, 'invalid_wallet');
    const amount = BigInt(match[1] + match[2] + (match[3] ?? '').padEnd(6, '0'));
    const r = rateUnits(rate);
    const expiry = state.license_expires_at ? Date.parse(state.license_expires_at) : Infinity;
    if (Number.isNaN(expiry)) throw new PowerFailure(503, 'invalid_wallet');
    return {
      available_cny: decimal(amount, 6),
      points: decimal(amount * r, 12),
      rate: decimal(r, 6),
      key_active: state.active && expiry > Date.now(),
      account_state: state.account_state,
    };
  }
  async entries(member: string, key: string, before: string, rate: string) {
    const r = rateUnits(rate);
    await this.memberStatus(member, key);
    const page = ledger.parse(
      await this.request('entries', { key_id: key, ...(before ? { before } : {}) }),
    );
    const seen = new Set<string>();
    return {
      ...page,
      entries: page.entries.flatMap((entry) => {
        const id = JSON.stringify([entry.kind, entry.id]);
        if (seen.has(id)) return [];
        seen.add(id);
        return [
          {
            ...entry,
            rate: decimal(r, 6),
            amount_cny: decimal(entry.amount_micro_cny, 6),
            points: decimal(entry.amount_micro_cny * r, 12),
          },
        ];
      }),
    };
  }
}
