import type { Prisma } from '@prisma/client';
import {
  canonicalJson,
  check,
  creator,
  digest,
  fail,
  identifier,
  message,
  text,
  type Body,
  type Tx,
} from './input';
import type { Station } from './provider';
import { canClaim, assigned } from './creators';
import { readStrategy } from './strategy';
import { verifyScreening } from '../powertokens';

function strings(value: unknown, max: number) {
  check(Array.isArray(value) && value.length <= max);
  const values = value.map(text);
  check(new Set(values).size === values.length);
  return values;
}
export function screeningWorks(
  tx: Tx,
  key: { organizationId: string; creatorUid: string; platform: string },
  size: number,
) {
  return tx.matrixCatalogWork.findMany({
    where: key,
    take: Math.min(20, size),
    orderBy: [{ publishedAt: { sort: 'desc', nulls: 'last' } }, { workId: 'asc' }],
    select: {
      workId: true,
      title: true,
      publishedAt: true,
      durationMs: true,
      episode: true,
      mixId: true,
      details: true,
    },
  });
}
// The decision is scoped to an immutable sample, never to an arbitrary rating from the UI.
export async function assessment(tx: Tx, actor: Station, body: Body) {
  message(body, [
    'creatorUid',
    'assignmentId',
    'workIds',
    'revision',
    'outcome',
    'topics',
    'contentTypes',
    'quality',
    'fit',
    'reason',
    'orderId',
    'modelRevision',
  ]);
  const identity = creator({ platform: 'douyin', creatorUid: body.creatorUid });
  const key = { organizationId: actor.organizationId, ...identity };
  const assignmentId = identifier(body.assignmentId);
  await assigned(tx, actor, assignmentId, identity);
  await canClaim(tx, key);
  const policy = await readStrategy(tx, key.organizationId);
  if (policy.revision !== body.revision) fail(409, 'POLICY_CHANGED');
  const requested = strings(body.workIds, Math.min(20, policy.sampleSize));
  check(requested.length && requested.every((v) => /^\d{1,256}$/.test(v)));
  const works = await screeningWorks(tx, key, policy.sampleSize);
  if (works.length !== requested.length || works.some((w) => !requested.includes(w.workId)))
    fail(409, 'SAMPLE_CHANGED');
  const outcome = identifier(body.outcome);
  check(['PASSED', 'FILTERED', 'REVIEW', 'PENDING'].includes(outcome));
  const revision = policy.revision;
  const result = {
    outcome,
    topics: strings(body.topics, 32),
    contentTypes: strings(body.contentTypes, 16),
    quality: text(body.quality),
    fit: text(body.fit),
    reason: text(body.reason),
  };
  const modelRevision = actor.provider === 'mock' ? 'mock-1' : identifier(body.modelRevision);
  const input = canonicalJson({
    ...identity,
    revision,
    prompt: policy.prompt,
    rules: policy.rules,
    topics: policy.topics,
    sample: works.map((w) => ({ ...w, publishedAt: w.publishedAt?.toISOString() ?? null })),
  });
  const sampleKey = digest({ provider: actor.provider, modelRevision, input });
  const prior = await tx.matrixCreatorAssessment.findUnique({
    where: { organizationId_platform_creatorUid_sampleKey: { ...key, sampleKey } },
  });
  const rating = { ...result, revision, workIds: works.map((w) => w.workId) };
  if (prior) {
    if (digest(prior.result) !== digest(rating)) fail(409, 'ASSESSMENT_CONFLICT');
    return { version: 1, creatorUid: key.creatorUid, assignmentId, ...rating, reused: true };
  }
  if (actor.provider !== 'mock') {
    await verifyScreening(
      tx,
      actor,
      identifier(body.orderId),
      assignmentId,
      key.creatorUid,
      modelRevision,
      input,
      'sha256:' + digest(result),
    );
  }
  const where = { organizationId_platform_creatorUid: key };
  const row = await tx.matrixSourceCreator.findUniqueOrThrow({ where });
  const manual = row.manualAssignment === assignmentId;
  const passed = outcome === 'PASSED';
  await tx.matrixCreatorAssessment.create({
    data: { ...key, sampleKey, revision, result: rating as Prisma.InputJsonObject },
  });
  await tx.matrixSourceCreator.update({
    where,
    data: {
      lastSeen: row.lastSeen,
      controlRevision: { increment: 1 },
      autoFiltered: outcome === 'FILTERED',
      screening: passed ? 'PASSED' : outcome === 'REVIEW' ? 'REVIEW' : 'PENDING',
      ...(passed && !row.passedAt ? { passedAt: new Date() } : {}),
      ...(outcome === 'REVIEW' ? { restrictedAt: new Date(), controlReason: result.reason } : {}),
    },
  });
  return { version: 1, creatorUid: key.creatorUid, assignmentId, ...rating, manual, reused: false };
}
