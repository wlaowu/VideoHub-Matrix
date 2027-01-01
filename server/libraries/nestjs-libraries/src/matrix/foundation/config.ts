import { MatrixFoundationError, assertFoundationVersion } from './contracts';

export type FoundationSnapshot = {
  version: 1;
  revision: string;
  batchId: string;
  flags: Readonly<Record<string, boolean>>;
};

export function snapshot(input: Record<string, unknown>): FoundationSnapshot {
  assertFoundationVersion(input.version);
  if (
    typeof input.revision !== 'string' ||
    !input.revision ||
    typeof input.batchId !== 'string' ||
    !input.batchId
  )
    throw new MatrixFoundationError(400, 'INPUT', 'INVALID_CONFIG_SNAPSHOT');
  const flags = input.flags;
  if (
    !flags ||
    typeof flags !== 'object' ||
    Array.isArray(flags) ||
    Object.values(flags).some((v) => typeof v !== 'boolean')
  )
    throw new MatrixFoundationError(400, 'INPUT', 'INVALID_CONFIG_FLAGS');
  return {
    version: 1,
    revision: input.revision,
    batchId: input.batchId,
    flags: flags as Record<string, boolean>,
  };
}

export function assertSnapshot(expected: FoundationSnapshot, actual: Record<string, unknown>) {
  const current = snapshot({ ...actual, flags: actual.flags ?? {} });
  if (
    current.version !== expected.version ||
    current.revision !== expected.revision ||
    current.batchId !== expected.batchId
  )
    throw new MatrixFoundationError(409, 'POLICY', 'POLICY_CHANGED');
  return current;
}

export function featureEnabled(value: FoundationSnapshot, name: string) {
  return value.flags[name] === true;
}
