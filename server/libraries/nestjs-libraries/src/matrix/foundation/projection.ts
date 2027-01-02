export type ExecutionEvent = {
  version: 1;
  kind: 'ORDER' | 'PAGE' | 'ERROR' | 'EVIDENCE';
  organizationId: string;
  workstationId: string;
  requestId: string;
  orderId: string;
  executionId: string;
  endpoint: string;
  at: number;
  fault: string | null;
  estimatedUsdMicros: string | null;
  actualUsdMicros: string | null;
};

type Receipt = { createdAt: Date; outcome?: string; error?: string; code?: string };
type Attempt = {
  organizationId: string;
  workstationId: string;
  requestId: string;
  orderId: string;
  executionId: string;
  endpoint: string;
  state: string;
  createdAt: Date;
  estimate?: bigint | null;
  actual?: bigint | null;
  receipts?: Receipt[];
};

export function projectExecutionEvent(row: Attempt): ExecutionEvent {
  const receipt = [...(row.receipts ?? [])].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
  )[0];
  const fault = receipt?.code ?? receipt?.error ?? null;
  const kind =
    fault || ['REVIEW', 'TIMEOUT_UNKNOWN', 'EMPTY_PAGE'].includes(row.state)
      ? 'ERROR'
      : row.state === 'PAGE'
      ? 'PAGE'
      : receipt?.outcome === 'UNKNOWN'
      ? 'EVIDENCE'
      : 'ORDER';
  return {
    version: 1,
    kind,
    organizationId: row.organizationId,
    workstationId: row.workstationId,
    requestId: row.requestId,
    orderId: row.orderId,
    executionId: row.executionId,
    endpoint: row.endpoint,
    at: row.createdAt.getTime(),
    fault,
    estimatedUsdMicros: row.estimate == null ? null : row.estimate.toString(),
    actualUsdMicros: row.actual == null ? null : row.actual.toString(),
  };
}

export function projectExecutionHistory(rows: Attempt[]) {
  return rows
    .map(projectExecutionEvent)
    .sort((a, b) => b.at - a.at || a.executionId.localeCompare(b.executionId));
}
