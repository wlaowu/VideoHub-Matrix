import { Body, Controller, Get, HttpCode, Param, Post, Req, Res, Header } from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  MatrixCreators,
  MatrixDispatch,
  CollectionWorkspace,
  type Station,
  MatrixOrders,
  MatrixReceipts,
  SourceRecovery,
  SourceRateLimited,
} from '@gitroom/nestjs-libraries/matrix/collection';
import { collectionMode } from './collection.provider';
import { DeviceAdapter, deny } from './workstation.adapter';
type Input = Record<string, unknown>;

@Controller('api/account/v1')
export class CollectionController {
  constructor(
    private readonly identity: DeviceAdapter,
    private readonly creators: MatrixCreators,
    private readonly recovery: SourceRecovery,
    private readonly orders: MatrixOrders,
    private readonly receipts: MatrixReceipts,
    private readonly dispatches: MatrixDispatch,
    private readonly view: CollectionWorkspace,
  ) {}

  private run<T>(req: Request, work: (actor: Station) => Promise<T>) {
    return this.identity.run(req, (actor) => work({ ...actor, provider: collectionMode(req) }));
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
      const grant = await this.run(req, (actor) => this.dispatches.consume(actor, body));
      if (grant.provider !== collectionMode(req)) deny(409, 'POLICY_CHANGED');
      return {
        ...grant,
        apiKey: grant.provider === 'tikhub' ? process.env.MATRIX_TIKHUB_API_KEY : null,
      };
    } catch (error) {
      if (error instanceof SourceRateLimited)
        res.setHeader('Retry-After', String(error.retryAfterSeconds));
      throw error;
    }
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
          ? await this.run(req, (actor) => {
              if (actor.tokenHash) deny(409, 'DISPATCH_DENIED');
              return this.recovery.authorize(actor, body);
            })
          : await this.run(req, (actor) => this.orders.authorize(actor, body));
      if ('code' in result && result.code) deny(409, result.code);
      res.status('decision' in result && result.decision === 'GRANTED' ? 201 : 200);
      return result;
    } catch (error) {
      if (error instanceof SourceRateLimited)
        res.setHeader('Retry-After', String(error.retryAfterSeconds));
      throw error;
    }
  }
  @Get('collection/requests/:id')
  request(@Req() req: Request, @Param('id') id: string) {
    return this.run(req, (actor) => this.orders.lookup(actor, id));
  }
  @Post('collection/receipts')
  @HttpCode(200)
  async save(@Req() req: Request, @Body() body: Input) {
    const result = await this.run(req, (actor) => this.receipts.save(actor, body));
    if (typeof result.code === 'string') deny(409, result.code);
    return result;
  }
  @Get('collection/receipts/:id')
  confirmation(@Req() req: Request, @Param('id') id: string) {
    return this.run(req, (actor) => this.receipts.lookup(actor, id));
  }
}
