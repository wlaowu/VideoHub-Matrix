import type { Creator, LocalDiscovery } from '../api/collection';
// Inspect the original path before URL normalization could erase credentials,
// dot segments or escapes. An ordinary query has no homepage identifier.
export function homepageId(input: string) {
  const path = input.match(/^https:\/\/(?:www\.)?douyin\.com(?::443)?(\/.*)$/i)?.[1];
  if (path && !/[\s\u0000-\u001f\\]/u.test(input)) {
    const match = path.match(/^\/user\/([A-Za-z0-9_-]{1,256})\/?(?:[?#].*)?$/);
    if (match) return match[1];
  }
  return /(?:^[a-z][a-z\d+.-]*:|\/\/|douyin\.com|\/user\/)/i.test(input) ? null : undefined;
}

export type Kind =
  | 'AUTO'
  | 'KEYWORD'
  | 'ACCOUNT'
  | 'NAME'
  | 'UID'
  | 'PROFILE'
  | 'VIDEO'
  | 'SHORT'
  | 'CHOICE'
  | 'BAD';
export function videoId(input: string) {
  return /[\s\u0000-\u001f\\]/u.test(input)
    ? null
    : (input.match(
        /^https:\/\/(?:www\.)?douyin\.com(?::443)?\/video\/(\d{1,256})\/?(?:[?#].*)?$/i,
      )?.[1] ?? null);
}
export function identify(raw: string, as: Kind = 'AUTO'): { kind: Kind; key: string } {
  const bad = { kind: 'BAD', key: raw } as const;
  if (!raw || raw !== raw.trim() || /[\u0000-\u001f]/u.test(raw) || /^[=+\-]/.test(raw)) return bad;
  const links = raw.match(/https?:\/\/[^\s，。]+/gi);
  if (links && links.length !== 1) return bad;
  const address = links?.[0] ?? raw;
  if (
    links &&
    /^(?:AUTO|SHORT)$/.test(as) &&
    /^https:\/\/v\.douyin\.com\/[A-Za-z0-9_-]+\/?(?:[?#][^\s\\]*)?$/i.test(address)
  )
    return { kind: 'SHORT', key: address.split(/[?#]/)[0] };
  const video = videoId(address),
    profile = homepageId(address);
  if (links && !video && !profile) return bad;
  if (video) return as === 'AUTO' || as === 'VIDEO' ? { kind: 'VIDEO', key: video } : bad;
  if (profile) return as === 'AUTO' || as === 'PROFILE' ? { kind: 'PROFILE', key: profile } : bad;
  if (profile === null || as === 'PROFILE' || as === 'VIDEO' || as === 'BAD') return bad;
  const key = raw.replace(/^@/u, '');
  if (!key || key.length > 256 || (as !== 'NAME' && new TextEncoder().encode(raw).length > 256))
    return bad;
  if (as === 'UID') return /^\d+$/.test(raw) ? { kind: as, key: raw } : bad;
  if (as === 'ACCOUNT') return /^[\w.-]+$/.test(key) ? { kind: as, key } : bad;
  if (as === 'NAME') return { kind: 'NAME', key };
  if (as === 'AUTO' && /^@|^\d+$/.test(raw)) return { kind: 'CHOICE', key };
  return { kind: 'KEYWORD', key: raw };
}
export function candidates(
  value: ReturnType<typeof identify>,
  rows: Creator[],
  pages: LocalDiscovery['pages'],
) {
  const matching = new Set(
    pages
      .flatMap((p) => p.hits)
      .filter((h) =>
        value.kind === 'ACCOUNT'
          ? h.account === value.key
          : value.kind === 'NAME'
            ? h.name?.includes(value.key)
            : h.workId === value.key,
      )
      .map((h) => h.uid),
  );
  return rows.filter((c) => {
    switch (value.kind) {
      case 'VIDEO':
        return matching.has(c.uid) || c.catalog?.items.some((w) => w.workId === value.key);
      case 'NAME':
        return matching.has(c.uid) || c.catalog?.displayName.includes(value.key);
      case 'ACCOUNT':
        return matching.has(c.uid);
      case 'PROFILE':
        return c.catalog?.secUserId === value.key;
      case 'UID':
        return c.uid === value.key;
      default:
        return false;
    }
  });
}

// One-hop co-occurrence in already confirmed discovery pages, never a
// substitute for an authorized related-posts request or automatic claim.
export function related(workId: string, pages: LocalDiscovery['pages']) {
  const seeds = pages.filter(
    (p) => !p.query.startsWith('SIMILAR:') && p.hits.some((h) => h.workId === workId),
  );
  const owners = new Set(
    seeds
      .flatMap((p) => p.hits)
      .filter((h) => h.workId === workId)
      .map((h) => h.uid),
  );
  if (owners.size !== 1) return [];
  const seen = new Set(owners);
  return seeds
    .flatMap((p) => p.hits)
    .filter((h) => {
      if (seen.has(h.uid)) return false;
      seen.add(h.uid);
      return true;
    });
}
