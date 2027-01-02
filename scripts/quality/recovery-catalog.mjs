// Local-only catalog adapter. Provider requests originate in the Rust daemon after admission.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { wire } from '../../server/scripts/matrix-collection.fixture.mjs';
import { setCatalogPolicy } from '../../server/scripts/matrix-collection.catalog-fixture.mjs';
import { requireInput } from './recovery-management.mjs';

const { profile, first, last } = wire.catalog;
export const profileEndpoint = profile.intent.endpoint;
export const catalogEndpoint = first.intent.endpoint;
const example = profile.page.items[0];
const archiveKey = 'MatrixArchive20';
const archive = new URL(
  '../../docs/01-六阶段方案/依据/VideoHub-TikHub-App-Web-94871878180-20261224.json',
  import.meta.url,
);

function syntheticId(label) {
  return BigInt('0x' + createHash('sha256').update(label).digest('hex').slice(0, 24)).toString();
}
function identity(secUserId) {
  if (secUserId === example.secUserId) return example;
  const creatorUid = syntheticId('profile:' + secUserId);
  return {
    ...example,
    secUserId,
    creatorUid,
    displayName:
      secUserId === archiveKey ? '归档样例 · App 首屏' : '模拟博主 ' + creatorUid.slice(-6),
  };
}
function archivePage() {
  const { app } = JSON.parse(readFileSync(archive, 'utf8'));
  return app.rows.map((row) => ({
    workId: row.id,
    title: row.title,
    episode: row.episode,
    publishedAt: new Date(row.created * 1000).toISOString(),
    durationMs: row.duration,
    mixId: row.mix_id,
  }));
}
export function mockCatalog({ endpoint, params, position }) {
  if (endpoint === profileEndpoint) return { ...profile.page, items: [identity(params.secUserId)] };
  if (endpoint !== catalogEndpoint) return;
  const start = position.cursor === '0';
  const page = start ? first.page : last.page;
  const { secUserId } = params;
  if (
    identity(secUserId).creatorUid !== params.creatorUid ||
    (!start && position.cursor !== last.intent.position.cursor)
  )
    return { items: [], hasMore: true, nextPosition: null };
  if (secUserId === example.secUserId) return page;
  // Only the first App page was archived. Never substitute a Web page for its continuation.
  if (secUserId === archiveKey && start) return { ...page, items: archivePage() };
  const items = page.items.map((item) => ({
    ...item,
    workId: syntheticId(secUserId + ':' + item.workId),
  }));
  if (secUserId === archiveKey) items[0] = archivePage().at(-1);
  return { ...page, items };
}

export function catalogOperations({ db, id }, nextId, enqueue) {
  const platform = 'douyin';
  const where = { organizationId: id, platform };
  const policy = () => db.matrixSourcePolicy.findUniqueOrThrow({ where: { organizationId: id } });
  async function preview(s, secUserId) {
    requireInput(typeof secUserId === 'string' && /^[a-zA-Z0-9_-]{1,256}$/.test(secUserId));
    const lookup = () =>
      db.matrixCatalogProfile.findUnique({
        where: { organizationId_platform_secUserId: { ...where, secUserId } },
        select: { creatorUid: true },
      });
    let row = await lookup();
    if (!row) {
      const { batchId, version: policyVersion } = await policy();
      const request = {
        ...profile.intent,
        requestId: nextId(),
        batchId,
        policyVersion,
        params: { platform, secUserId },
      };
      const prior = s.read(
        "SELECT id FROM jobs WHERE json_extract(intent,'$.endpoint')=? AND json_extract(intent,'$.params.secUserId')=?",
        profileEndpoint,
        secUserId,
      );
      if (prior.length) return s.note('身份原单待核对，未重复请求');
      await enqueue(s, [request]);
      row = await lookup();
      if (!row) return s.note('身份查询未确认，请核对原单');
    }
    s.preview = { uid: row.creatorUid, secUserId };
    return '已核对主页和归属，确认后才添加';
  }
  async function collect(s, uid, assignmentId, owner) {
    const row = await db.matrixCatalogProfile.findUnique({
      where: { organizationId_platform_creatorUid: { ...where, creatorUid: uid } },
      include: { creator: true },
    });
    if (!row) return;
    const { secUserId, catalogPages, catalogCursor, creator } = row;
    requireInput(!creator.blocked && !creator.identityConflict, 409);
    if (catalogCursor === null) return '已读到末页，未重复请求';
    requireInput(
      creator.screening === 'PASSED' || (!catalogPages && creator.screening === 'PENDING'),
      409,
    );
    const { batchId, version: policyVersion, accountId } = await policy();
    requireInput(!catalogPages || row.catalogBatchId === batchId, 409);
    const params = { platform, creatorUid: uid, secUserId };
    // Walk only the accepted server chain. A new owner can replay it under its own
    // assignment. The browser cannot name a cursor or request an old execution.
    const orders = await db.matrixSourceOrder.findMany({
      where: {
        organizationId: id,
        accountId,
        batchId,
        endpoint: catalogEndpoint,
        params: { equals: params },
      },
      select: { position: true, page: true, acceptedExecution: true },
    });
    const byCursor = new Map(orders.map((order) => [order.position.cursor, order]));
    const local = s.read(
      `SELECT json_extract(intent,'$.position.cursor') AS cursor, page IS NOT NULL AS done
      FROM jobs WHERE json_extract(intent,'$.endpoint')=? AND json_extract(intent,'$.params.creatorUid')=? AND json_extract(intent,'$.params.secUserId')=?`,
      catalogEndpoint,
      uid,
      secUserId,
    );
    const cached = new Map(local.map((j) => [j.cursor, j.done]));
    const request = (cursor) => ({
      ...first.intent,
      params,
      position: { cursor },
      requestId: nextId(),
      assignmentId,
      batchId,
      policyVersion,
    });
    const requests = [];
    let cursor = '0';
    for (let i = 0; i < catalogPages; i++) {
      const prior = byCursor.get(cursor);
      requireInput(
        prior?.acceptedExecution && prior.page?.hasMore && prior.page.nextPosition?.cursor,
        409,
      );
      if (!cached.has(cursor)) requests.push(request(cursor));
      else requireInput(cached.get(cursor), 409);
      byCursor.delete(cursor);
      cursor = prior.page.nextPosition.cursor;
    }
    requireInput(cursor === catalogCursor, 409);
    if (cached.has(cursor) || byCursor.has(cursor)) return s.note('该页已有原单待核对，目录未读完');
    const next = request(cursor);
    requests.push(next);
    const message = await enqueue(s, requests, 0, { ...owner, batchId }, next.requestId);
    if (!s.job(next.requestId)?.page) return message;
    // Fixed trusted lab samples receive a simulated pass after a confirmed first
    // page. No browser input is accepted for screening or for the exclusion list.
    if (
      !catalogPages &&
      creator.screening === 'PENDING' &&
      [example.secUserId, archiveKey].includes(secUserId)
    ) {
      await setCatalogPolicy(db, id, uid, { screening: 'PASSED' });
      s.note('模拟首屏初筛通过，可继续采集');
    }
    return message;
  }
  return { preview, collect };
}
