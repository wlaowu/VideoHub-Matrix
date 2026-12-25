import { isIP } from 'node:net';
export function bypassProxy(
  host: string,
  port: number,
  rawNoProxy: string | undefined,
  allowLoopback: boolean,
) {
  if (!allowLoopback && ['127.0.0.1', 'localhost', '::1'].includes(host)) return true;
  for (const token of (rawNoProxy ?? '').split(',')) {
    const entry = token.trim().toLowerCase();
    if (!entry) continue;
    if (entry === '*') return true;
    let ruleHost = entry;
    let rulePort: number | undefined;
    if (entry.startsWith('[')) {
      const end = entry.indexOf(']');
      if (end < 0) continue;
      ruleHost = entry.slice(1, end);
      if (entry[end + 1] === ':') rulePort = Number(entry.slice(end + 2));
    } else {
      const colon = entry.lastIndexOf(':');
      if (colon > 0 && /^\d+$/.test(entry.slice(colon + 1))) {
        ruleHost = entry.slice(0, colon);
        rulePort = Number(entry.slice(colon + 1));
      }
    }
    if (rulePort !== undefined && rulePort !== port) continue;
    const normalized = ruleHost.replace(/^\./, '');
    if (!normalized) continue;
    if (host === normalized) return true;
    if (!isIP(host) && host.endsWith('.' + normalized)) return true;
  }
  return false;
}
