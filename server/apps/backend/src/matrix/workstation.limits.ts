import { ExecutionContext, Inject, Injectable, HttpException } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { createHash } from 'node:crypto';
import { MatrixSessions } from '@gitroom/nestjs-libraries/matrix/session';
import { resolveWebSession } from './session.controller';
import { StationAdminController } from './workstation.admin';
import { CollectionAdminController } from './collection.admin';
import { CollectionController } from './collection.controller';
import { WorkstationController } from './workstation.controller';
import { DeviceAdapter, deny } from './workstation.adapter';

const groups: Record<string, [string, number]> = {
  heartbeat: ['heartbeat', 18],
  events: ['events', 12],
  logout: ['logout', 10],
  profile: ['profile', 30],
  sync: ['progress', 60],
  authorize: ['issue', 60],
  dispatch: ['dispatch', 60],
  claim: ['issue', 60],
  save: ['receipt', 120],
};
@Injectable()
export class MatrixIngressGuard extends ThrottlerGuard {
  @Inject(MatrixSessions) private readonly sessions: MatrixSessions;
  @Inject(DeviceAdapter) private readonly adapter: DeviceAdapter;
  async canActivate(ctx: ExecutionContext) {
    const controller = ctx.getClass();
    const http = ctx.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const count = async (key: string, limit: number) => {
      const id = createHash('sha256').update(key).digest('hex');
      const result = await this.storageService.increment(id, 60000, limit, 60000, 'workstation');
      if (result.isBlocked) {
        res.setHeader('Retry-After', String(Math.max(1, result.timeToBlockExpire)));
        deny(429, 'RATE_LIMITED');
      }
    };
    try {
      if (
        (controller === StationAdminController &&
          ctx.getHandler() === StationAdminController.prototype.list) ||
        controller === CollectionAdminController
      ) {
        const group = controller === CollectionAdminController ? 'admin-collection' : 'admin-list';
        const ip = req.socket.remoteAddress;
        if (!ip) deny(503, 'AUTH_UNAVAILABLE');
        // Protect the database before checking cookies, including invalid signatures.
        await count(ip + ':source:' + group, 3000);
        const actor = await resolveWebSession(req, this.sessions);
        if (
          actor &&
          !actor.mustChangePassword &&
          (actor.role === 'ADMIN' || actor.role === 'SUPERADMIN')
        ) {
          await count(JSON.stringify([group, actor.orgId, actor.id]), 90);
        } else {
          await count(ip + ':unverified:' + group, 90);
        }
        return true;
      }
      if (controller !== WorkstationController && controller !== CollectionController)
        return await super.canActivate(ctx);
      const ip = req.socket.remoteAddress;
      if (!ip) deny(503, 'AUTH_UNAVAILABLE');
      const name = ctx.getHandler().name;
      if (name === 'pair') {
        const operation = req.params.operation;
        const group =
          operation === 'apply' ? 'apply' : operation === 'status' ? 'pending' : 'proof';
        await count(ip + ':' + group, group === 'apply' ? 60 : 600);
        return true;
      }
      const [group, limit] = groups[name] ?? ['read', 120];
      // Neither forwarded headers nor identifiers supplied in a body select a device bucket.
      await count(ip + ':source:' + group, Math.max(3000, limit * 100));
      const proof = await this.adapter.identify(req);
      if (!proof?.workstationId) {
        await count(ip + ':anonymous', 90);
        deny(403, 'STATION_DENIED');
      }
      await count(JSON.stringify([proof.organizationId, proof.workstationId, group]), limit);
      return true;
    } catch (err) {
      if (err instanceof HttpException) {
        if (err.getStatus() === 429) {
          if (!res.hasHeader('Retry-After')) res.setHeader('Retry-After', '60');
          deny(429, 'RATE_LIMITED');
        }
        throw err;
      }
      deny(503, 'AUTH_UNAVAILABLE');
    }
  }
}
