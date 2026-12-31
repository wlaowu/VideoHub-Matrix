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
import { MatrixDiscovery, CollectionWorkspace } from '@gitroom/nestjs-libraries/matrix/collection';
import type { MatrixSession } from '@gitroom/nestjs-libraries/matrix/session';
import { AdminGuard } from './access.controller';
import { CurrentSession, SessionGuard, SessionWriteGuard } from './session.controller';
import { collectionMode } from './collection.provider';

@Controller('matrix/collection')
@UseGuards(SessionGuard, AdminGuard)
export class CollectionAdminController {
  constructor(
    private readonly view: CollectionWorkspace,
    private readonly discovery: MatrixDiscovery,
  ) {}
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
  @Get('resource-events')
  @Header('Cache-Control', 'private, no-store')
  resourceEvents(@CurrentSession() actor: MatrixSession, @Req() req: Request) {
    return this.discovery.admin(actor, collectionMode(req), 'resource-events', req.query);
  }
  @Get('resources')
  @Header('Cache-Control', 'private, no-store')
  resources(@CurrentSession() actor: MatrixSession, @Req() req: Request) {
    return this.discovery.admin(actor, collectionMode(req), 'resources', req.query);
  }
  @Get('discovery')
  discoveryView(@CurrentSession() actor: MatrixSession, @Req() req: Request) {
    return this.discovery.admin(actor, collectionMode(req), 'discovery', req.query);
  }
  @Post('strategy')
  @HttpCode(200)
  @UseGuards(SessionWriteGuard)
  strategyView(
    @CurrentSession() actor: MatrixSession,
    @Req() req: Request,
    @Body() body: Record<string, unknown>,
  ) {
    if (Object.keys(req.query).length) throw new BadRequestException();
    return this.discovery.admin(actor, collectionMode(req), 'strategy', body);
  }
  @Post('moderation')
  @HttpCode(200)
  @UseGuards(SessionWriteGuard)
  moderationView(
    @CurrentSession() actor: MatrixSession,
    @Req() req: Request,
    @Body() body: Record<string, unknown>,
  ) {
    if (Object.keys(req.query).length) throw new BadRequestException();
    return this.discovery.admin(actor, collectionMode(req), 'moderation', body);
  }
  @Get('issues')
  issuesView(@CurrentSession() actor: MatrixSession, @Req() req: Request) {
    return this.discovery.admin(actor, collectionMode(req), 'issues', req.query);
  }
}
