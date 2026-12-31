import { Injectable, Module } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../database/prisma/prisma.service';
import { MatrixDevices, MatrixDevicesModule, type DeviceContext } from '../devices';
import { MatrixStorageModule } from '../storage';
import {
  assigned,
  budget,
  deny,
  digest,
  fields,
  find,
  identifier,
  latest,
  orderView,
  policy,
  type Body,
  type Order,
  type Tx,
} from './ledger';
import { authorize, renew, settle } from './relay';

@Injectable()
export class ModelOrders {
  constructor(private readonly db: PrismaService, private readonly devices: MatrixDevices) {}
  grant(actor: DeviceContext, body: Body) {
    return this.devices.withDevice(actor, async (tx) => {
      await policy(tx, actor.organizationId);
      return renew(tx, actor.workstationId, actor.sessionId, body);
    });
  }
  open(actor: DeviceContext, body: Body) {
    fields(body, ['businessKey', 'assignmentId', 'revision', 'operation', 'model', 'inputDigest']);
    const business = identifier(body.businessKey),
      assignment = identifier(body.assignmentId),
      revision = identifier(body.revision),
      operation = identifier(body.operation),
      model = identifier(body.model),
      input = digest(body.inputDigest);
    const org = actor.organizationId;
    return this.devices.withDevice(actor, async (tx) => {
      const p = await policy(tx, org);
      const uid = await assigned(tx, org, actor.workstationId, assignment);
      if (p.revision !== revision || p.operation !== operation || p.model !== model)
        deny(409, 'ORDER_CONFLICT');
      const [prior] = await tx.$queryRaw<
        Order[]
      >`SELECT * FROM "MatrixModelOrder" WHERE org=${org} AND business=${business}`;
      if (prior) {
        if (
          prior.assignment !== assignment ||
          prior.input !== input ||
          prior.revision !== revision ||
          prior.model !== model ||
          prior.operation !== operation ||
          prior.uid !== uid
        )
          deny(409, 'ORDER_CONFLICT');
        return orderView(prior);
      }
      // A transfer or a fresh request name must not reopen an unresolved
      // screening for the same creator, revision and canonical model input.
      const aliases = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM "MatrixModelOrder" WHERE org=${org} AND uid=${uid} AND revision=${revision} AND operation=${operation} AND input=${input} LIMIT 1`;
      if (aliases.length) deny(409, 'ORDER_CONFLICT');
      await budget(tx, p, p.ceiling);
      const [order] = await tx.$queryRaw<
        Order[]
      >`INSERT INTO "MatrixModelOrder" (id,org,business,assignment,uid,revision,operation,model,input,ceiling,held) VALUES (${randomUUID()},${org},${business},${assignment},${uid},${revision},${operation},${model},${input},${
        p.ceiling
      },${p.ceiling}) RETURNING *`;
      return orderView(order);
    });
  }
  lookup(actor: DeviceContext, id: string) {
    return this.devices.withDevice(actor, async (tx) => {
      const o = await find(tx, actor.organizationId, identifier(id));
      const current = await tx.matrixAssignment.findFirst({
        where: {
          organizationId: actor.organizationId,
          platform: 'douyin',
          creatorUid: o.uid,
          workstationId: actor.workstationId,
          releasedAt: null,
        },
      });
      if (!current) deny(409, 'ASSIGNMENT_CHANGED');
      const r = await latest(tx, o);
      return {
        ...orderView(o),
        model: r?.model ?? o.model,
        relayRequestId: r?.request ?? null,
        execution: 'UNKNOWN',
        billing: 'UNKNOWN',
        recoverable: false,
        ...(r?.receipt ?? {}),
        disputed: o.disputed,
      };
    });
  }
  // Trusted service only. Resolve the tenant by original order, never from a supplied tenant id.
  callback<T>(body: Body, work: (tx: Tx, org: string) => Promise<T>) {
    const id = identifier(body?.orderId);
    return this.db.$transaction(async (tx) => {
      const [p] = await tx.$queryRaw<
        { org: string }[]
      >`SELECT o.id org FROM "Organization" o JOIN "MatrixModelOrder" m ON o.id=m.org WHERE m.id=${id} AND o."deletedAt" IS NULL FOR UPDATE OF o`;
      if (!p) deny(404, 'NOT_FOUND');
      return work(tx, p.org);
    });
  }
  verify(token: string, signature: string, body: Body) {
    return this.callback(body, (tx, org) => authorize(tx, org, token, signature, body));
  }
  receipt(body: Body) {
    return this.callback(body, (tx, org) => settle(tx, org, body));
  }
}
@Module({
  imports: [MatrixStorageModule, MatrixDevicesModule],
  providers: [ModelOrders],
  exports: [ModelOrders],
})
export class MatrixPowerTokensModule {}
