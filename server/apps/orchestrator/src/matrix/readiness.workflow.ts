import { proxyActivities } from '@temporalio/workflow';
import type { MatrixReadinessActivity } from './readiness.activity';

// Inherit the workflow's task queue so the probe checks the same worker pool.
const { matrixReadiness } = proxyActivities<MatrixReadinessActivity>({
  scheduleToCloseTimeout: '10s',
  retry: { maximumAttempts: 1 },
});

export async function matrixReadinessWorkflow() {
  return matrixReadiness();
}
