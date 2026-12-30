import { Injectable, OnModuleDestroy } from '@nestjs/common';
import type { Response } from 'express';
import { MatrixDevices, type DeviceContext } from '@gitroom/nestjs-libraries/matrix/devices';
import { recoverySnapshot } from '@gitroom/nestjs-libraries/matrix/collection';
import { deny } from './workstation.adapter';
import { StreamLeases, type StreamLease } from './workstation.streams';

type Stream = { lease: StreamLease; actor: DeviceContext; res: Response; revision: bigint };
type Group = { streams: Map<string, Stream>; ticks: number; timer?: ReturnType<typeof setTimeout> };
@Injectable()
export class StationEvents implements OnModuleDestroy {
  private readonly leases = new StreamLeases();
  private readonly groups = new Map<string, Group>();
  constructor(private readonly devices: MatrixDevices) {}
  onModuleDestroy() {
    for (const group of this.groups.values()) {
      clearTimeout(group.timer);
      for (const { res } of group.streams.values()) res.end();
      group.streams.clear();
    }
    this.groups.clear();
    this.leases.close();
  }

  async open(actor: DeviceContext, res: Response) {
    if (res.destroyed) return;
    // Admission has already verified the bearer. Claim before taking the
    // initial snapshot so changes sent by the previous stream cannot be replayed.
    const lease = await this.leases.take(actor);
    if (res.destroyed) return this.leases.drop(lease);
    res.once('close', () => this.leases.drop(lease));
    let start;
    try {
      start = await this.devices.snapshot(actor, 'events', recoverySnapshot);
      const current = await this.leases.current([lease]);
      if (res.destroyed) return;
      if (!current.has(lease.owner)) deny(503, 'AUTH_UNAVAILABLE');
    } catch (error) {
      this.leases.drop(lease);
      throw error;
    }
    const { organizationId, sessionId } = actor;
    let group = this.groups.get(organizationId);
    if (!group) {
      group = { streams: new Map(), ticks: 0 };
      this.groups.set(organizationId, group);
      this.schedule(organizationId, group);
    }
    const entry = { lease, actor, res, revision: BigInt(start.revision) };
    const old = group.streams.get(sessionId);
    group.streams.set(sessionId, entry);
    old?.res.end();
    res.once('close', () => {
      if (group.streams.get(sessionId) !== entry) return;
      group.streams.delete(sessionId);
      if (!group.streams.size) {
        clearTimeout(group.timer);
        this.groups.delete(organizationId);
      }
    });
    res.set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    });
    res.write(': connected\n\n');
  }

  private schedule(org: string, group: Group) {
    group.timer = setTimeout(async () => {
      const batch = [...group.streams.values()];
      try {
        // Publish only once the transaction has committed. No overlapping timers.
        const versions = await this.devices.eventBatch(
          org,
          batch.map((s) => s.actor),
          recoverySnapshot,
        );
        // Perform the ownership check after the committed database read,
        // immediately before writing either metadata or a keepalive.
        const current = await this.leases.current(batch.map((stream) => stream.lease));
        group.ticks++;
        for (const stream of batch) {
          const { actor, res } = stream;
          if (group.streams.get(actor.sessionId) !== stream) continue;
          const next = versions.get(actor.sessionId);
          if (!next || !current.has(stream.lease.owner)) {
            res.end();
            continue;
          }
          if (next.revision > stream.revision) {
            const scope =
              next.eligibilityRevision > stream.revision ? 'eligibility' : 'assignments';
            stream.revision = next.revision;
            const data = JSON.stringify({ version: 1, revision: String(next.revision), scope });
            if (!res.write('event: change\ndata: ' + data + '\n\n')) res.end();
          } else if (group.ticks % 15 === 0 && !res.write(': keepalive\n\n')) res.end();
        }
      } catch {
        for (const { res } of batch) res.end();
      }
      if (group.streams.size) this.schedule(org, group);
    }, 1000);
  }
}
