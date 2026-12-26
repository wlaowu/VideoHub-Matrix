import { Module } from '@nestjs/common';
import { matrixTemporalModule } from '@gitroom/nestjs-libraries/temporal/matrix.module';
import { HealthController } from '@gitroom/orchestrator/health.controller';
import { MatrixReadinessActivity } from './matrix/readiness.activity';

const activities = [MatrixReadinessActivity];

@Module({
  imports: [matrixTemporalModule(true, require.resolve('./matrix/readiness.workflow'), activities)],
  controllers: [HealthController],
  providers: activities,
})
export class AppModule {}
