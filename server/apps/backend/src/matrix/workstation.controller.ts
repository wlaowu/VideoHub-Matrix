import { MatrixOrders } from '@gitroom/nestjs-libraries/matrix/collection';
import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { MatrixDevices } from '@gitroom/nestjs-libraries/matrix/devices';
import { deny, DeviceAdapter, input } from './workstation.adapter';

@Controller('api/account/v1/workstations')
export class WorkstationController {
  constructor(
    private readonly orders: MatrixOrders,
    private readonly devices: MatrixDevices,
    private readonly adapter: DeviceAdapter,
  ) {}

  @Post('register')
  @HttpCode(200)
  register(@Req() req: Request, @Body() body: Record<string, unknown>) {
    return this.adapter.run(
      req,
      async (actor) => {
        input(body, []);
        const { workstationId, sessionId } = await this.devices.register(
          actor.organizationId,
          actor.identityRef,
        );
        return { version: 1, workstationId, sessionId };
      },
      true,
    );
  }

  @Post('sync')
  @HttpCode(200)
  sync(@Req() req: Request, @Body() body: Record<string, unknown>) {
    return this.adapter.run(req, async (actor) => {
      input(body, ['assignmentId', 'recovery']);
      if (body.recovery !== undefined) {
        if (body.recovery !== true || body.assignmentId !== undefined) deny(400, 'INVALID_INPUT');
        return { version: 1, ...(await this.orders.heartbeat(actor)) };
      }
      const id = body.assignmentId;
      if (id !== undefined && (typeof id !== 'string' || !id.trim() || id.length > 256))
        deny(400, 'INVALID_INPUT');
      return { version: 1, ...(await this.devices.sync(actor, id as string | undefined)) };
    });
  }

  @Post('logout')
  @HttpCode(200)
  logout(@Req() req: Request, @Body() body: Record<string, unknown>) {
    return this.adapter.run(req, async (actor) => {
      input(body, []);
      await this.devices.logoutDevice(actor);
      return { version: 1, result: 'LOGGED_OUT' };
    });
  }
}
