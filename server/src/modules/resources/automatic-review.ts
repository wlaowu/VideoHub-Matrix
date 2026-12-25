import { indexReviewHistory } from './review-history.ts';
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import {
  resourceSchemas,
  type Theater,
} from '../../../packages/business-contracts/src/resource-library-v1.ts';
import type { Db } from '../../db/client.ts';
import { channels, discoveries, videos, resourceDecisions } from '../../db/schema/resources.ts';
import { catalogChanged } from './acquisition-context.ts';
import { englishAdmission, englishChannelExcluded, reviewVideo } from './classification.ts';
import { lockConnection, settingsFor } from './theaters.ts';
import { policy, resourceHash } from './policy.ts';

const batchSize = 250;
const language = (value: unknown) => (typeof value === 'string' ? value : null);

// Reuse the original public/live/Shorts proof, never infer public visibility from
// the mere presence of a stored row. Old jobs stay immutable for audit.
export async function reviewBacklog(db: Db, theater: Theater) {
  // Backfill outside the shared connection lock, one bounded page per tick.
  if (await indexReviewHistory(db, theater)) return 1;
  return db.transaction(async (tx) => {
    await lockConnection(tx);
    const settings = await settingsFor(tx, theater);
    if (!settings.config.enabled) return 0;
    const batch = await tx
      .select({
        video: videos,
        summary: discoveries.reviewSummary,
        channel: channels,
      })
      .from(videos)
      .innerJoin(
        channels,
        and(eq(channels.theater, videos.theater), eq(channels.id, videos.channelId)),
      )
      .leftJoin(
        discoveries,
        and(eq(discoveries.theater, theater), eq(discoveries.videoId, videos.id)),
      )
      .where(
        and(
          eq(videos.theater, theater),
          eq(channels.sourceBlocked, false),
          sql`${videos.sourceHold} is null`,
          or(
            eq(videos.state, 'candidate'),
            and(
              eq(videos.state, 'rejected'),
              eq(videos.available, true),
              eq(channels.state, 'active'),
              sql`${discoveries.reviewSummary} @> '{"automatic":true,"retryable":true}'::jsonb`,
              sql`${discoveries.reviewSummary}->>'rulesRevision' <> ${String(settings.rulesRevision)}`,
              sql`not exists(select 1 from ${resourceDecisions} m where m.theater=${videos.theater} and m.resource_hash=encode(sha256(convert_to('resource-library:youtube:'||${videos.id},'UTF8')),'hex'))`,
            ),
          ),
        ),
      )
      .orderBy(desc(videos.publishedAt), videos.id)
      .limit(batchSize)
      .for('update', { of: videos });
    if (!batch.length) return 0;
    const ids = batch.map(({ video }) => video.id);
    const decisions = await tx
      .select()
      .from(resourceDecisions)
      .where(
        and(
          eq(resourceDecisions.theater, theater),
          inArray(resourceDecisions.resourceHash, ids.map(resourceHash)),
        ),
      );
    const blocked = new Set(
      decisions.filter((r) => r.state !== 'published').map((r) => r.resourceHash),
    );
    const changes = batch.map(({ video, channel, summary }) => {
      const evidence = summary?.evidence as Record<string, unknown> | undefined;
      const raw = resourceSchemas.Video.strip().safeParse(video.metadata);
      const reasons: string[] = [];
      if (blocked.has(resourceHash(video.id))) reasons.push('previously_removed');
      if (!video.available) reasons.push('source_unavailable');
      if (channel.state !== 'active') reasons.push('channel_inactive');
      if (
        !raw.success ||
        raw.data.id !== video.id ||
        raw.data.channelId !== channel.id ||
        !evidence ||
        evidence.live !== false ||
        evidence.shorts !== false ||
        evidence.public !== true
      ) {
        reasons.push('evidence_missing');
      } else {
        const v = {
          ...raw.data,
          durationSeconds: video.durationSeconds,
          viewCount: video.viewCount,
          audioLanguage: language(video.metadata._audioLanguage),
          textLanguage: language(video.metadata._textLanguage),
          eligibility: { live: false, shorts: false, public: true, needsFormatReview: false },
        };
        const country = language(channel.metadata._country);
        const admission =
          theater === 'en'
            ? englishAdmission(
                v,
                country,
                settings.config.verifiedEnglishChannels?.includes(channel.id) ?? false,
              )
            : null;
        if (
          admission &&
          englishChannelExcluded({ country, metadata: { title: channel.metadata.title } })
        )
          reasons.push('channel_inactive');
        const review = reviewVideo(v, settings.rules, video.source, admission);
        reasons.push(...review.reasons);
        if (review.genre) video.genre = review.genre;
        video.matches = review.matches;
        if (admission) video.metadata._admission = admission.evidence;
      }
      const state = reasons.length ? 'rejected' : 'published';
      return {
        id: video.id,
        genre: video.genre,
        matches: video.matches,
        state,
        audit: {
          state,
          reasons,
          source: video.source,
          checkedAt: new Date().toISOString(),
          taskId: summary?.taskId,
          policyRevision: policy(settings).automation?.revision ?? 0,
          rulesRevision: Number(settings.rulesRevision),
        },
        admission: video.metadata._admission,
        retryable:
          state === 'rejected' &&
          !blocked.has(resourceHash(video.id)) &&
          video.available &&
          channel.state === 'active' &&
          !reasons.includes('evidence_missing'),
      };
    });
    await tx.execute(sql`update ${videos} v set
      state=r.state::resource_video_state, genre=r.genre::resource_genre, matches=r.matches,
      revision=v.revision+1,catalog_published_at=case when r.state='published' then now() else null end,
      metadata=v.metadata || jsonb_strip_nulls(jsonb_build_object('_recheck',r.audit,'_admission',r.admission))
      from jsonb_to_recordset(${JSON.stringify(changes)}::jsonb) as r(id text,state text,genre text,matches jsonb,audit jsonb,admission jsonb)
      where v.theater=${theater} and v.id=r.id and v.state in ('candidate','rejected')`);
    await tx.execute(sql`update ${discoveries} h set review_summary =
      coalesce(h.review_summary,'{}'::jsonb) || r.audit || jsonb_build_object('automatic',true,'retryable',r.retryable)
      from jsonb_to_recordset(${JSON.stringify(changes)}::jsonb) as r(id text,audit jsonb,retryable boolean)
      where h.theater=${theater} and h.video_id=r.id`);
    await catalogChanged(tx, theater);
    return batch.length;
  });
}
