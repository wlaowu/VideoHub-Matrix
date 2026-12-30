import type { youtube_v3 } from 'googleapis/build/src/apis/youtube/v3';

type Videos = Pick<youtube_v3.Resource$Videos, 'list' | 'update'>;
type OrderRef = Readonly<{ matrixId: string; orderId: string; revision: number }>;
type Phase =
  | 'ready'
  | 'setting'
  | 'scheduled'
  | 'cancelling'
  | 'checkingCancel'
  | 'cancelled'
  | 'published';

export type ScheduleOrder = OrderRef &
  Readonly<{
    channelId: string;
    videoId: string;
    publishAtMs: number;
    phase: Phase;
    attempt: string | null;
    // Includes any unresolved reschedule or older request on this video.
    otherPending: boolean;
    mode: 'active' | 'paused' | 'emergency' | 'withdrawn';
    canRead: boolean;
    canSet: boolean;
    canCancel: boolean;
    neverPublic: boolean;
    assetsReady: boolean;
    consent: boolean;
    licenseCoversTarget: boolean;
  }>;

type Observation = {
  kind:
    | 'scheduled'
    | 'public'
    | 'publicWhileStopped'
    | 'cancelled'
    | 'stillScheduled'
    | 'pending'
    | 'conflict'
    | 'blocked'
    | 'missed'
    | 'cancelAccepted';
  phase: Phase;
  observedAtMs: number;
  reportedPublishedAtMs?: number;
  mayPublish: boolean;
};

export interface ScheduleStore {
  // Return a trusted current snapshot, never an HTTP body. Revisions pin the
  // original channel, video and instant; a changed plan invalidates this call.
  load(ref: OrderRef): Promise<ScheduleOrder | null>;
  // Atomically recheck the snapshot, rights and deadline, and durably claim
  // the only write by moving ready → setting or scheduled → cancelling.
  claim(expected: ScheduleOrder, action: 'set' | 'cancel'): Promise<string | null>;
  // Only a caller that has definitely NOT dispatched may relinquish its own
  // attempt. Match matrix + order + unique attempt and its pending phase.
  // Clear a carried-over claim without undoing a later pause or plan revision.
  abandon(original: ScheduleOrder, attempt: string): Promise<void>;
  // Save the observation against that exact snapshot. Never restore stale rights.
  record(expected: ScheduleOrder, observation: Observation): Promise<boolean>;
}

type Video = youtube_v3.Schema$Video;
type Action = 'set' | 'cancel';
type Result = Observation | { kind: 'stale' };

function matches(ref: OrderRef, order: ScheduleOrder | null): order is ScheduleOrder {
  return (
    !!order &&
    typeof ref.matrixId === 'string' &&
    !!ref.matrixId.trim() &&
    typeof ref.orderId === 'string' &&
    !!ref.orderId.trim() &&
    Number.isSafeInteger(ref.revision) &&
    ref.revision >= 0 &&
    ref.matrixId === order.matrixId &&
    ref.orderId === order.orderId &&
    ref.revision === order.revision &&
    [order.videoId, order.channelId].every(
      (id) => typeof id === 'string' && /^[a-zA-Z0-9_-]+$/.test(id),
    ) &&
    Number.isSafeInteger(order.publishAtMs) &&
    Number.isFinite(new Date(order.publishAtMs).getTime())
  );
}

function stop(order: ScheduleOrder) {
  return order.mode === 'emergency' || order.mode === 'withdrawn';
}

function maySet(order: ScheduleOrder) {
  return (
    order.mode === 'active' &&
    order.canSet === true &&
    order.neverPublic === true &&
    order.assetsReady === true &&
    order.consent === true &&
    order.licenseCoversTarget === true
  );
}

const requestOptions = { retry: false, timeout: 10000 };

async function readVideo(videos: Videos, order: ScheduleOrder) {
  if (order.canRead !== true) return null;
  try {
    const response = await videos.list(
      {
        id: [order.videoId],
        part: ['snippet', 'status'],
        fields: 'items(id,etag,snippet(channelId,publishedAt),status)',
      },
      { ...requestOptions },
    );
    const items = response.data.items;
    return Array.isArray(items) && items.length === 1 ? items[0] : null;
  } catch {
    // An inaccessible item or transport failure is never evidence of cancellation.
    return null;
  }
}

