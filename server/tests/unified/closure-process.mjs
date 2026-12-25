// Independent service process. Relay requests cross IPC so tests can pause the
// response after the upstream business operation and kill the writer at that point.
import { once } from 'node:events';
import { createDatabase } from '../../src/db/client.ts';
import { PowerFailure } from '../../src/infra/powertokens.ts';
import { handleFinance } from '../../src/modules/youtube/finance.ts';

const [command] = await once(process, 'message');
const { db, pool } = createDatabase(command.url);
const power = {
  invalidateWallet() {},
  async memberStatus(member, key) {
    return this.request('status', { key_id: key, external_user_id: member });
  },
  async request(action, ...args) {
    process.send({ action, args });
    const [reply] = await once(process, 'message');
    if (reply.error) throw new PowerFailure(reply.error.status, reply.error.code);
    return reply.value;
  },
};
try {
  const result = await handleFinance(
    { db, power, pointsPerYuan: '10' },
    'POST',
    new URL(command.path, 'http://localhost'),
    command.body,
  );
  process.send({ result });
} finally {
  await pool.end();
  process.disconnect();
}
