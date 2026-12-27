import type { Creator, Station } from './useStation';

export type Preview = {
  uid: string;
  secUserId: string;
  displayName: string;
  blocked: boolean;
};
type Work = {
  workId: string;
  title: string;
  episode: number | null;
  publishedAt: string;
  durationMs: number;
  mixId: string | null;
};
export type Catalog = Omit<Preview, 'uid'> & {
  screening: 'PENDING' | 'PASSED';
  status: 'UNREAD' | 'INCOMPLETE' | 'COMPLETE';
  pages: number;
  items: Work[];
};

// undefined is a keyword, null is a malformed link. Inspect the original path
// before any URL normalization could erase credentials, dot segments or escapes.
export function homepageId(input: string) {
  const path = input.match(/^https:\/\/(?:www\.)?douyin\.com(?::443)?(\/.*)$/i)?.[1];
  if (path && !/[\s\u0000-\u001f\\]/u.test(input)) {
    const match = path.match(/^\/user\/([A-Za-z0-9_-]{1,256})\/?(?:[?#].*)?$/);
    if (match) return match[1];
  }
  return /(?:^[a-z][a-z\d+.-]*:|\/\/|douyin\.com|\/user\/)/i.test(input) ? null : undefined;
}

function decimal(value: unknown) {
  return typeof value === 'string' && /^\d{1,256}$/.test(value);
}
function positive(n: number) {
  return Number.isInteger(n) && n >= 1 && n <= 2147483647;
}

function validText(text: unknown) {
  return (
    typeof text === 'string' && /[^\p{White_Space}\uFEFF]/u.test(text) && !text.includes('\u0000')
  );
}
function validWork(item: Work) {
  return (
    decimal(item?.workId) &&
    validText(item.title) &&
    (item.episode === null || positive(item.episode)) &&
    (item.mixId === null || decimal(item.mixId)) &&
    positive(item.durationMs) &&
    typeof item.publishedAt === 'string' &&
    item.publishedAt.length === 24 &&
    new Date(item.publishedAt).toJSON() === item.publishedAt
  );
}

function validProfile(value: Omit<Preview, 'uid'>) {
  return (
    typeof value?.secUserId === 'string' &&
    /^[A-Za-z0-9_-]{1,256}$/.test(value.secUserId) &&
    validText(value.displayName) &&
    typeof value.blocked === 'boolean'
  );
}
export function validPreview(value: Preview) {
  return validProfile(value) && decimal(value.uid);
}
export function validCatalog(value: Catalog) {
  return (
    validProfile(value) &&
    ['PENDING', 'PASSED'].includes(value.screening) &&
    ['UNREAD', 'INCOMPLETE', 'COMPLETE'].includes(value.status) &&
    Number.isSafeInteger(value.pages) &&
    value.pages >= 0 &&
    (value.status !== 'UNREAD' || value.pages === 0) &&
    (value.status !== 'COMPLETE' || value.pages > 0) &&
    Array.isArray(value.items) &&
    (value.pages === 0) === (value.items.length === 0) &&
    value.items.length <= value.pages * 20 &&
    value.items.every(validWork) &&
    new Set(value.items.map((item) => item.workId)).size === value.items.length
  );
}

export function matchesPreview(previous: Preview, current?: Preview | null) {
  return (
    current?.uid === previous.uid &&
    current.secUserId === previous.secUserId &&
    current.displayName === previous.displayName &&
    current.blocked === previous.blocked
  );
}

export function previewStatus(preview: Preview, rows: Creator[], station: Station) {
  const row = rows.find((c) => c.uid === preview.uid);
  if (
    (row?.catalog && row.catalog.secUserId !== preview.secUserId) ||
    rows.some((c) => c.catalog?.secUserId === preview.secUserId && c.uid !== preview.uid)
  )
    return 'conflict';
  if (preview.blocked || row?.catalog?.blocked) return 'blocked';
  return !row?.owner ? 'available' : row.owner === station ? 'mine' : 'other';
}

export function catalogAction(catalog: Catalog) {
  if (catalog.blocked || catalog.status === 'COMPLETE') return;
  if (catalog.pages === 0) return '读取首屏';
  if (catalog.screening === 'PASSED') return '继续采集';
}