// Only update writable status fields. Omitting license or either preference
// would reset existing YouTube settings. No public or delete operation exists.
function updateBody(video: Video, order: ScheduleOrder, action: Action) {
  const status = video.status;
  const tag = video.etag;
  if (
    !status ||
    typeof tag !== 'string' ||
    !/^(?:"[a-zA-Z0-9._+/=-]+"|[a-zA-Z0-9._+/=-]+)$/.test(tag) ||
    typeof status.embeddable !== 'boolean' ||
    typeof status.publicStatsViewable !== 'boolean' ||
    (status.license !== 'creativeCommon' && status.license !== 'youtube')
  )
    return null;
  const body: Record<string, string | boolean> = {
    privacyStatus: 'private',
    license: status.license,
    embeddable: status.embeddable,
    publicStatsViewable: status.publicStatsViewable,
  };
  for (const key of ['selfDeclaredMadeForKids', 'containsSyntheticMedia']) {
    const value: unknown = Reflect.get(status, key);
    if (value === undefined) continue;
    if (typeof value !== 'boolean') return null;
    body[key] = value;
  }
  if (action === 'set') body.publishAt = new Date(order.publishAtMs).toISOString();
  return {
    requestBody: { id: order.videoId, status: body },
    etag: tag.startsWith('"') ? tag : '"' + tag + '"',
  };
}

// The API uses RFC 3339 instants. Local dates and rounded calendar overflows
// cannot identify the original schedule.
function instant(value: unknown): number | undefined {
  if (typeof value !== 'string') return;
  const match =
    /^(\d{4}-\d\d-\d\d)T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3}0*)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(
      value,
    );
  if (!match) return;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || new Date(match[1]).toISOString().slice(0, 10) !== match[1]) return;
  return ms;
}

function decide(order: ScheduleOrder, video: Video | null, now: number): Action | Observation {
  const outcome = (
    kind: Observation['kind'],
    phase = order.phase,
    mayPublish = true,
  ): Observation => ({ kind, phase, observedAtMs: now, mayPublish });
  if (!video) return outcome('pending');
  const status = video.status;
  if (video.id !== order.videoId || video.snippet?.channelId !== order.channelId || !status)
    return outcome('conflict');
  if (status.privacyStatus === 'public') {
    const reported = instant(video.snippet?.publishedAt);
    const kind = stop(order) && order.phase !== 'published' ? 'publicWhileStopped' : 'public';
    return {
      ...outcome(kind, 'published', false),
      ...(reported === undefined ? {} : { reportedPublishedAtMs: reported }),
    };
  }
  if (status.privacyStatus !== 'private' || order.phase === 'published') return outcome('conflict');
  if (order.otherPending !== false || !Number.isSafeInteger(now)) return outcome('pending');
  if (status.publishAt !== undefined) {
    if (
      instant(status.publishAt) !== order.publishAtMs ||
      !['setting', 'scheduled', 'cancelling', 'checkingCancel'].includes(order.phase)
    )
      return outcome('conflict');
    if (order.phase === 'cancelling' || order.phase === 'checkingCancel')
      return outcome('stillScheduled');
    if (!stop(order)) {
      return outcome(
        order.consent === true && order.licenseCoversTarget === true
          ? 'scheduled'
          : 'stillScheduled',
        'scheduled',
      );
    }
    // Persist the matching set before attempting to withdraw a late response.
    if (order.phase === 'setting' || order.canCancel !== true || now >= order.publishAtMs)
      return outcome('stillScheduled', 'scheduled');
    return 'cancel';
  }
  if (order.phase === 'setting' || order.phase === 'cancelling') return outcome('pending');
  if (
    order.phase === 'cancelled' ||
    order.phase === 'checkingCancel' ||
    (order.phase === 'scheduled' && stop(order))
  )
    return outcome('cancelled', 'cancelled', false);
  if (order.phase !== 'ready') return outcome('pending');
  if (now >= order.publishAtMs) return outcome('missed', 'ready', false);
  // Do not initiate a set that could expire inside one request timeout.
  if (
    !maySet(order) ||
    status.uploadStatus !== 'processed' ||
    now + requestOptions.timeout >= order.publishAtMs
  )
    return outcome('blocked', 'ready', false);
  return 'set';
}

function sameTarget(
  original: ScheduleOrder,
  current: ScheduleOrder | null,
): current is ScheduleOrder {
  return (
    matches(original, current) &&
    original.videoId === current.videoId &&
    original.channelId === current.channelId &&
    original.publishAtMs === current.publishAtMs
  );
}

