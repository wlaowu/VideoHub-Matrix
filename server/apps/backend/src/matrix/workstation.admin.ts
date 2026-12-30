import {
  Body,
  Controller,
  Get,
  Post,
  HttpCode,
  Param,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import { MatrixDevices } from '@gitroom/nestjs-libraries/matrix/devices';
import type { MatrixSession } from '@gitroom/nestjs-libraries/matrix/session';
import { AdminGuard } from './access.controller';
import { CurrentSession, SessionGuard, SessionWriteGuard } from './session.controller';

@Controller('matrix/workstations')
@UseGuards(SessionGuard, AdminGuard)
export class StationAdminController {
  constructor(private readonly devices: MatrixDevices) {}
  @Get()
  list(@CurrentSession() actor: MatrixSession) {
    return this.devices.overview(actor);
  }
  @Post(':action')
  @HttpCode(200)
  @UseGuards(SessionWriteGuard)
  change(
    @CurrentSession() actor: MatrixSession,
    @Param('action') action: Parameters<MatrixDevices['manage']>[1],
    @Body() body: Record<string, unknown>,
  ) {
    if (!['approve', 'reject', 'disable', 'enable', 'unbind', 'transfer'].includes(action))
      throw new BadRequestException();
    return this.devices.manage(actor, action, body);
  }
}
