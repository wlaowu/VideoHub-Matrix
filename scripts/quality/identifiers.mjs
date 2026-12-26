import { readFileSync } from 'node:fs';

// The fixture is a normalized archive. Only decimal work IDs, never arbitrary
// provider URLs or metadata, enter the test transport.
const sample = new URL(
  '../../docs/01-六阶段方案/依据/VideoHub-TikHub-App-Web-94871878180-20261224.json',
  import.meta.url,
);

export function textId(value) {
  if (typeof value !== 'string' || !/^[0-9]+$/.test(value)) throw new Error('Invalid work ID');
  return value;
}

function ids(page) {
  if (!Array.isArray(page?.rows)) throw new Error('Invalid work sample');
  return page.rows.map((row) => textId(row?.id));
}

export function sampleIds() {
  const { app, web } = JSON.parse(readFileSync(sample, 'utf8'));
  return [...ids(app), ...ids(web)];
}

export function decodeWorks(raw) {
  if (typeof raw !== 'string') throw new Error('Invalid work sample');
  let page;
  try {
    page = JSON.parse(raw, (key, value, context) =>
      key === 'id' && typeof value === 'number' ? context?.source : value,
    );
  } catch {
    throw new Error('Invalid work sample');
  }
  return ids(page);
}
