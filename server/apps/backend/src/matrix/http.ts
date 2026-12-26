import { INestApplication, PayloadTooLargeException, ValidationPipe } from '@nestjs/common';
import { hasMoreArrayItemsThan } from '@gitroom/helpers/utils/array.items.limit';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import { getApiConfig } from '@gitroom/nestjs-libraries/matrix/config';

export function configureApi(app: INestApplication) {
  const { origin } = getApiConfig();
  app.enableCors({
    origin,
    credentials: true,
    methods: ['GET', 'POST', 'HEAD'],
    allowedHeaders: ['Content-Type', 'showorg', 'X-Matrix-CSRF'],
    exposedHeaders: ['reload', 'logout', 'X-Matrix-Password-Required'],
  });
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
    new ValidationPipe({ transform: true, whitelist: true }),
  );
}
