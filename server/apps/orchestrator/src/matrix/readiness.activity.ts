import { Injectable } from '@nestjs/common';
import { Activity, ActivityMethod } from 'nestjs-temporal-core';
import { matrixRuntime } from '@gitroom/helpers/matrix/runtime';

@Injectable()
@Activity()
export class MatrixReadinessActivity {
  @ActivityMethod()
  async matrixReadiness() {
    return { protocolVersion: 1, providers: matrixRuntime.providers };
  }
}
