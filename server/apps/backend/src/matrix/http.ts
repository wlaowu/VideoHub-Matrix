import {
  INestApplication,
  PayloadTooLargeException,
  ValidationPipe,
} from '@nestjs/common';
import { hasMoreArrayItemsThan } from '@gitroom/helpers/utils/array.items.limit';
import { inspectReceipt } from './receipt-input';
import compression from 'compression';
import express from 'express';
import cookieParser from 'cookie-parser';
import { getApiConfig } from '@gitroom/nestjs-libraries/matrix/config';

const COLLECTION_RECEIPTS_PATH = '/api/account/v1/collection/receipts';

export function configureApi(app: INestApplication) {
  const { origin } = getApiConfig();
  // Keep the general JSON ceiling at its existing 100 KiB while allowing a
  // collection receipt page to use the contract's 1 MiB byte limit. The
  // route-specific parser runs first and the generic parser skips consumed
  // requests, so unrelated routes keep their smaller protection.
  app.use(COLLECTION_RECEIPTS_PATH, express.json({ limit: '1mb', verify: inspectReceipt }));
  app.use('/api/account/v1/creators/imports', express.json({ limit: '1mb' }));
  app.use(express.json({ limit: '100kb' }));
  app.enableCors({
    origin,
    credentials: true,
    methods: ['GET', 'POST', 'HEAD'],
    allowedHeaders: ['Content-Type', 'showorg', 'X-Matrix-CSRF'],
    exposedHeaders: ['reload', 'logout', 'X-Matrix-Password-Required'],
  });
  // Capture arrival before guards or a transaction can wait past a retry deadline.
  app.use(
    '/api/account/v1/collection/requests',
    (req: express.Request, _res: express.Response, next: express.NextFunction) => {
      started.set(req, Date.now());
      next();
    },
  );
  app.use(cookieParser());
  app.use(compression());
  app.useGlobalPipes(
    {
      transform(value: unknown, metadata) {
        if (metadata.type === 'body' && hasMoreArrayItemsThan(value))
          throw new PayloadTooLargeException();
        return value;
      },
    },
    new ValidationPipe({ transform: true, whitelist: true })
  );
}

const started = new WeakMap<express.Request, number>();
export const lookupStarted = (req: express.Request) => started.get(req);
