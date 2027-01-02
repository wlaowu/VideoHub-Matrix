import { createHash, randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { getApiConfig } from '@gitroom/nestjs-libraries/matrix/config';
import type { DeviceContext } from '@gitroom/nestjs-libraries/matrix/devices';

export type StreamLease = { key: string; owner: string };
const ttl = 15_000;

// Never renew a missing lease. A paused or superseded process cannot reclaim
// the connection, even if it wakes after its successor has already left.
const renew = `
if redis.call('GET',KEYS[1]) ~= ARGV[1] then return 0 end
return redis.call('PEXPIRE',KEYS[1],ARGV[2])`;
const release = `
if redis.call('GET',KEYS[1]) ~= ARGV[1] then return 0 end
return redis.call('DEL',KEYS[1])`;

export class StreamLeases {
  private client?: Redis;

  async take(actor: DeviceContext): Promise<StreamLease> {
    if (!this.client || this.client.status === 'end') {
      this.client = new Redis(getApiConfig().redisUrl, {
        lazyConnect: true,
        maxRetriesPerRequest: 0,
        retryStrategy: () => null,
        autoResendUnfulfilledCommands: false,
        connectTimeout: 800,
        commandTimeout: 900,
      });
      this.client.on('error', () => {
        /* Do not emit connection details. */
      });
    }
    const digest = createHash('sha256')
      .update(JSON.stringify([actor.organizationId, actor.workstationId, actor.sessionId]))
      .digest('hex');
    const key = 'matrix:station:stream:' + digest;
    const owner = randomUUID();
    await this.client.set(key, owner, 'PX', ttl);
    return { key, owner };
  }

  async current(leases: StreamLease[]) {
    const pipeline = this.client?.pipeline();
    if (!pipeline) return new Set<string>();
    for (const { key, owner } of leases) pipeline.eval(renew, 1, key, owner, ttl);
    const replies = await pipeline.exec();
    const current = new Set<string>();
    replies?.forEach(([error, result], index) => {
      if (!error && result === 1) current.add(leases[index].owner);
    });
    return current;
  }

  drop({ key, owner }: StreamLease) {
    // Expiration also covers abrupt process exits and Redis outages.
    void this.client?.eval(release, 1, key, owner).catch(() => {});
  }

  close() {
    this.client?.disconnect();
    this.client = undefined;
  }
}
