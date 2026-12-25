import { bypassProxy } from './no-proxy.ts';
import https from 'node:https';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import tls, { checkServerIdentity } from 'node:tls';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import type { Fetcher } from '../modules/resources/provider.ts';
import { mailProxySocket, parseMailProxy, smtpHost } from './mail-proxy.ts';

type ProxyConfig = NonNullable<ReturnType<typeof parseMailProxy>>;

class ProxyHttpsAgent extends https.Agent {
  #proxy: ProxyConfig;
  #host: string;
  #port: number;
  #ca?: Buffer;
  constructor(proxy: ProxyConfig, host: string, port: number, ca?: Buffer) {
    super({ keepAlive: true, keepAliveMsecs: 15_000, maxSockets: 8 });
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
        callback?.(error instanceof Error ? error : new Error('RESOURCE_PROXY_UNAVAILABLE'), null!);
      },
    );
    return undefined;
  }
}

function decodeBody(incoming: Readable, encoding: string | undefined): Readable {
  if (!encoding || encoding === 'identity') return incoming;
  const decoder =
    encoding === 'gzip' || encoding === 'x-gzip'
      ? createGunzip()
      : encoding === 'deflate'
        ? createInflate()
        : encoding === 'br'
          ? createBrotliDecompress()
          : undefined;
  if (!decoder) return incoming;
  incoming.on('error', (err) => decoder.destroy(err));
  decoder.on('close', () => {
    if (!incoming.destroyed) incoming.destroy();
  });
  return incoming.pipe(decoder);
}

export function createHttpsFetcher(env: NodeJS.ProcessEnv = process.env, ca?: Buffer) {
  const explicit = env.YOUTUBE_RESOURCE_PROXY?.trim();
  if (explicit && !parseMailProxy(explicit)) throw new Error('RESOURCE_PROXY_INVALID');
  const candidate =
    explicit ||
    [env.HTTPS_PROXY, env.https_proxy, env.ALL_PROXY, env.all_proxy].find(
      (value) => value && parseMailProxy(value.trim()),
    );
  const proxy = candidate ? parseMailProxy(candidate.trim()) : undefined;
  const noProxy = env.NO_PROXY ?? env.no_proxy;
  const directAgent = new https.Agent({
    keepAlive: true,
    keepAliveMsecs: 15_000,
    maxSockets: 8,
    ca,
  });
  const proxyAgents = new Map<string, https.Agent>();

  const fetcher: Fetcher = async (url, options) => {
    const host = smtpHost(url.hostname);
    if (
      url.protocol !== 'https:' ||
      (!ca && host && ['127.0.0.1', 'localhost', '::1'].includes(host))
    ) {
      return fetch(url, options);
    }
    if (!host) throw new TypeError('INVALID_HTTPS_HOST');
    options.signal?.throwIfAborted();
    const port = url.port ? Number(url.port) : 443;
    let agent: https.Agent = directAgent;
    if (proxy && !bypassProxy(host, port, noProxy, Boolean(ca))) {
      const key = `${host}:${port}`;
      let existing = proxyAgents.get(key);
      if (!existing) {
        if (proxyAgents.size >= 16) {
          const oldest = proxyAgents.keys().next().value;
          if (oldest) {
            proxyAgents.get(oldest)?.destroy();
            proxyAgents.delete(oldest);
          }
        }
        existing = new ProxyHttpsAgent(proxy, host, port, ca);
        proxyAgents.set(key, existing);
      }
      agent = existing;
    }
    const outgoing = Object.fromEntries(new Headers(options.headers).entries());
    return new Promise<Response>((resolve, reject) => {
      const req = https.request(
        url,
        {
          method: options.method ?? 'GET',
          agent,
          ca,
          minVersion: 'TLSv1.2',
          signal: options.signal ?? undefined,
          headers: outgoing,
        },
        (incoming) => {
          const status = incoming.statusCode ?? 503;
          if (options.redirect === 'error' && status >= 300 && status < 400) {
            incoming.destroy();
            reject(new TypeError('REDIRECT_DISALLOWED'));
            return;
          }
          const rawEncoding = incoming.headers['content-encoding'];
          const encoding = (Array.isArray(rawEncoding) ? rawEncoding[0] : rawEncoding)
            ?.trim()
            .toLowerCase();
          const decoded = Boolean(
            encoding && ['gzip', 'x-gzip', 'deflate', 'br'].includes(encoding),
          );
          const headers = new Headers();
          for (const [key, value] of Object.entries(incoming.headers)) {
            const lower = key.toLowerCase();
            if (decoded && (lower === 'content-encoding' || lower === 'content-length')) continue;
            if (Array.isArray(value)) {
              for (const item of value) headers.append(key, item);
            } else if (value !== undefined) {
              headers.set(key, value);
            }
          }
          if (status === 204 || status === 205 || status === 304) {
            incoming.resume();
            resolve(new Response(null, { status, headers }));
            return;
          }
          const stream = decodeBody(incoming, encoding);
          const body = Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>;
          resolve(new Response(body, { status, headers }));
        },
      );
      req.on('error', reject);
      req.end();
    });
  };

  function close() {
    directAgent.destroy();
    for (const agent of proxyAgents.values()) agent.destroy();
    proxyAgents.clear();
  }

  return { fetcher, close };
}