// A timeout can mean YouTube has already applied the write. Only a positive
// cancellation receipt can dismiss the unknown PUT; private is checked again.
async function send(
  videos: Videos,
  order: ScheduleOrder,
  action: Action,
  request: NonNullable<ReturnType<typeof updateBody>>,
) {
  try {
    const { data } = await videos.update(
      { part: ['status'], requestBody: request.requestBody },
      { ...requestOptions, headers: { 'If-Match': request.etag } },
    );
    return (
      action === 'cancel' &&
      data.id === order.videoId &&
      data.status?.privacyStatus === 'private' &&
      data.status.publishAt === undefined
    );
  } catch {
    return false;
  }
}

// This operation retries only the database receipt, never the YouTube write.
// If both saves fail, the durable cancelling claim remains under review.
async function saveCancellation(
  store: ScheduleStore,
  claimed: ScheduleOrder,
  observedAtMs: number,
): Promise<ScheduleOrder | null> {
  const receipt: Observation = {
    kind: 'cancelAccepted',
    phase: 'checkingCancel',
    observedAtMs,
    mayPublish: true,
  };
  let saved: boolean;
  try {
    saved = await store.record(claimed, receipt);
  } catch {
    // The transaction itself may have committed. Re-read before a second CAS.
    saved = false;
  }
  const current = await store.load(claimed);
  if (!sameTarget(claimed, current)) return null;
  if (current.phase === 'checkingCancel') return current;
  if (saved || current.phase !== 'cancelling' || current.attempt !== claimed.attempt) return null;
  if (!(await store.record(current, receipt))) return null;
  const latest = await store.load(claimed);
  return sameTarget(claimed, latest) && latest.phase === 'checkingCancel' ? latest : null;
}

async function execute(
  order: ScheduleOrder,
  action: Action,
  request: NonNullable<ReturnType<typeof updateBody>>,
  store: ScheduleStore,
  videos: Videos,
  now: () => number,
): Promise<ScheduleOrder | null> {
  const attempt = await store.claim(order, action);
  if (!attempt) return null;
  let claimed: ScheduleOrder | null;
  try {
    claimed = await store.load(order);
  } catch (error) {
    await store.abandon(order, attempt);
    throw error;
  }
  const setting = action === 'set';
  if (
    !sameTarget(order, claimed) ||
    claimed.phase !== (setting ? 'setting' : 'cancelling') ||
    claimed.attempt !== attempt ||
    claimed.otherPending !== false ||
    claimed.canRead !== true ||
    !(setting ? maySet(claimed) : stop(claimed) && claimed.canCancel === true) ||
    !(now() + (setting ? requestOptions.timeout : 0) < claimed.publishAtMs)
  ) {
    await store.abandon(order, attempt);
    return null;
  }

  const accepted = await send(videos, claimed, action, request);
  if (accepted) return saveCancellation(store, claimed, now());
  const latest = await store.load(order);
  if (!sameTarget(order, latest) || latest.phase !== claimed.phase || latest.attempt !== attempt)
    return null;
  return latest;
}

// The caller supplies an owner-authorized, single-attempt SDK client for this
// order. Tokens and client objects never enter the workflow payload or result.
export async function reconcileSchedule(
  ref: OrderRef,
  store: ScheduleStore,
  videos: Videos,
  now = Date.now,
): Promise<Result> {
  let current = await store.load(ref);
  if (!matches(ref, current)) return { kind: 'stale' };
  // At most set → observe → withdraw → observe. No retries of ambiguous writes.
  for (;;) {
    const video = await readVideo(videos, current);
    const decision = decide(current, video, now());
    if (typeof decision !== 'string') {
      if (!(await store.record(current, decision))) return { kind: 'stale' };
      if (decision.kind !== 'stillScheduled' || current.phase !== 'setting' || !stop(current))
        return decision;
      const next = await store.load(ref);
      if (!sameTarget(current, next) || next.phase !== 'scheduled') return { kind: 'stale' };
      current = next;
      continue;
    }
    const request = video && updateBody(video, current, decision);
    if (!request) {
      const conflict: Observation = {
        kind: 'conflict',
        phase: current.phase,
        observedAtMs: now(),
        mayPublish: true,
      };
      return (await store.record(current, conflict)) ? conflict : { kind: 'stale' };
    }
    const next = await execute(current, decision, request, store, videos, now);
    if (!next) return { kind: 'stale' };
    current = next;
  }
}
