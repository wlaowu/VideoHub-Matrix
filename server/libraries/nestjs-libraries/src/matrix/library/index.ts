import type { S3Client } from '@aws-sdk/client-s3';
import { privateBucket } from './r2';
import { isDeepStrictEqual } from 'node:util';

// The event carries only a receipt reference. All file and authorization facts
// are reloaded from the authoritative library under its write lock.
export type ReceiptRef = Readonly<{ matrixId: string; dramaId: string; receiptId: string }>;
export type ObjectIdentity = Readonly<{
  id: string;
  ownerManifestId: string;
  kind: 'video' | 'cover';
  bucket: string;
  key: string;
  bytes: number;
  sha256: string;
  etag: string;
}>;
export type CleanupIntent = Readonly<{
  receipt: ReceiptRef;
  manifestId: string;
  object: ObjectIdentity;
  state: 'deleting' | 'removed';
}>;
export type CleanupSnapshot = Readonly<{
  receipt:
    | (ReceiptRef & {
        manifestId: string;
        version: number;
        current: boolean;
        state: 'admitted' | 'pending';
        videoKey: string;
        coverKey: string;
        bucket: string;
      })
    | null;
  old: {
    matrixId: string;
    dramaId: string;
    manifestId: string;
    version: number;
    // The verified successor in this supplement chain (including skipped versions).
    supersededBy: string;
    reason: 'supplement' | 'other';
    // Null requires authoritative absence, not a missing client acknowledgement.
    receiptId: string | null;
  };
  object: ObjectIdentity;
  verified: boolean;
  sealed: boolean;
  references: number;
  pending: number;
  retained: boolean;
  intent: CleanupIntent | null;
}>;
export interface CleanupLedger {
  candidates(ref: ReceiptRef): Promise<string[]>;
  // Lock receipt, manifest, object and its claims. Persist changes before
  // returning. Enforce global (bucket,key) uniqueness. From 'deleting' onward
  // forbid new references, late admission, writes and key reuse.
  locked<T>(
    ref: ReceiptRef,
    id: string,
    decide: (snapshot: CleanupSnapshot | null, save: (intent: CleanupIntent) => void) => T,
  ): Promise<T>;
}
export interface CleanupBucket {
  readonly name: string;
  inspect(object: ObjectIdentity): Promise<'same' | 'missing' | 'changed' | 'unknown'>;
  remove(object: ObjectIdentity): Promise<void>;
}
type Outcome = 'kept' | 'pending' | 'removed';
type Reason =
  | 'ambiguous_key'
  | 'reused'
  | 'already_admitted'
  | 'awaiting_receipt'
  | 'not_eligible'
  | 'referenced'
  | 'unresolved'
  | 'retained'
  | 'changed'
  | 'unknown'
  | 'missing'
  | 'intent_mismatch'
  | 'verifying_delete'
  | 'confirmed_missing';
type Result = { outcome: Outcome; reason: Reason };
type Operation = Result & { id: string };

function validId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.trim() === value;
}

function safeKey(value: string) {
  return (
    validId(value) &&
    !/[\\\u0000-\u001f\u007f]/u.test(value) &&
    value.split('/').every((part) => !!part && part !== '.' && part !== '..')
  );
}

function eligible(
  row: CleanupSnapshot | null,
  ref: ReceiptRef,
  id: string,
  bucket: string,
): row is CleanupSnapshot {
  if (!row?.receipt || !row.old || !row.object) return false;
  const { receipt, old, object } = row;
  if (
    receipt.state !== 'admitted' ||
    receipt.current !== true ||
    receipt.receiptId !== ref.receiptId ||
    receipt.matrixId !== ref.matrixId ||
    receipt.dramaId !== ref.dramaId ||
    !validId(receipt.manifestId) ||
    receipt.bucket !== bucket ||
    !safeKey(receipt.videoKey) ||
    !safeKey(receipt.coverKey) ||
    receipt.videoKey === receipt.coverKey
  )
    return false;
  if (
    old.matrixId !== ref.matrixId ||
    old.dramaId !== ref.dramaId ||
    !validId(old.manifestId) ||
    old.manifestId === receipt.manifestId ||
    old.supersededBy !== receipt.manifestId ||
    old.reason !== 'supplement' ||
    old.receiptId !== null ||
    !Number.isSafeInteger(old.version) ||
    !Number.isSafeInteger(receipt.version) ||
    old.version < 1 ||
    old.version >= receipt.version
  )
    return false;
  return (
    object.id === id &&
    object.ownerManifestId === old.manifestId &&
    object.bucket === bucket &&
    (object.kind === 'video' || object.kind === 'cover') &&
    safeKey(object.key) &&
    object.key !== receipt.videoKey &&
    object.key !== receipt.coverKey &&
    typeof object.etag === 'string' &&
    /^"[0-9a-f]{32}(?:-[1-9][0-9]*)?"$/i.test(object.etag) &&
    typeof object.sha256 === 'string' &&
    /^[0-9a-f]{64}$/.test(object.sha256) &&
    Number.isSafeInteger(object.bytes) &&
    object.bytes > 0 &&
    row.verified === true &&
    row.sealed === true &&
    row.retained === false &&
    row.references === 0 &&
    row.pending === 0
  );
}

