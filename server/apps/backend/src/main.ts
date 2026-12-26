import { NestFactory } from '@nestjs/core';
import { getApiConfig } from '@gitroom/nestjs-libraries/matrix/config';
import { AppModule } from './app.module';
import { configureApi } from './matrix/http';

process.env.TZ = 'UTC';

async function start() {
  const { port } = getApiConfig();
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  configureApi(app);
  await app.listen(port);
}

void start();
