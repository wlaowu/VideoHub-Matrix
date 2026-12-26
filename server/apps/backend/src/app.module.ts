import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ThrottlerStorageRedisService } from '@nest-lab/throttler-storage-redis';
import { getApiConfig } from '@gitroom/nestjs-libraries/matrix/config';
import { matrixTemporalModule } from '@gitroom/nestjs-libraries/temporal/matrix.module';
import { MatrixApiModule } from './matrix/api.module';

@Module({
  imports: [
    MatrixApiModule,
    matrixTemporalModule(false),
    ThrottlerModule.forRootAsync({
      useFactory: () => ({
        throttlers: [{ ttl: 60000, limit: 90 }],
        storage: new ThrottlerStorageRedisService(getApiConfig().redisUrl, {
          keyPrefix: 'matrix:api:',
        }),
      }),
    }),
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
