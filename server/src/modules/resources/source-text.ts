export const SOURCE_TEXT_POLICY = 'source-channel-text-v2';
const urlPattern =
  /(?:https?:\/\/|(?:www\.|m\.)?youtube\.com\/)[^\s<>{}\[\]【】（）()"“”'，。；！？]+/giu;
const genericNames = new Set([
  '短剧',
  '短劇',
  '漫剧',
  '漫劇',
  '小说',
  '小說',
  '全集',
  '完结',
  '完結',
  '影视',
  '影視',
  '动画',
  '動畫',
  '剧场',
  '劇場',
  '频道',
  '頻道',
  'ai',
  'drama',
  'dramas',
  'shorts',
  'short',
  'videos',
  'video',
  'movie',
  'movies',
  'tv',
  'studio',
  'studios',
  'official',
  'romance',
  'full',
  'episode',
  'episodes',
  'channel',
  'series',
  'story',
  'stories',
  'film',
  'films',
  'clip',
  'clips',
  'animation',
  'anime',
]);
const variants = [
  '爱愛',
  '剧劇',
  '频頻',
  '华華',
  '龙龍',
  '视視',
  '乐樂',
  '宝寶',
  '儿兒',
  '电電',
  '网網',
  '国國',
  '语語',
  '韩韓',
  '梦夢',
  '说說',
  '无無',
  '双雙',
];
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const namePattern = (name: string) =>
  [...name]
    .map((letter) => {
      if (/\s/u.test(letter)) return '\\s*';
      const group = variants.find((pair) => pair.includes(letter));
      return group ? `[${group}]` : escape(letter);
    })
    .join('');

export function channelLink(value: string) {
  try {
    const url = new URL(/^https?:\/\//iu.test(value) ? value : 'https://' + value);
    return (
      ['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname.toLowerCase()) &&
      !url.username &&
      !url.password &&
      !url.port &&
      /^\/(?:channel\/UC[A-Za-z0-9_-]{22}|@[^/]+|c\/[^/]+|user\/[^/]+)(?:\/(?:featured|videos|shorts|streams|playlists|community|about|live))?\/?$/u.test(
        url.pathname,
      )
    );
  } catch {
    return false;
  }
}

function handlesFrom(text: string) {
  const handles = [];
  for (const value of text.match(urlPattern) ?? []) {
    if (!channelLink(value)) continue;
    const url = new URL(/^https?:\/\//iu.test(value) ? value : 'https://' + value);
    if (url.pathname.startsWith('/@')) {
      try {
        handles.push(decodeURIComponent(url.pathname.slice(2).split('/')[0]));
      } catch {
        /* Invalid URL encoding is not an alias. */
      }
    }
  }
  return handles;
}

function isGenericBrand(brand: string) {
  const lower = brand.toLowerCase();
  if (genericNames.has(lower)) return true;
  const words = lower.split(/\s+/u).filter(Boolean);
  return words.length > 1 && words.every((word) => genericNames.has(word));
}

function bodyBrandPattern(brand: string) {
  const core = namePattern(brand);
  return /\p{Script=Latin}/u.test(brand)
    ? new RegExp(`(?<![\\p{L}\\p{N}\\p{M}])${core}(?![\\p{L}\\p{N}\\p{M}])`, 'giu')
    : new RegExp(core, 'giu');
}

function cleanField(value: string | null | undefined, channelName: string, handles: string[]) {
  const brand = channelName.trim().normalize('NFKC');
  const aliases = [...new Set([brand, ...handles].filter(Boolean))];
  const stripBodyBrand =
    [...brand].length >= 3 && !isGenericBrand(brand) ? bodyBrandPattern(brand) : null;
  const lines = String(value ?? '')
    .split(/\r?\n/u)
    .map((original) => {
      let line = original
        .replace(/\[[^\]\n]*\]\(([^)\s]+)\)/gu, (whole, url) => (channelLink(url) ? '' : whole))
        .replace(urlPattern, (url) => (channelLink(url) ? '' : url));
      for (const alias of aliases) {
        const pattern = namePattern(alias);
        line = line
          .replace(new RegExp(`[#@]\\s*${pattern}(?![\\p{L}\\p{N}\\p{M}_])`, 'giu'), '')
          .replace(new RegExp(`(^|[|｜·•])\\s*${pattern}\\s*(?=$|[|｜·•])`, 'giu'), '$1')
          .replace(new RegExp(`[【\\[（(]\\s*${pattern}\\s*[】\\]）)]`, 'giu'), '');
      }
      if (stripBodyBrand) line = line.replace(stripBodyBrand, '');
      if (line !== original) {
        line = line
          .replace(
            /^(?:欢迎|歡迎|请|請|记得|記得)?\s*(?:订阅|訂閱|关注|關注|subscribe|follow)\s*(?:(?:我们|我們|本)的?)?\s*(?:频道|頻道|channel)?\s*[:：]?\s*$/giu,
            '',
          )
          .replace(
            /(?:频道|頻道)(?:名称|名稱|链接|連結|連接|地址)?\s*[:：]?\s*(?=$|[|｜，。])/gu,
            '',
          )
          .replace(/【\s*】|\[\s*\]|（\s*）|\(\s*\)|《\s*》/gu, '');
      }
      return line
        .replace(/[ \t]{2,}/gu, ' ')
        .replace(/^[\s|｜·•—–:：,，;；-]+|[\s|｜·•—–:：,，;；-]+$/gu, '')
        .trim();
    });
  return lines.filter((line) => line && !/^[\p{P}\p{S}\s]+$/u.test(line)).join('\n');
}

export function cleanResourceSourceText(video: {
  title?: string | null;
  description?: string | null;
  channelTitle?: string | null;
}) {
  const handles = handlesFrom(`${video.title ?? ''}\n${video.description ?? ''}`);
  return {
    title: cleanField(video.title, video.channelTitle ?? '', handles),
    description: cleanField(video.description, video.channelTitle ?? '', handles),
  };
}
