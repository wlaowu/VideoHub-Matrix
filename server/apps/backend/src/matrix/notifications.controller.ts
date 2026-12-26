import { Controller, Get, UseGuards } from '@nestjs/common';
import { MatrixNotifications } from '@gitroom/nestjs-libraries/matrix/notifications';
import type { MatrixSession } from '@gitroom/nestjs-libraries/matrix/session';
import { CurrentSession, SessionGuard } from './session.controller';

@Controller('/notifications')
@UseGuards(SessionGuard)
export class NotificationsController {
  constructor(private readonly notifications: MatrixNotifications) {}

  @Get()
  count(@CurrentSession() user: MatrixSession) {
    return this.notifications.count(user);
  }

  @Get('/list')
  latest(@CurrentSession() user: MatrixSession) {
    return this.notifications.latest(user);
  }
}
