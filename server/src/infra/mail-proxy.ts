import http from 'node:http';
import https from 'node:https';
import { isIP, type Socket } from 'node:net';
import { SocksClient } from 'socks';

export function smtpHost(value: string) {
  const host = value
    .trim()
    .toLowerCase()
    .replace(/^\[([^\]]+)\]$/, '$1');
  if (isIP(host) && !host.includes('%')) return host;
  const name = host.replace(/\.$/, '');
  if (
    name.length <= 253 &&
    name.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  )
    return name;
}

const proxyPorts = { 'http:': 80, 'https:': 443, 'socks5:': 1080, 'socks5h:': 1080 } as const;
type Protocol = keyof typeof proxyPorts;

export function parseMailProxy(value: string) {
  try {
    const url = new URL(value);
    const protocol = url.protocol as Protocol;
    if (
      !Object.hasOwn(proxyPorts, protocol) ||
      !/^[a-z0-9]+:\/\//i.test(value) ||
      /[\x00-\x20\x7f?#\\]/.test(value) ||
      (url.pathname !== '' && url.pathname !== '/')
    )
      return;
    const host = smtpHost(url.hostname);
    const port = url.port ? Number(url.port) : proxyPorts[protocol];
    const user = decodeURIComponent(url.username);
    const password = decodeURIComponent(url.password);
    if (
      !host ||
      port < 1 ||
      port > 65535 ||
      /[\x00-\x1f\x7f]/.test(user + password) ||
      (!user && password) ||
      (protocol.startsWith('socks') &&
        (Buffer.byteLength(user) > 255 || Buffer.byteLength(password) > 255)) ||
      (protocol.startsWith('http') && user.includes(':'))
    )
      return;
    return { protocol, host, port, user, password };
  } catch {
    return;
  }
}

type Proxy = NonNullable<ReturnType<typeof parseMailProxy>>;

export async function mailProxySocket(
  proxy: Proxy,
  host: string,
  port: number,
  timeout: number,
  ca?: Buffer,
): Promise<Socket> {
  if (proxy.protocol === 'socks5:' || proxy.protocol === 'socks5h:') {
    const result = await SocksClient.createConnection({
      proxy: {
        host: proxy.host,
        port: proxy.port,
        type: 5,
        ...(proxy.user ? { userId: proxy.user, password: proxy.password } : {}),
      },
      destination: { host, port },
      command: 'connect',
      timeout,
    });
    return result.socket;
  }

  const authority = (isIP(host) === 6 ? '[' + host + ']' : host) + ':' + port;
  const headers: Record<string, string> = { Host: authority };
  if (proxy.user)
    headers['Proxy-Authorization'] =
      'Basic ' + Buffer.from(proxy.user + ':' + proxy.password).toString('base64');
  const client = proxy.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const failure = () => reject(new Error('SMTP_PROXY_UNAVAILABLE'));
    const req = client.request({
      hostname: proxy.host,
      port: proxy.port,
      method: 'CONNECT',
      path: authority,
      headers,
      agent: false,
      maxHeaderSize: 8192,
      signal: AbortSignal.timeout(timeout),
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
      ca,
    });
    req.once('connect', (res, socket, head) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        failure();
        return;
      }
      if (head.length) socket.unshift(head);
      resolve(socket);
    });
    req.once('response', (res) => {
      res.destroy();
      failure();
    });
    req.once('error', failure);
    req.end();
  });
}
