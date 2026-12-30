import type { Request } from 'express';
import type { TLSSocket } from 'node:tls';
import type { Provider } from '@gitroom/nestjs-libraries/matrix/collection';

function local(value?: string) {
  return !!value && ['localhost', '127.0.0.1', '::1', '[::1]', '::ffff:127.0.0.1'].includes(value);
}
function localUrl(value?: string) {
  return !!value && URL.canParse(value) && local(new URL(value).hostname);
}

// Do not trust a Host or forwarded-proto header to select a provider.
export function collectionMode(req: Request): Provider {
  const env = process.env;
  if (
    env.MATRIX_COLLECTION_PROVIDER === 'mock' &&
    env.NODE_ENV !== 'production' &&
    local(req.socket.localAddress) &&
    local(req.socket.remoteAddress) &&
    localUrl(env.FRONTEND_URL) &&
    localUrl(env.DATABASE_URL) &&
    localUrl(env.REDIS_URL)
  )
    return 'mock';
  if (
    env.MATRIX_COLLECTION_PROVIDER === 'tikhub' &&
    env.NODE_ENV === 'production' &&
    env.NOT_SECURED !== 'true' &&
    env.FRONTEND_URL?.startsWith('https://') &&
    (req.socket as TLSSocket).encrypted === true &&
    env.MATRIX_TIKHUB_API_KEY &&
    /^[!-~]+$/.test(env.MATRIX_TIKHUB_API_KEY)
  )
    return 'tikhub';
  return 'disabled';
}
