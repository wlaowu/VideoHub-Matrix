import { deniedChannel } from './source-policy.ts';
import { eq, inArray, and, sql } from 'drizzle-orm';
import { channels, discoveries, videos } from '../../db/schema/resources.ts';
import {
  reviewVideo,
  matchRules,
  englishAdmission,
  englishChannelExcluded,
} from './classification.ts';
import { hash, WorkError } from './policy.ts';
import { freshIds, watermark, type Candidate, type Work } from './acquisition-context.ts';
import type { Video } from './provider.ts';
import { isCandidateSourceError } from './discovery-sources.ts';
import { resourceSchemas } from '../../../packages/business-contracts/src/resource-library-v1.ts';
import { hasLongDuration, stageDurationExclusions } from './duration-policy.ts';

export function remember(tokens: string[], value: string | null) {
  if (!value) return tokens;
  const key = hash(value);
  if (tokens.includes(key)) throw new WorkError('RESOURCE_UPSTREAM_INVALID');
  return [...tokens, key].slice(-64);
}
// Pre-upgrade checkpoints only proved keyword and duration matches. A positive
// decision must now also cover source eligibility, language and channel trust.
export type ReviewedCandidate = Candidate & { reviewedAtRevision?: string };
export function qualifies(w: Work, video: Video, country?: string | null) {
  const { settings } = w;
  if (deniedChannel(settings.config, video.channelId, video.channelTitle)) return false;
  const admission =
    settings.theater === 'en'
      ? englishAdmission(
          video,
          country,
          settings.config.verifiedEnglishChannels.includes(video.channelId),
        )
      : null;
  return reviewVideo(video, settings.rules, 'discovery', admission).state === 'published';
}

export async function verify(w: Work, c: ReviewedCandidate) {
  const revision = w.settings.rulesRevision.toString();
  if (
    c.rulesRevision !== revision ||
    c.reviewedAtRevision !== String(w.settings.revision) ||
    (c.qualified && !hasLongDuration(c.durationEvidence ?? null))
  ) {
    delete c.qualified;
    delete c.rejected;
    delete c.ids;
    delete c.playlistToken;
    delete c.playlistTokens;
    delete c.nextPlaylistToken;
    delete c.durationEvidence;
    delete c.evidence;
    c.reviewedAtRevision = String(w.settings.revision);
    c.rulesRevision = revision;
  }
  if (deniedChannel(w.settings.config, c.id, c.metadata?.title)) {
    c.qualified = false;
    c.rejected = true;
  }
  if (c.rejected || c.qualified) return;
  if (!c.uploads) {
    const [entry] = await w.youtube.channels({ id: c.id });
    if (!entry?.uploads || entry.metadata.id !== c.id) {
      c.rejected = true;
      return;
    }
    Object.assign(c, entry);
    return;
  }
  if (
    w.settings.theater === 'en' &&
    c.metadata &&
    englishChannelExcluded({ metadata: c.metadata, country: c.country })
  ) {
    c.rejected = true;
    return;
  }
  if (!c.ids) {
    const page = await w.youtube.playlist(c.uploads, c.playlistToken);
    c.playlistTokens = remember(c.playlistTokens ?? [], page.nextPageToken);
    c.ids = [
      ...new Set(page.items.flatMap((i) => i.contentDetails?.videoId?.match(/^[\w-]{11}$/) ?? [])),
    ];
    c.nextPlaylistToken = page.nextPageToken;
    return;
  }
  const ids = c.ids;
  const known = ids.length
    ? await w.db
        .select({
          id: videos.id,
          metadata: videos.metadata,
          durationSeconds: videos.durationSeconds,
          viewCount: videos.viewCount,
        })
        .from(videos)
        .innerJoin(
          discoveries,
          and(eq(discoveries.theater, videos.theater), eq(discoveries.videoId, videos.id)),
        )
        .where(
          and(
            eq(videos.theater, w.settings.theater),
            eq(videos.channelId, c.id),
            inArray(videos.id, ids),
            eq(videos.available, true),
            sql`${videos.sourceHold} is null`,
            inArray(videos.state, ['candidate', 'published']),
            sql`${discoveries.reviewSummary}->'evidence' @> '{"public":true,"live":false,"shorts":false}'::jsonb`,
          ),
        )
    : [];
  const evidence = known.find((v) => {
    if (!hasLongDuration(v.durationSeconds)) return false;
    const raw = resourceSchemas.Video.strip().safeParse(v.metadata);
    if (!raw.success || raw.data.id !== v.id || raw.data.channelId !== c.id) return false;
    return qualifies(
      w,
      {
        ...raw.data,
        durationSeconds: v.durationSeconds,
        viewCount: v.viewCount,
        audioLanguage:
          typeof v.metadata._audioLanguage === 'string' ? v.metadata._audioLanguage : null,
        // Legacy language may have come from text. Never promote it to audio evidence.
        textLanguage:
          typeof v.metadata._textLanguage === 'string'
            ? v.metadata._textLanguage
            : raw.data.language,
        eligibility: { public: true, live: false, shorts: false, needsFormatReview: false },
      },
      c.country,
    );
  });
  const fresh = evidence ? [] : await freshIds(w.db, w.settings.theater, ids, watermark(w));
  const items = fresh.length ? await w.youtube.videos(fresh) : [];
  stageDurationExclusions(w, items);
  const matched = evidence ?? items.find((v) => v.channelId === c.id && qualifies(w, v, c.country));
  if (matched) {
    c.evidence = matched.id;
    c.durationEvidence = matched.durationSeconds ?? undefined;
    c.qualified = true;
    return;
  }
  const scheduled = w.params.purpose === 'scheduled-discovery-v2';
  const promising =
    scheduled &&
    c.metadata &&
    matchRules(
      { ...c.metadata, durationSeconds: null, viewCount: null },
      w.settings.rules.map((rule) => ({
        ...rule,
        minDuration: null,
        maxDuration: null,
        minViews: null,
      })),
    ).length > 0;
  if (c.nextPlaylistToken && (!scheduled || (!c.playlistToken && promising))) {
    c.playlistToken = c.nextPlaylistToken;
    delete c.ids;
  } else c.rejected = true;
}
export async function verifyDiscoveryCandidate(w: Work, candidate: Candidate) {
  try {
    await verify(w, candidate);
  } catch (error) {
    if (!isCandidateSourceError(error, candidate)) throw error;
    candidate.rejected = true;
    w.counts.unavailable++;
  }
}
export async function knownChannel(w: Work, id: string) {
  const [row] = await w.db
    .select()
    .from(channels)
    .where(and(eq(channels.theater, w.settings.theater), eq(channels.id, id)));
  return row;
}
