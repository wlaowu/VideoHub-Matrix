import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  UseGuards,
  Header,
} from '@nestjs/common';
import type { Request } from 'express';
import { CollectionWorkspace } from '@gitroom/nestjs-libraries/matrix/collection';
import type { MatrixSession } from '@gitroom/nestjs-libraries/matrix/session';
import { AdminGuard } from './access.controller';
import { CurrentSession, SessionGuard, SessionWriteGuard } from './session.controller';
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
  @Get('history')
  history(@CurrentSession() actor: MatrixSession, @Req() req: Request) {
    return this.view.page(actor, collectionMode(req), 'history', req.query);
  }
  @Get('creators')
  creators(@CurrentSession() actor: MatrixSession, @Req() req: Request) {
    return this.view.page(actor, collectionMode(req), 'creators', req.query);
  }
  @Get('works')
  works(@CurrentSession() actor: MatrixSession, @Req() req: Request) {
    return this.view.page(actor, collectionMode(req), 'works', req.query);
  }
  @Post('settings')
  @HttpCode(200)
  @UseGuards(SessionWriteGuard)
  save(
    @CurrentSession() actor: MatrixSession,
    @Req() req: Request,
    @Body() body: Record<string, unknown>,
  ) {
    if (Object.keys(req.query).length) throw new BadRequestException();
    return this.view.save(actor, collectionMode(req), body);
  }
}
