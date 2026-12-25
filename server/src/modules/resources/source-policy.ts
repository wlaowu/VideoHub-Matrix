import {
  defaultSourceBrands,
  type ResourceSettings,
} from '../../../packages/business-contracts/src/resource-library-v1.ts';

type Config = Pick<ResourceSettings, 'sourcePolicy'>;
export function deniedChannel(config: Config, id: string, title = '') {
  if (config.sourcePolicy?.blockedChannels.includes(id)) return true;
  // An exact publisher name is held for verification. A mention by another
  // creator is never a reason to suspend their entire channel.
  const key = title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ ._-]/gu, '')
    .replace(/official$/u, '');
  return (config.sourcePolicy?.brands ?? defaultSourceBrands).some((b) => b.toLowerCase() === key);
}

export function targetedQuery(config: Config, query: string) {
  const text = query.normalize('NFKC').toLowerCase();
  return (config.sourcePolicy?.brands ?? defaultSourceBrands).some((brand) =>
    new RegExp(
      '(?:^|[^a-z0-9])' +
        (brand.toLowerCase() === 'goodshort'
          ? 'good[-_.]?short'
          : brand.replace(/([a-z0-9])([A-Z])/g, '$1[-_. ]?$2').toLowerCase()) +
        '(?:official|app)?(?![a-z0-9])',
      'u',
    ).test(text),
  );
}
