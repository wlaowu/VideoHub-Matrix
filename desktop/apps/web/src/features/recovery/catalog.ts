import {
  catalogSchema,
  previewSchema,
  type Catalog,
  type Creator,
  type Preview,
} from '../../api/collection';

export { homepageId } from '../../domain/discovery';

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
  if (catalog.blocked) return;
  if (catalog.status === 'COMPLETE') {
    if (catalog.pages > 0 && (catalog.screening === 'PASSED' || catalog.manualContinue))
      return '从最新页复查';
    return;
  }
  if (catalog.pages === 0) return '读取首屏';
  if (catalog.screening === 'PASSED' || catalog.manualContinue) return '继续采集';
}

// Only a confirmed terminal page can start a fresh check without a successor.
export function creatorCatalogAction({ catalog, nextPosition }: Creator) {
  if (!catalog || (catalog.status === 'COMPLETE' ? nextPosition !== null : !nextPosition)) return;
  return catalogAction(catalog);
}
