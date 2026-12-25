import type { ResourceRule } from '../../../packages/business-contracts/src/resource-library-v1.ts';
import type { Video, Entry } from './provider.ts';
import { durationExclusion } from './duration-policy.ts';
export const normalized = (value: unknown) =>
  String(value ?? '')
    .normalize('NFKC')
    .toLowerCase();
type RuleVideo = Pick<Video, 'title' | 'description' | 'durationSeconds' | 'viewCount'>;
function withinLimits(video: RuleVideo, rule: ResourceRule) {
  return (
    (rule.minDuration === null ||
      (video.durationSeconds !== null && video.durationSeconds >= rule.minDuration)) &&
    (rule.maxDuration === null ||
      (video.durationSeconds !== null && video.durationSeconds <= rule.maxDuration)) &&
    (rule.minViews === null ||
      (video.viewCount !== null && BigInt(video.viewCount) >= BigInt(rule.minViews)))
  );
}
export function matchRules(video: RuleVideo, rules: ResourceRule[]) {
  const title = normalized(video.title);
  return rules
    .filter((rule) => rule.enabled)
    .sort((a, b) => Number(b.genre === 'ai_animation') - Number(a.genre === 'ai_animation'))
    .flatMap((rule) => {
      const haystack =
        rule.field === 'title' ? title : title + '\n' + normalized(video.description);
      if (rule.exclude.some((term) => containsTerm(title, term))) return [];
      const terms = rule.include.find((group) =>
        group.every((term) => containsTerm(haystack, term)),
      );
      if (!terms || !withinLimits(video, rule)) return [];
      return [{ ruleId: rule.id, ruleName: rule.name, terms, genre: rule.genre }];
    });
}

export function classify(video: Video, rules: ResourceRule[], source: string, automatic: boolean) {
  if (durationExclusion(video))
    return {
      matches: [],
      reasons: ['format_review'],
      state: 'rejected' as const,
      genre: undefined,
    };
  const effective =
    source === 'latest' ? rules.map((rule) => ({ ...rule, minViews: null })) : rules;
  const matches = matchRules(video, effective);
  const titles = matchRules(
    video,
    effective.map((rule) => ({ ...rule, field: 'title' })),
  );
  // Explicit animated formats take precedence over AI production tags. Preserve
  // ordinary rule order when both live action and animation are just keywords.
  const animated = (text: string) =>
    /\b(?:animated|animation|anime|donghua|motion comics?)\b|(?:ai|3d)\s*(?:漫[剧劇]|动[画漫]|動[畫漫])|动态漫|動態漫/u.test(
      normalized(text),
    );
  const animation =
    (animated(video.title) && titles.find((m) => m.genre === 'animation')) ||
    (!titles.length && animated(video.description) && matches.find((m) => m.genre === 'animation'));
  const reasons = [];
  if (!video.title.trim()) reasons.push('missing_title');
  if (!video.thumbnail) reasons.push('missing_thumbnail');
  if (!video.eligibility.public) reasons.push('source_unconfirmed');
  if (!titles.length) reasons.push('title_not_matched');
  if (!matches.length) reasons.push('rules_not_matched');
  const state: 'published' | 'rejected' = reasons.length ? 'rejected' : 'published';
  return {
    matches,
    reasons,
    state,
    genre: (
      animation ||
      matches.find((m) => m.genre === 'ai_animation') ||
      (automatic && titles[0]) ||
      matches[0]
    )?.genre,
  };
}

function containsTerm(text: string, term: string) {
  const token = normalized(term);
  if (!/^[a-z0-9]+(?:[ -]+[a-z0-9]+)*$/.test(token)) return text.includes(token);
  const words = token.split(/[ -]+/).join('[\\s-]+');
  return new RegExp('(?<![\\p{L}\\p{N}])' + words + '(?![\\p{L}\\p{N}])', 'u').test(text);
}
const nonLatin = /(?=\p{L})(?!\p{Script=Latin})/u;
const excludedCountries = new Set(['IN', 'PK', 'BD', 'NG', 'GH']);
const subtitles = /\b(?:eng(?:lish)?[\s-]*sub(?:title)?s?|subbed|subtitles?|cc)\b/u;
const englishDub = /\b(?:eng(?:lish)?[\s-]*dub(?:bed)?|dubbed in english)\b/u;
const foreignOriginal = /\b(?:[ck][ -]?drama|(?:chinese|korean) (?:short )?drama)\b/u;
const competingLanguage =
  /\b(?:español|espanol|película completa|capítulos completos|dublado|legendado|épisodes complets|(?:hindi|urdu|spanish|french|portuguese) dubbed)\b/u;
const nonDrama =
  /\b(?:vlogs?|reactions?|recaps?|trailers?|teasers?|news|podcasts?|interviews?|gameplay|behind[ -]the[ -]scenes|(?:movie|film|drama|ending|episode) (?:explained|breakdown|review))\b/u;
const isEnglish = (language: string | null) => /^en(?:-|$)/i.test(language ?? '');

