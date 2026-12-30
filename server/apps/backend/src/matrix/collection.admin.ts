import { Controller, Get, Req, UseGuards, Header } from '@nestjs/common';
import type { Request } from 'express';
import { CollectionWorkspace } from '@gitroom/nestjs-libraries/matrix/collection';
import type { MatrixSession } from '@gitroom/nestjs-libraries/matrix/session';
import { AdminGuard } from './access.controller';
import { CurrentSession, SessionGuard } from './session.controller';
import { collectionMode } from './collection.provider';

@Controller('matrix/collection')
@UseGuards(SessionGuard, AdminGuard)
export class CollectionAdminController {
  constructor(private readonly view: CollectionWorkspace) {}
  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@CurrentSession() actor: MatrixSession, @Req() req: Request) {
    return this.view.admin(actor, collectionMode(req));
  }
}
