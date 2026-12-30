import { Body, Controller, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  MatrixCreators,
  MatrixOrders,
  MatrixReceipts,
  SourceRecovery,
  SourceRateLimited,
} from '@gitroom/nestjs-libraries/matrix/collection';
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
  ) {}

  @Post('creators/lookup')
  @HttpCode(200)
  lookup(@Req() req: Request, @Body() body: Input) {
    return this.identity.run(req, (actor) => this.creators.lookup(actor, body));
  }
  @Post('creators/claim')
  @HttpCode(200)
  claim(@Req() req: Request, @Body() body: Input) {
    return this.identity.run(req, (actor) => this.creators.claim(actor, body));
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
          ? await this.identity.run(req, (actor) => this.recovery.authorize(actor, body))
          : await this.identity.run(req, (actor) => this.orders.authorize(actor, body));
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
    return this.identity.run(req, (actor) => this.orders.lookup(actor, id));
  }
  @Post('collection/receipts')
  @HttpCode(200)
  async save(@Req() req: Request, @Body() body: Input) {
    const result = await this.identity.run(req, (actor) => this.receipts.save(actor, body));
    if (typeof result.code === 'string') deny(409, result.code);
    return result;
  }
  @Get('collection/receipts/:id')
  confirmation(@Req() req: Request, @Param('id') id: string) {
    return this.identity.run(req, (actor) => this.receipts.lookup(actor, id));
  }
}
