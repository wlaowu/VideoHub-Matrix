import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpException,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import type { TLSSocket } from 'node:tls';
import { ModelOrders } from '@gitroom/nestjs-libraries/matrix/powertokens';
import { DeviceAdapter, deny } from './workstation.adapter';

type Input = Record<string, unknown>;
function enabled(req: Request) {
  const env = process.env;
  const local = (v: string) =>
    ['localhost', '127.0.0.1', '::1', '[::1]', '::ffff:127.0.0.1'].includes(v);
  const mock =
    env.MATRIX_POWERTOKENS_MODE === 'mock' &&
    env.NODE_ENV !== 'production' &&
    local(req.socket.localAddress) &&
    local(req.socket.remoteAddress) &&
    [env.FRONTEND_URL, env.DATABASE_URL, env.REDIS_URL].every(
      (url) => url && URL.canParse(url) && local(new URL(url).hostname),
    );
  const secure =
    env.MATRIX_POWERTOKENS_MODE === 'relay' &&
    env.NODE_ENV === 'production' &&
    env.NOT_SECURED !== 'true' &&
    (req.socket as TLSSocket).encrypted === true &&
    env.FRONTEND_URL?.startsWith('https://');
  const key = env.MATRIX_POWERTOKENS_SERVICE_KEY;
  if (
    !(mock || secure) ||
    !key ||
    !/^\S{32,256}$/.test(key) ||
    key === env.MATRIX_TIKHUB_API_KEY ||
    key === env.JWT_SECRET
  )
    deny(403, 'PROVIDER_DISABLED');
  return key;
}
@Controller('api/account/v1/powertokens')
export class ModelController {
  constructor(private readonly device: DeviceAdapter, private readonly orders: ModelOrders) {}
  @Post('grant')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  grant(@Req() req: Request, @Body() body: Input) {
    enabled(req);
    return this.device.run(req, (a) => this.orders.grant(a, body));
  }
  @Post('orders')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  order(@Req() req: Request, @Body() body: Input) {
    enabled(req);
    return this.device.run(req, (a) => this.orders.open(a, body));
  }
  @Get('orders/:id')
  @Header('Cache-Control', 'no-store')
  lookup(@Req() req: Request, @Param('id') id: string) {
    enabled(req);
    return this.device.run(req, (a) => this.orders.lookup(a, id));
  }
}
@Controller('matrix/powertokens')
export class RelayController {
  constructor(private readonly orders: ModelOrders) {}
  private async service<T>(req: Request, work: () => Promise<T>) {
    const expected = Buffer.from('Bearer ' + enabled(req));
    const auth = Buffer.from(req.headers.authorization ?? '');
    if (auth.length !== expected.length || !timingSafeEqual(auth, expected))
      deny(403, 'SERVICE_DENIED');
    try {
      return await work();
    } catch (e) {
      if (e instanceof HttpException) throw e;
      deny(503, 'AUTH_UNAVAILABLE');
    }
  }
  @Post('verify')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  verify(@Req() req: Request, @Body() body: Input) {
    return this.service(req, () =>
      this.orders.verify(
        req.get('x-matrix-model-token') ?? '',
        req.get('x-matrix-device-proof') ?? '',
        body,
      ),
    );
  }
  @Post('receipts')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async receipt(@Req() req: Request, @Body() body: Input) {
    const result = await this.service(req, () => this.orders.receipt(body));
    if ('code' in result) deny(409, result.code);
    return result;
  }
}
