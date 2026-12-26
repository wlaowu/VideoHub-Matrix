import 'source-map-support/register';
import * as dns from 'node:dns';
import { NestFactory } from '@nestjs/core';
import { getMatrixConfig } from '@gitroom/nestjs-libraries/matrix/config';
import { AppModule } from '@gitroom/orchestrator/app.module';

dns.setDefaultResultOrder('ipv4first');

async function bootstrap() {
  const { orchestratorPort: port } = getMatrixConfig();
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  await app.listen(port);
  console.log(`Orchestrator health check listening on port ${port}`);
}

bootstrap();