async function inspect(bucket: CleanupBucket, object: ObjectIdentity) {
  try {
    return await bucket.inspect(object);
  } catch {
    // A timeout or denied request is not proof that an object is missing.
    return 'unknown';
  }
}

function kept(row: CleanupSnapshot | null): Result {
  if (row?.old && validId(row.old.receiptId))
    return { outcome: 'kept', reason: 'already_admitted' };
  if (!row?.receipt || row.receipt.state !== 'admitted')
    return { outcome: 'kept', reason: 'awaiting_receipt' };
  if (
    row.object &&
    row.object.bucket === row.receipt.bucket &&
    (row.object.key === row.receipt.videoKey || row.object.key === row.receipt.coverKey)
  )
    return { outcome: 'kept', reason: 'reused' };
  if (row?.retained === true) return { outcome: 'kept', reason: 'retained' };
  if (row && row.references > 0) return { outcome: 'kept', reason: 'referenced' };
  if (row && row.pending > 0) return { outcome: 'pending', reason: 'unresolved' };
  return { outcome: 'kept', reason: 'not_eligible' };
}

const removed: Result = { outcome: 'removed', reason: 'confirmed_missing' };
const verifying: Result = { outcome: 'pending', reason: 'verifying_delete' };
const changed: Result = { outcome: 'pending', reason: 'changed' };

async function cleanOne(
  ref: ReceiptRef,
  id: string,
  snapshot: CleanupSnapshot | null,
  ledger: CleanupLedger,
  bucket: CleanupBucket,
): Promise<Result> {
  if (!eligible(snapshot, ref, id, bucket.name)) return kept(snapshot);
  const { object, intent } = snapshot;
  const claim: CleanupIntent = {
    receipt: ref,
    manifestId: snapshot.old.supersededBy,
    object,
    state: 'deleting',
  };
  const done: CleanupIntent = { ...claim, state: 'removed' };
  if (isDeepStrictEqual(intent, done)) return removed;
  if (intent !== null && !isDeepStrictEqual(intent, claim))
    return { outcome: 'kept', reason: 'intent_mismatch' };

  if (intent === null) {
    const state = await inspect(bucket, object);
    if (state !== 'same')
      return { outcome: state === 'unknown' ? 'pending' : 'kept', reason: state };
    // Compare the full snapshot, not just the key or version. The commit
    // also fences future changes. No transaction spans an R2 request.
    const acquired = await ledger.locked(ref, id, (row, save) => {
      if (!isDeepStrictEqual(row, snapshot)) return false;
      save(claim);
      return true;
    });
    if (!acquired) return changed;
    // The fence must be durable before this final identity check. If a
    // concurrent writer slipped in before commit, keep the disputed object.
    const sealed = await inspect(bucket, object);
    if (sealed !== 'same') return sealed === 'unknown' ? verifying : changed;
    const ready = await ledger.locked(ref, id, (row) =>
      isDeepStrictEqual(row, { ...snapshot, intent: claim }),
    );
    if (!ready) return changed;

    try {
      await bucket.remove(object);
    } catch {
      // A missing acknowledgement is ambiguous; always inspect below.
    }
  }
  // Also the recovery path. Never re-send an ambiguous delete.
  if ((await inspect(bucket, object)) !== 'missing') return verifying;
  return ledger.locked<Result>(ref, id, (row, save) => {
    if (!eligible(row, ref, id, bucket.name) || !isDeepStrictEqual(row.object, object))
      return changed;
    if (isDeepStrictEqual(row.intent, done)) return removed;
    if (!isDeepStrictEqual(row.intent, claim)) return changed;
    save(done);
    return removed;
  });
}

// Called only after the new library receipt commits. A replay reconciles
// unfinished intents, including after the worker has restarted.
export async function afterLibraryReceipt(
  ref: ReceiptRef,
  ledger: CleanupLedger,
  bucket: CleanupBucket,
): Promise<Operation[]> {
  if (
    !validId(ref?.matrixId) ||
    !validId(ref.dramaId) ||
    !validId(ref.receiptId) ||
    !validId(bucket.name)
  )
    return [];
  const receipt = { matrixId: ref.matrixId, dramaId: ref.dramaId, receiptId: ref.receiptId };
  const batch = new Map<string, CleanupSnapshot | null>();
  const keys = new Set<string>();
  const ambiguous = new Set<string>();
  for (const id of new Set(await ledger.candidates(receipt))) {
    if (!validId(id)) continue;
    const row = await ledger.locked(receipt, id, (value) => structuredClone(value));
    batch.set(id, row);
    if (row?.object?.bucket === bucket.name) {
      if (keys.has(row.object.key)) ambiguous.add(row.object.key);
      keys.add(row.object.key);
    }
  }
  const results: Operation[] = [];
  for (const [id, row] of batch) {
    if (row?.object && ambiguous.has(row.object.key))
      results.push({ id, outcome: 'kept', reason: 'ambiguous_key' });
    else results.push({ id, ...(await cleanOne(receipt, id, row, ledger, bucket)) });
  }
  return results;
}

export async function afterR2LibraryReceipt(
  ref: ReceiptRef,
  ledger: CleanupLedger,
  bucketName: string,
  client: S3Client,
): Promise<Operation[]> {
  return afterLibraryReceipt(ref, ledger, await privateBucket(bucketName, client));
}
