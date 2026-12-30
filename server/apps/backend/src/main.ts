import { NestFactory } from '@nestjs/core';
import { getApiConfig } from '@gitroom/nestjs-libraries/matrix/config';
import { AppModule } from './app.module';
import { apiTransport } from './matrix/tls';
import { configureApi } from './matrix/http';

process.env.TZ = 'UTC';

async function start() {
  const { port } = getApiConfig();
  const app = await NestFactory.create(AppModule, apiTransport());
  app.enableShutdownHooks();
  configureApi(app);
  await app.listen(port);
}

void start();
