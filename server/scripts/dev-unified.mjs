import { startService } from '../src/service.ts';
import { attachDevWeb } from './dev-web.mjs';
import { loadDevResourceProxy } from './dev-resource-proxy.mjs';

const localTestMail = process.argv.includes('--local-test-mail');
if (localTestMail) {
  const database = URL.parse(process.env.DATABASE_URL ?? '');
  if (
    process.env.NODE_ENV === 'production' ||
    !database ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(database.hostname) ||
    database.searchParams.has('host')
  )
    throw new Error('TEST_MAIL_REQUIRES_LOCAL_DEVELOPMENT_DATABASE');
}
loadDevResourceProxy(process.env, new URL('../.data/dev.env', import.meta.url));
const mailer = localTestMail ? { createCode: () => '888888', async sendCode() {} } : undefined;
await startService(attachDevWeb, mailer);
