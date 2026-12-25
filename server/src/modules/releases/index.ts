import { and, desc, eq, gt, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { BlockMap } from './block-map.ts';
import { HttpFailure } from '../../http/failure.ts';
import type { Db, Tx } from '../../db/client.ts';
import { adminSessions } from '../../db/schema/admin.ts';
import { adminEvents, releases, releasePolicy } from '../../db/schema/operations.ts';
import { members } from '../../db/schema/youtube.ts';
import { digest, session } from '../auth/admin.ts';
import {
  artifactScanner,
  removeArtifact,
  unchanged,
  type Artifact,
  type Metadata,
  identifier,
  product,
  filename,
  metadata,
  receive,
  verifyStored,
  versionPattern,
  type ReleaseConfig,
} from './artifact.ts';
export { releaseConfig, type ReleaseConfig } from './artifact.ts';
type Release = typeof releases.$inferSelect;
const conflict = () =>
  new HttpFailure(409, 'RELEASE_CHANGED', undefined, '版本记录已变化，请刷新后重新核对。');
function compare(a: string, b: string) {
  const left = a.split('.').map(Number),
    right = b.split('.').map(Number);
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}
async function current(db: Db) {
  const [row] = await db
    .select({ release: releases })
    .from(releasePolicy)
    .innerJoin(releases, eq(releases.id, releasePolicy.currentId))
    .where(and(isNull(releases.withdrawnAt), isNotNull(releases.publishedAt)));
  return row?.release;
}
export async function trackDesktop(db: Db, memberId: string, version: unknown) {
  if (typeof version !== 'string' || !versionPattern.test(version)) return;
  await db
    .update(members)
    .set({ desktopVersion: version, desktopSeenAt: sql`statement_timestamp()` })
    .where(
      and(
        eq(members.id, memberId),
        sql`(${members.desktopVersion} is distinct from ${version} or ${members.desktopSeenAt} is null or ${members.desktopSeenAt}<now()-interval '15 minutes')`,
      ),
    );
}
export async function desktopStatistics(db: Db) {
  return {
    items: await db
      .select({ version: members.desktopVersion, count: sql<number>`count(*)::int` })
      .from(members)
      .where(
        and(
          eq(members.archived, false),
          isNotNull(members.desktopVersion),
          sql`${members.desktopSeenAt}>now()-interval '7 days'`,
        ),
      )
      .groupBy(members.desktopVersion)
      .orderBy(sql`count(*) desc`, members.desktopVersion),
  };
}
// The process gate covers streaming too, without reserving a connection for the request.
// A short transaction lock also fences an unresolved COMMIT on another connection.
let busy = false;
const artifactKey = sql`hashtextextended('videobuddy-youtube-desktop-artifacts', 0)`;
async function removeUnreferenced(db: Db, candidates: Artifact[]) {
  if (!candidates.length) return;
  await db.transaction(
    async (tx) => {
      const lock = await tx.execute<{ acquired: boolean }>(
        sql`select pg_try_advisory_xact_lock(${artifactKey}) as acquired`,
      );
      if (!lock.rows[0].acquired) return;
      // Read references in a fresh statement snapshot after acquiring the lock.
      const hashes = candidates.flatMap((item) => (item.sha256 ? [item.sha256] : []));
      const rows = await tx
        .select({ sha256: releases.sha256 })
        .from(releases)
        .where(inArray(releases.sha256, hashes));
      const retained = new Set(rows.map((row) => row.sha256));
      for (const item of candidates) {
        if (!item.sha256 || !retained.has(item.sha256)) await removeArtifact(item);
      }
    },
    { isolationLevel: 'read committed' },
  );
}

async function requireSession(tx: Tx, token: string) {
  const [grant] = await tx
    .select({ id: adminSessions.adminId })
    .from(adminSessions)
    .where(
      and(
        eq(adminSessions.digest, digest(token)),
        gt(adminSessions.expires, sql`clock_timestamp()`),
      ),
    )
    .for('share');
  if (!grant) throw new HttpFailure(401, 'SESSION_EXPIRED');
}

export function desktopReleases(db: Db, origin: string, config?: ReleaseConfig) {
  function configured() {
    if (!config)
      throw new HttpFailure(503, 'UPDATES_DISABLED', undefined, '尚未配置发行目录和更新公钥。');
    return config;
  }
  const scan = config && artifactScanner(config.directory);
  let nextCleanup = 0;
  async function cleanup() {
    if (!scan || busy || Date.now() < nextCleanup) return;
    nextCleanup = Date.now() + 3_600_000;
    busy = true;
    try {
      await removeUnreferenced(db, await scan());
    } catch {
      // Maintenance must not fail release reads or turn a committed upload into an error.
    } finally {
      busy = false;
    }
  }
  async function list() {
    await cleanup();
    return db.transaction(
      async (tx) => {
        const [policy] = await tx.select().from(releasePolicy);
        const rows = await tx
          .select()
          .from(releases)
          .orderBy(desc(releases.createdAt), desc(releases.id));
        const selected = rows.find((row) => row.id === policy.currentId);
        return {
          configured: !!config,
          current: selected?.version ?? null,
          minimum_version: selected?.minimumVersion ?? null,
          revision: policy.revision,
          items: rows.map((row) => ({
            id: row.id,
            version: row.version,
            sha256: row.sha256,
            size: row.size,
            notes: row.notes,
            state: row.withdrawnAt
              ? 'withdrawn'
              : row.id === policy.currentId
                ? 'current'
                : row.publishedAt
                  ? 'history'
                  : 'draft',
            created_at: row.createdAt,
            published_at: row.publishedAt,
          })),
        };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }
  async function upload(req: IncomingMessage, token: string) {
    const setup = configured(),
      m = metadata(req);
    if (busy) throw new HttpFailure(409, 'UPLOAD_BUSY', undefined, '正在处理安装包，请稍后再试。');
    busy = true;
    try {
      const [already] = await db.select().from(releases).where(eq(releases.version, m.version));
      if (already && already.sha256 !== m.sha256) throw conflict();
      await receive(setup, m, req, {
        async authorize() {
          if (!(await session(db, token))) throw new HttpFailure(401, 'SESSION_EXPIRED');
        },
        rollback: (item) => removeUnreferenced(db, [item]),
        commit: (item) => saveDraft(m, item, token),
      });
    } finally {
      busy = false;
    }
    await cleanup();
    return { ok: true };
  }
  async function saveDraft(m: Metadata, item: Artifact, token: string) {
    await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${artifactKey})`);
      if (!(await unchanged(item))) throw conflict();
      await requireSession(tx, token);
      const [inserted] = await tx
        .insert(releases)
        .values({
          version: m.version,
          sha256: m.sha256,
          signature: m.signature,
          size: m.size,
          schemaMin: m.schema_min,
          schemaMax: m.schema_max,
        })
        .onConflictDoNothing()
        .returning();
      if (!inserted) {
        const [existing] = await tx.select().from(releases).where(eq(releases.version, m.version));
        if (
          !existing ||
          existing.sha256 !== m.sha256 ||
          existing.signature !== m.signature ||
          existing.size !== m.size ||
          existing.schemaMin !== m.schema_min ||
          existing.schemaMax !== m.schema_max
        )
          throw conflict();
        return;
      }
      await audit(tx, 'upload', m.version);
    });
  }
  async function audit(tx: Tx, op: string, version: string) {
    await tx
      .insert(adminEvents)
      .values({ action: 'desktop-releases/' + op + '/' + version, result: 'success' });
  }
  async function inspect(row: Release, map?: BlockMap) {
    await verifyStored(
      configured(),
      {
        identifier,
        product,
        version: row.version,
        size: row.size,
        signature: row.signature,
        sha256: row.sha256,
        schema_min: 0,
        schema_max: row.schemaMax,
      },
      map ? async (bytes) => map.push(bytes) : undefined,
    );
  }
  async function deleteDraft(id: string, revision: number, token: string) {
    const setup = configured();
    if (busy) throw new HttpFailure(409, 'UPLOAD_BUSY', undefined, '正在处理安装包，请稍后再试。');
    busy = true;
    try {
      const draft = await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(${artifactKey})`);
        const [policy] = await tx.select().from(releasePolicy).for('update');
        await requireSession(tx, token);
        if (policy.revision !== revision || policy.currentId === id) throw conflict();
        const [removed] = await tx
          .delete(releases)
          .where(
            and(eq(releases.id, id), isNull(releases.publishedAt), isNull(releases.withdrawnAt)),
          )
          .returning();
        if (!removed) throw conflict();
        await audit(tx, 'delete-draft', removed.version);
        return removed;
      });
      // Never unlink before COMMIT. A re-upload may have reclaimed the digest.
      try {
        const path = filename(setup, draft.sha256);
        const stat = await lstat(path, { bigint: true });
        if (stat.isFile() && stat.size === BigInt(draft.size))
          await removeUnreferenced(db, [{ path, stat, sha256: draft.sha256 }]);
      } catch {
        // A later orphan scan can retry cleanup without replaying the deletion.
      }
      return { ok: true };
    } finally {
      busy = false;
    }
  }
  async function change(id: string, action: string, body: unknown, token: string) {
    configured();
    const input = z.strictObject({ revision: z.int().nonnegative() });
    if (action === 'delete-draft') return deleteDraft(id, input.parse(body).revision, token);
    if (action !== 'publish' && action !== 'withdraw') throw conflict();
    const operation =
      action === 'publish'
        ? input
            .extend({
              mandatory: z.boolean(),
              notes: z
                .string()
                .trim()
                .min(1)
                .max(8000)
                .refine((s) => !s.includes('\0') && s.isWellFormed()),
            })
            .parse(body)
        : { ...input.parse(body), mandatory: false, notes: '' };
    const [target] = await db.select().from(releases).where(eq(releases.id, id));
    if (!target) throw new HttpFailure(404, 'RELEASE_UNKNOWN', undefined, '版本不存在。');
    const published = await db
      .select()
      .from(releases)
      .where(and(isNotNull(releases.publishedAt), isNull(releases.withdrawnAt)))
      .orderBy(desc(releases.publishedAt));
    const prior = published
      .filter((row) => row.id !== id)
      .sort((a, b) => compare(b.version, a.version))[0];
    if (action === 'publish') {
      if (target.publishedAt) throw conflict();
      if (prior && compare(target.version, prior.version) <= 0)
        throw new HttpFailure(409, 'RELEASE_DOWNGRADE', undefined, '新版本必须高于当前正式版本。');
      await inspect(target);
    } else {
      if (!target.publishedAt || target.withdrawnAt) throw conflict();
      if (prior) await inspect(prior);
    }
    if (!(await session(db, token))) throw new HttpFailure(401, 'SESSION_EXPIRED');
    await db.transaction(async (tx) => {
      const [policy] = await tx.select().from(releasePolicy).for('update');
      await requireSession(tx, token);
      if (
        policy.revision !== operation.revision ||
        policy.currentId !== (action === 'publish' ? (prior?.id ?? null) : id)
      )
        throw conflict();
      if (action === 'publish') {
        // A withdrawn build may already have upgraded customers' local databases.
        const [history] = await tx
          .select({ max: sql<number | null>`max(${releases.schemaMax})` })
          .from(releases)
          .where(isNotNull(releases.publishedAt));
        if (history?.max != null && target.schemaMax < history.max)
          throw new HttpFailure(
            409,
            'WORKSPACE_INCOMPATIBLE',
            undefined,
            `安装包只支持到工作区版本 ${target.schemaMax}，已发行客户端需要至少支持到 ${history.max}。请重新构建。`,
          );
        const [updated] = await tx
          .update(releases)
          .set({
            publishedAt: sql`clock_timestamp()`,
            notes: operation.notes,
            minimumVersion: operation.mandatory
              ? target.version
              : (prior?.minimumVersion ?? '0.0.0'),
          })
          .where(and(eq(releases.id, id), isNull(releases.publishedAt)))
          .returning();
        if (!updated) throw conflict();
      } else {
        await tx
          .update(releases)
          .set({ withdrawnAt: sql`clock_timestamp()` })
          .where(eq(releases.id, id));
      }
      await tx
        .update(releasePolicy)
        .set({
          currentId: action === 'publish' ? id : (prior?.id ?? null),
          revision: policy.revision + 1,
        })
        .where(eq(releasePolicy.id, 1));
      await audit(tx, action, target.version);
    });
    return { ok: true };
  }
  function path(r: Release) {
    return '/downloads/desktop/' + r.version + '/' + r.sha256 + '.exe';
  }
  // Never impose a mandatory version when the restored archive is missing, corrupt
  // or signed with another key. Coalesce cold verification for large installers.
  let verified: { stamp: string; check: Promise<Buffer> } | undefined;
  async function available(row: Release) {
    const setup = configured();
    try {
      const stat = await lstat(filename(setup, row.sha256), { bigint: true });
      if (!stat.isFile() || stat.size !== BigInt(row.size)) throw new Error('BAD_INSTALLER');
      const stamp = [
        row.id,
        row.version,
        row.sha256,
        row.signature,
        stat.dev,
        stat.ino,
        stat.ctimeNs,
        stat.mtimeNs,
      ].join(':');
      if (verified?.stamp !== stamp) {
        const map = new BlockMap();
        verified = { stamp, check: inspect(row, map).then(() => map.finish(row.sha256)) };
      }
      const pending = verified;
      try {
        return await pending.check;
      } catch (error) {
        if (verified === pending) verified = undefined;
        throw error;
      }
    } catch {
      throw new HttpFailure(
        503,
        'ARTIFACT_UNAVAILABLE',
        undefined,
        '当前安装包不可用，请检查发行目录、文件和签名公钥。',
      );
    }
  }
  async function latest() {
    const row = await current(db);
    if (!row) return null;
    await available(row);
    if ((await current(db))?.id !== row.id) throw conflict();
    return {
      identifier,
      product,
      version: row.version,
      minimum_version: row.minimumVersion,
      notes: row.notes,
      pub_date: row.publishedAt!.toISOString(),
      schema_min: row.schemaMin,
      schema_max: row.schemaMax,
      platforms: {
        'windows-x86_64': {
          url: origin + path(row),
          signature: row.signature,
          size: row.size,
          sha256: row.sha256,
        },
      },
    };
  }
  async function download(req: IncomingMessage, res: ServerResponse) {
    const row = await current(db);
    const blocks = row && path(row) + '.blocks' === req.url;
    if (!row || (!blocks && path(row) !== req.url))
      throw new HttpFailure(404, 'VERSION_UNAVAILABLE');
    const index = await available(row);
    if ((await current(db))?.id !== row.id) throw new HttpFailure(404, 'VERSION_UNAVAILABLE');
    const setup = configured();
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (blocks) {
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': index.length,
      });
      return res.end(req.method === 'HEAD' ? undefined : index);
    }
    if (req.headers['x-videohub-accel'] === '1') {
      res.writeHead(200, { 'X-Accel-Redirect': '/_videohub_installer/' + row.sha256 + '.exe' });
      return res.end();
    }
    const file = await open(
      filename(setup, row.sha256),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const stats = await file.stat();
      if (!stats.isFile() || stats.size !== row.size)
        throw new HttpFailure(503, 'ARTIFACT_UNAVAILABLE');
      const range = req.headers.range;
      const match = range && /^bytes=(\d+)-(\d*)$/.exec(range);
      const start = match ? Number(match[1]) : 0,
        end = match && match[2] ? Math.min(Number(match[2]), row.size - 1) : row.size - 1;
      if (range && (!match || start > end)) {
        res.writeHead(416, { 'Content-Range': 'bytes */' + row.size });
        return res.end();
      }
      res.writeHead(range ? 206 : 200, {
        'Content-Type': 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        ...(range ? { 'Content-Range': 'bytes ' + start + '-' + end + '/' + row.size } : {}),
      });
      if (req.method === 'HEAD') res.end();
      else await pipeline(file.createReadStream({ start, end }), res);
    } finally {
      await file.close();
    }
  }
  return { upload, list, change, latest, download };
}
