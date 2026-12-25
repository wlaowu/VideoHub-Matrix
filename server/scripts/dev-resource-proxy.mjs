import { constants, openSync, fstatSync, readFileSync, closeSync } from 'node:fs';
import { parseEnv } from 'node:util';

const proxyKeys = [
  'YOUTUBE_RESOURCE_PROXY',
  'HTTPS_PROXY',
  'https_proxy',
  'ALL_PROXY',
  'all_proxy',
];

export function loadDevResourceProxy(env, file) {
  if (env.NODE_ENV === 'production' || proxyKeys.some((key) => Object.hasOwn(env, key))) return;
  let fd;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0));
    const stat = fstatSync(fd);
    if (!stat.isFile() || (stat.mode & 0o7777) !== 0o600) return;
    const proxy = parseEnv(readFileSync(fd, 'utf8')).YOUTUBE_RESOURCE_PROXY;
    if (proxy?.trim()) env.YOUTUBE_RESOURCE_PROXY = proxy;
  } catch (error) {
    if (!['ENOENT', 'ELOOP', 'EACCES'].includes(error.code))
      throw new Error('DEV_RESOURCE_PROXY_CONFIG_UNREADABLE');
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
