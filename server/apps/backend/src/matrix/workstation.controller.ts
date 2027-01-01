import { StationEvents } from './workstation.events';
import { MatrixOrders, liveSnapshot } from '@gitroom/nestjs-libraries/matrix/collection';
import {
  Body,
  Controller,
  HttpCode,
  Post,
  Req,
  Get,
  Res,
  Param,
  Header,
  HttpException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { MatrixDevices, MatrixPairingService } from '@gitroom/nestjs-libraries/matrix/devices';
import { deny, DeviceAdapter, input } from './workstation.adapter';

@Controller('api/account/v1/workstations')
export class WorkstationController {
  constructor(
    private readonly orders: MatrixOrders,
    private readonly devices: MatrixDevices,
    private readonly adapter: DeviceAdapter,
    private readonly pairing: MatrixPairingService,
    private readonly stream: StationEvents,
  ) {}

  @Post('pairing/:operation')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async pair(
    @Param('operation') operation: Parameters<MatrixPairingService['handle']>[0],
    @Body() body: Record<string, unknown>,
  ) {
    if (!['apply', 'status', 'challenge', 'complete'].includes(operation))
      deny(400, 'INVALID_INPUT');
    try {
      return await this.pairing.handle(operation, body);
    } catch (err) {
      if (err instanceof HttpException) throw err;
      deny(503, 'AUTH_UNAVAILABLE');
    }
  }
  @Post('profile')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  profile(@Req() req: Request, @Body() body: Record<string, unknown>) {
    return this.adapter.run(req, (actor) => this.devices.profile(actor, body));
  }
  @Post('heartbeat')
  @HttpCode(200)
  heartbeat(@Req() req: Request, @Body() body: Record<string, unknown>) {
    return this.adapter.run(req, (actor) => {
      input(body, []);
      return this.devices.snapshot(actor, 'heartbeat', liveSnapshot);
    });
  }
  @Post('assignments')
  @HttpCode(200)
  assignments(@Req() req: Request, @Body() body: Record<string, unknown>) {
    return this.adapter.run(req, (actor) => {
      input(body, []);
      return this.devices.snapshot(actor, 'assignments', liveSnapshot);
    });
  }
  @Get('events')
  events(@Req() req: Request, @Res() res: Response) {
    return this.adapter.run(req, (actor) => {
      if (
        !req.headers.accept
          ?.split(',')
          .some((v) => v.trim().split(';')[0] === 'text/event-stream') ||
        Object.keys(req.query).length
      )
        deny(400, 'INVALID_INPUT');
      return this.stream.open(actor, res);
    });
  }

  @Post('register')
  @HttpCode(200)
  register(@Req() req: Request, @Body() body: Record<string, unknown>) {
    return this.adapter.run(
      req,
      async (actor) => {
        input(body, []);
        if (actor.tokenHash)
          return this.devices
            .sync(actor)
            .then(({ workstationId, sessionId }) => ({ version: 1, workstationId, sessionId }));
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