export function englishChannelExcluded(
  entry: Pick<Entry, 'country'> & { metadata: { title?: unknown } },
) {
  const title = normalized(entry.metadata.title);
  return (
    (nonLatin.test(title) && !/[a-z]{3}/.test(title)) || excludedCountries.has(entry.country ?? '')
  );
}

export function englishAdmission(video: Video, country: unknown, verified: boolean) {
  const title = normalized(video.title),
    description = normalized(video.description);
  const combined = title + '\n' + description;
  const evidence = [
    typeof country === 'string' ? '频道地区 ' + country : '未提供频道地区',
    video.audioLanguage ? '默认音轨 ' + video.audioLanguage : '未提供默认音轨',
  ];
  if (video.textLanguage) evidence.push('默认文字语言 ' + video.textLanguage);
  if (verified) evidence.push('已核验频道 ID');
  const audio = isEnglish(video.audioLanguage);
  const dubbed = englishDub.test(combined);
  // Ignore bracketed original names only for an explicitly English audio track.
  const mainTitle = audio
    ? title.replace(/[【《(\[][^】》)\]\n]{1,80}[】》)\]]/gu, (part) =>
        nonLatin.test(part) ? ' ' : part,
      )
    : title;
  const blocked =
    englishChannelExcluded({
      metadata: { title: video.channelTitle },
      country: typeof country === 'string' ? country : null,
    }) ||
    nonLatin.test(mainTitle) ||
    /\b(?:nollywood|bollywood|pakistani drama|nigerian drama)\b/u.test(combined);
  // An English audio track can coexist with credits in another script,
  // original-country tags and closed captions. The subtitle and commentary
  // paths below never infer or change the video's audio language.
  const narrative =
    /\b(?:he|she|his|her|they|their|wife|husband|bride|heiress|married|betrayed|revenge|billionaire|werewolf)\b/u.test(
      title,
    ) &&
    /\b(?:the|a|an|was|her|his|their|to|for|with|after|from|in|and|my|of)\b/u.test(title) &&
    (title.match(/[a-z]+/g)?.length ?? 0) >= 4;
  const format = /^(?:vertical|short|mini) drama\s+full (?:movie|episodes)\s*$/u.test(title.trim());
  const verifiedStory = verified && narrative;
  const inferredEnglish =
    !video.audioLanguage &&
    (!video.textLanguage || isEnglish(video.textLanguage)) &&
    !competingLanguage.test(combined) &&
    !/\b(?:no|not) eng(?:lish)?[ -]*dub(?:bed)?\b/u.test(combined) &&
    ((dubbed && (narrative || /\b(?:drama|episodes?|movie|series)\b/u.test(title))) ||
      (!subtitles.test(combined) &&
        !foreignOriginal.test(combined) &&
        !nonLatin.test(description) &&
        (verifiedStory || format)));
  const commentary = /\breviews?\s*(?:&|and)\s*explain(?:ed)?\b/u.test(title) && narrative;
  if (commentary) evidence.push('英文剧情解说标题，保留原音轨');
  // Require both the named subtitle language and an English title locale.
  // Generic CC, missing metadata and negative claims do not establish subtitles.
  const subtitled =
    narrative &&
    isEnglish(video.textLanguage) &&
    /\beng(?:lish)?[ -]*sub(?:title)?s?\b/u.test(title) &&
    !/\b(?:no|not|without) eng(?:lish)?[ -]*sub/u.test(combined);
  if (subtitled && !audio) evidence.push('英文剧情标题与英文字幕标注，保留原音轨');
  const review =
    !/[a-z]{2}/.test(mainTitle) || !(audio || inferredEnglish || commentary || subtitled);
  const unrelated = nonDrama.test(title);
  if (inferredEnglish)
    evidence.push(
      dubbed ? '明确英配标注' : verifiedStory ? '已核验频道英文剧情标题' : '英文完整剧集标题',
    );
  if (unrelated) evidence.push('标题命中非剧集内容');
  if (review) evidence.push('音轨或文字不符合英文剧场要求');
  return {
    blocked,
    review,
    evidence,
    unrelated,
    allowNarrative: audio || commentary || subtitled || (inferredEnglish && narrative),
  };
}

// Only the title match may be waived. A real genre hit and all hard source
// checks remain mandatory for every video, including verified channels.
export function reviewVideo(
  video: Video,
  rules: ResourceRule[],
  source: string,
  admission: ReturnType<typeof englishAdmission> | null,
) {
  const result = classify(video, rules, source, true);
  const reasons = [...result.reasons];
  if (admission) {
    if (admission.blocked || admission.review) reasons.push('language_mismatch');
    if (admission.unrelated) {
      if (!reasons.includes('rules_not_matched')) reasons.push('rules_not_matched');
    } else if (admission.allowNarrative && result.matches.length) {
      const index = reasons.indexOf('title_not_matched');
      if (index !== -1) reasons.splice(index, 1);
    }
  }
  const state: 'published' | 'rejected' = reasons.length ? 'rejected' : 'published';
  return { ...result, state, reasons };
}
