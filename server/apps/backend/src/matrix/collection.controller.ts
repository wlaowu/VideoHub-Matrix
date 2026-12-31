import { Body, Controller, Get, HttpCode, Param, Post, Req, Res, Header } from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  MatrixCreators,
  MatrixDiscovery,
  MatrixDispatch,
  CollectionWorkspace,
  type Station,
  MatrixOrders,
  MatrixReceipts,
  SourceRecovery,
  SourceRateLimited,
} from '@gitroom/nestjs-libraries/matrix/collection';
import { receiptIssues } from './receipt-input';
import { lookupStarted } from './http';
import { collectionMode } from './collection.provider';
import { DeviceAdapter, deny } from './workstation.adapter';
type Input = Record<string, unknown>;

@Controller('api/account/v1')
export class CollectionController {
  constructor(
    private readonly identity: DeviceAdapter,
    private readonly creators: MatrixCreators,
    private readonly discovery: MatrixDiscovery,
    private readonly recovery: SourceRecovery,
    private readonly orders: MatrixOrders,
    private readonly receipts: MatrixReceipts,
    private readonly dispatches: MatrixDispatch,
    private readonly view: CollectionWorkspace,
  ) {}

  private run<T>(req: Request, work: (actor: Station) => Promise<T>) {
    return this.identity.run(req, (actor) => work({ ...actor, provider: collectionMode(req) }));
  }
  @Get('collection/availability')
  @Header('Cache-Control', 'private, no-store')
  availability(@Req() req: Request) {
    return this.run(req, (actor) => this.view.availability(actor));
  }
  @Get('collection/workspace')
  @Header('Cache-Control', 'private, no-store')
  workspace(@Req() req: Request) {
    return this.run(req, (actor) => this.view.station(actor));
  }
  @Post('collection/dispatch')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async dispatch(
    @Req() req: Request,
    @Body() body: Input,
    @Res({ passthrough: true }) res: Response,
  ) {
    try {
      const credential =
        collectionMode(req) === 'tikhub' ? process.env.MATRIX_TIKHUB_API_KEY : null;
      const grant = await this.run(req, (actor) => this.dispatches.consume(actor, body));
      if (
        grant.provider !== collectionMode(req) ||
        (grant.provider === 'tikhub' && credential !== process.env.MATRIX_TIKHUB_API_KEY)
      )
        deny(409, 'POLICY_CHANGED');
      return {
        ...grant,
        apiKey: grant.provider === 'tikhub' ? credential : null,
      };
    } catch (error) {
      if (error instanceof SourceRateLimited) {
        res.setHeader('Retry-After', String(error.retryAfterSeconds));
        res.setHeader('X-RateLimit-Scope', error.scope);
      }
      throw error;
    }
  }
  @Get('creators/directory')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  directory(@Req() req: Request) {
    return this.run(req, (s) => this.discovery.directory(s, req.query));
  }
  @Get('creators/detail')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  detail(@Req() req: Request) {
    return this.run(req, (s) => this.discovery.detail(s, req.query));
  }
  @Post('creators/assessment')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  assessment(@Req() req: Request, @Body() body: Input) {
    return this.run(req, (s) => this.discovery.assessment(s, body));
  }
  @Post('creators/focus')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  focus(@Req() req: Request, @Body() body: Input) {
    return this.run(req, (s) => this.discovery.focus(s, body));
  }
  @Post('creators/next')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  next(@Req() req: Request, @Body() body: Input) {
    return this.run(req, (s) => this.discovery.next(s, body));
  }
  @Post('creators/release')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  release(@Req() req: Request, @Body() body: Input) {
    return this.run(req, (s) => this.discovery.release(s, body));
  }
  @Get('creators/policy')
  @Header('Cache-Control', 'no-store')
  policy(@Req() req: Request) {
    return this.run(req, (s) => this.discovery.settings(s));
  }
  @Post('creators/imports')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  import(@Req() req: Request, @Body() body: Input) {
    return this.run(req, (s) => this.discovery.import(s, body));
  }
  @Post('creators/confirm')
  @HttpCode(200)
  confirm(@Req() req: Request, @Body() body: Input) {
    return this.run(req, (s) => this.discovery.confirm(s, body));
  }
  @Post('creators/lookup')
  @HttpCode(200)
  lookup(@Req() req: Request, @Body() body: Input) {
    return this.run(req, (actor) => this.creators.lookup(actor, body));
  }
  @Post('creators/claim')
  @HttpCode(200)
  claim(@Req() req: Request, @Body() body: Input) {
    return this.run(req, (actor) => this.creators.claim(actor, body));
  }
  @Post('collection/authorize')
  async authorize(
    @Req() req: Request,
    @Body() body: Input,
    @Res({ passthrough: true }) res: Response,
  ) {
    try {
      const result =
        body?.reason !== undefined
          ? await this.run(req, (actor) => this.recovery.authorize(actor, body))
          : await this.run(req, (actor) => this.orders.authorize(actor, body));
      if ('code' in result && result.code) deny(409, result.code);
      res.status('decision' in result && result.decision === 'GRANTED' ? 201 : 200);
      return result;
    } catch (error) {
      if (error instanceof SourceRateLimited) {
        res.setHeader('Retry-After', String(error.retryAfterSeconds));
        res.setHeader('X-RateLimit-Scope', error.scope);
      }
      throw error;
    }
  }
  @Get('collection/requests/:id')
  @Header('Cache-Control', 'private, no-store')
  request(@Req() req: Request, @Param('id') id: string) {
    return this.run(req, async (actor) =>
      actor.tokenHash
        ? this.recovery.lookup(actor, id, lookupStarted(req))
        : this.orders.lookup(actor, id),
    );
  }
  @Post('collection/receipts')
  @HttpCode(200)
  async save(@Req() req: Request, @Body() body: Input) {
    const result = await this.run(req, (actor) =>
      this.receipts.save(actor, body, receiptIssues(req)),
    );
    if (typeof result.code === 'string') deny(409, result.code);
    return result;
  }
  @Get('collection/receipts/:id')
  confirmation(@Req() req: Request, @Param('id') id: string) {
    return this.run(req, (actor) => this.receipts.lookup(actor, id));
  }
}
