import type { Job } from '../../../../contracts/publisher';
import type { PublicationContent } from '../../../../contracts/publication-copy';

/** Keep reusable templates bound to the eventual publishing channel. */
export function withChannelVariables(template: string): string {
  const sections: string[] = [];
  if (!template.includes('{频道名称}') && !template.includes('{channel_name}'))
    sections.push('{频道名称}');
  sections.push(template);
  if (!template.includes('{频道链接}') && !template.includes('{channel_url}'))
    sections.push('{频道链接}');
  return sections.join('\n\n');
}

/** Imported placeholder titles are not an edited publication to overwrite. */
export function hasPublicationToReplace(job: Job, content: PublicationContent): boolean {
  const additional =
    !!content.body.trim() || content.hashtags.length > 0 || (content.keywords?.length ?? 0) > 0;
  if (!content.title.trim() && !additional) return false;
  const initialTitle =
    job.source_title || job.resource?.title || job.name.replace(/\.(mp4|mkv|webm|mov|flv)$/i, '');
  if (job.publication || additional) return true;
  return content.title !== initialTitle && content.title !== job.name;
}

/** Display the public topics, including manual text. Rust validates the final content. */
export function countPublicationHashtags(
  title: string,
  description: string,
  hashtags: readonly string[] = [],
) {
  const tags = [
    ...new Set(
      hashtags.map((tag) =>
        tag
          .trim()
          .replace(/^[#＃]+/u, '')
          .toLowerCase(),
      ),
    ),
  ];
  const text = [title, description, ...tags.map((tag) => `#${tag}`)].join('\n');
  return [...text.matchAll(/[#＃][\p{L}\p{N}_]+/gu)].length;
}

/** Assemble the editable draft. Existing publication validation still applies when saving. */
export function mergePublicationWords(
  kind: 'tags' | 'keywords',
  current: string,
  incoming: string,
) {
  const separator = kind === 'tags' ? /[\s,，;；]+/u : /[,，\n]+/u;
  const seen = new Set<string>();
  const words: string[] = [];
  for (const part of [current, incoming].flatMap((text) => text.split(separator))) {
    const word = kind === 'tags' ? part.trim().replace(/^[#＃]+/u, '') : part.trim();
    const identity = word.normalize('NFKC').replace(/\s+/gu, ' ').toLowerCase();
    if (!identity || seen.has(identity)) continue;
    seen.add(identity);
    words.push(kind === 'tags' ? `#${word}` : word);
  }
  return words.join(kind === 'tags' ? ' ' : ', ');
}
