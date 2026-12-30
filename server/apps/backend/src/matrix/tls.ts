import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { createSecureContext } from 'node:tls';

// TLS is opt-in and replaces plain HTTP on the same port. Never log key material
// or the platform error (which can contain private paths).
export function apiTransport(env: NodeJS.ProcessEnv = process.env) {
  const enabled = env.MATRIX_API_TLS;
  if (enabled === undefined || enabled === 'false') return {};
  const cert = env.MATRIX_API_TLS_CERT_FILE;
  const key = env.MATRIX_API_TLS_KEY_FILE;
  if (
    enabled !== 'true' ||
    !cert ||
    !key ||
    !isAbsolute(cert) ||
    !isAbsolute(key) ||
    env.NOT_SECURED === 'true' ||
    !env.FRONTEND_URL?.startsWith('https://')
  )
    throw new Error('Invalid Matrix API TLS configuration');
  try {
    const httpsOptions = { cert: readFileSync(cert), key: readFileSync(key) };
    createSecureContext(httpsOptions);
    return { httpsOptions };
  } catch {
    throw new Error('Matrix API TLS initialization failed');
  }
}
