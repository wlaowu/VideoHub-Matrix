import type { Type } from '@nestjs/common';
import { TemporalModule } from 'nestjs-temporal-core';
import { matrixRuntime } from '@gitroom/helpers/matrix/runtime';
import { getMatrixConfig } from '@gitroom/nestjs-libraries/matrix/config';

export function matrixTemporalModule(
  isWorker: boolean,
  workflowsPath?: string,
  activities?: Type<object>[],
) {
  // An empty activity filter enables discovery of every decorated provider.
  if (isWorker && (!workflowsPath || !activities?.length)) {
    throw new Error('Matrix worker requires a workflow entry and an activity list');
  }

  return TemporalModule.register({
    isGlobal: true,
    connection: getMatrixConfig().temporal,
    taskQueue: matrixRuntime.workflowQueue,
    allowConnectionFailure: false,
    logLevel: 'error',
    worker: isWorker ? { workflowsPath, activityClasses: activities, autoStart: true } : undefined,
  });
}
