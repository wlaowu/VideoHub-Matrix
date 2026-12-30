import {
  catalogSchema,
  previewSchema,
  type Catalog,
  type Creator,
  type Preview,
} from '../../api/collection';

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

export function validPreview(value: Preview) {
  return previewSchema.safeParse(value).success;
}
export function validCatalog(value: Catalog) {
  return (
    catalogSchema.safeParse(value).success && (value.pages === 0) === (value.items.length === 0)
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
export function previewStatus(preview: Preview, rows: Creator[], station: string) {
  const row = rows.find((c) => c.uid === preview.uid);
  if (
    (row?.catalog && row.catalog.secUserId !== preview.secUserId) ||
    rows.some((c) => c.catalog?.secUserId === preview.secUserId && c.uid !== preview.uid)
  )
    return 'conflict';
  if (preview.blocked || row?.catalog?.blocked) return 'blocked';
  return !row?.workstationId ? 'available' : row.workstationId === station ? 'mine' : 'other';
}

export function catalogAction(catalog: Catalog) {
  if (catalog.blocked || catalog.status === 'COMPLETE') return;
  if (catalog.pages === 0) return '读取首屏';
  if (catalog.screening === 'PASSED') return '继续采集';
}
