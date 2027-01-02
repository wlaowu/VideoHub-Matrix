import { identify, type Kind } from '../domain/discovery';

// Parse the selected file in memory. Only the first worksheet and shared
// strings are read. Never resolve relationships, external links or formulas.
const utf8 = new TextDecoder('utf-8', { fatal: true });
const invalid = () =>
  new Error('请检查文件格式。支持 UTF-8 TXT 或普通 Excel .xlsx，最多 500 行、100 KiB。');
type Raw = { line: number; raw: string; type: string };
const max = 100 * 1024;
function parseXml(bytes: Uint8Array) {
  const source = utf8.decode(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw invalid();
  const doc = new DOMParser().parseFromString(source, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw invalid();
  return doc;
}
async function sheet(bytes: Uint8Array): Promise<Raw[]> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const short = (at: number) => view.getUint16(at, true),
    long = (at: number) => view.getUint32(at, true);
  let end = bytes.length - 22;
  while (end >= Math.max(0, bytes.length - 65557) && long(end) !== 0x06054b50) end--;
  if (
    end < 0 ||
    long(end) !== 0x06054b50 ||
    short(end + 10) > 512 ||
    short(end + 20) + 22 + end !== bytes.length
  )
    throw invalid();
  const parts = new Map<string, Document>();
  let pos = long(end + 16);
  for (let i = 0; i < short(end + 10); i++) {
    if (long(pos) !== 0x02014b50) throw invalid();
    const name = utf8.decode(bytes.subarray(pos + 46, pos + 46 + short(pos + 28)));
    const at = long(pos + 42),
      size = long(pos + 20),
      expanded = long(pos + 24),
      method = short(pos + 10),
      flags = short(pos + 8),
      crc = long(pos + 16);
    pos += 46 + short(pos + 28) + short(pos + 30) + short(pos + 32);
    if (!['xl/worksheets/sheet1.xml', 'xl/sharedStrings.xml'].includes(name)) continue;
    if (
      parts.has(name) ||
      expanded > 4 * 1024 * 1024 ||
      flags & 1 ||
      long(at) !== 0x04034b50 ||
      ![0, 8].includes(method) ||
      short(at + 8) !== method
    )
      throw invalid();
    const start = at + 30 + short(at + 26) + short(at + 28);
    if (start + size > end) throw invalid();
    const part = bytes.slice(start, start + size);
    const stream = new Blob([part]).stream();
    const reader = (
      method === 8 ? stream.pipeThrough(new DecompressionStream('deflate-raw')) : stream
    ).getReader();
    const unpacked = new Uint8Array(expanded);
    let n = 0,
      check = 0xffffffff;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (n + value.length > expanded) {
        await reader.cancel();
        throw invalid();
      }
      unpacked.set(value, n);
      n += value.length;
      for (const b of value) {
        check ^= b;
        for (let k = 0; k < 8; k++) check = (check >>> 1) ^ (check & 1 ? 0xedb88320 : 0);
      }
    }
    if (n !== expanded || ~check >>> 0 !== crc) throw invalid();
    parts.set(name, parseXml(unpacked));
  }
  const xml = parts.get('xl/worksheets/sheet1.xml');
  if (!xml) throw invalid();
  const text = (node: Element) =>
    Array.from(node.getElementsByTagNameNS('*', 't'), (t) => t.textContent ?? '').join('');
  const strings = Array.from(
    parts.get('xl/sharedStrings.xml')?.getElementsByTagNameNS('*', 'si') ?? [],
    text,
  );
  const out: Raw[] = [];
  let previous = 0;
  for (const r of Array.from(xml.getElementsByTagNameNS('*', 'row'))) {
    const line = Number(r.getAttribute('r') ?? previous + 1);
    if (!Number.isInteger(line) || line <= previous || line > 1048576) throw invalid();
    previous = line;
    const cells = new Map<string, string>();
    let unsafe = false;
    for (const c of Array.from(r.getElementsByTagNameNS('*', 'c'))) {
      const col = c.getAttribute('r')?.match(/^([AB])\d+$/)?.[1];
      if (!col) continue;
      const t = c.getAttribute('t') ?? 'n',
        v = c.getElementsByTagNameNS('*', 'v')[0]?.textContent ?? '';
      const formula = c.getElementsByTagNameNS('*', 'f')[0];
      const value = formula
        ? '=' + (formula.textContent ?? '')
        : t === 's' && /^\d+$/.test(v)
          ? strings[Number(v)]
          : t === 'inlineStr'
            ? text(c)
            : v;
      // Even plausible numbers can already have lost leading zeros in Excel.
      if (
        formula ||
        cells.has(col) ||
        value === undefined ||
        (value && !['s', 'inlineStr', 'str'].includes(t))
      )
        unsafe = true;
      cells.set(col, value ?? v);
    }
    if (cells.get('A') || unsafe)
      out.push({ line, raw: cells.get('A') ?? '', type: unsafe ? '!' : (cells.get('B') ?? '') });
  }
  return out;
}
const kinds = new Map<string, Kind>([
  ['UID', 'UID'],
  ['抖音号', 'ACCOUNT'],
  ['昵称', 'NAME'],
  ['主页', 'PROFILE'],
  ['视频', 'VIDEO'],
]);
export async function readImport(file: File, split = false) {
  if (!/\.(xlsx|txt)$/i.test(file.name) || file.size > (split ? 2 * 1024 * 1024 : max))
    throw invalid();
  const bytes = await file.arrayBuffer();
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const id = Array.from(hash, (v) => v.toString(16).padStart(2, '0')).join('');
  const inputs = /\.xlsx$/i.test(file.name)
    ? await sheet(new Uint8Array(bytes))
    : utf8
        .decode(bytes)
        .split(/\r\n?|\n/)
        .flatMap((s, index) => {
          const [raw, type = '', ...other] = s.split('\t');
          return s ? [{ line: index + 1, raw, type: other.length ? '!' : type }] : [];
        });
  if (!inputs.length || inputs.length > (split ? 5000 : 500)) throw invalid();
  const seen = new Map<string, number>();
  const rows = inputs.map(({ line, raw, type }) => {
    const parsed = identify(raw, type ? (kinds.get(type) ?? 'BAD') : 'AUTO');
    const kind = parsed.kind === 'KEYWORD' ? 'CHOICE' : parsed.kind;
    const identity = JSON.stringify([kind, parsed.key]);
    const duplicate = seen.get(identity);
    if (!duplicate && kind !== 'BAD') seen.set(identity, line);
    return { line, raw, kind, key: parsed.key, duplicate } as const;
  });
  return { id, rows };
}
export type ImportBatch = Awaited<ReturnType<typeof readImport>>;

// Batch identity includes both purpose and part. The original file and all
// duplicate-to-first-line relationships remain available for local review.
export function partitionImport(batch: ImportBatch, mode: 'DISCOVER' | 'DIRECT') {
  type Part = Extract<import('./collection').CollectionCommand, { action: 'importBatch' }>;
  const types: Record<string, string> = {
    UID: 'UID',
    ACCOUNT: 'HANDLE',
    NAME: 'NICKNAME',
    PROFILE: 'PROFILE',
    VIDEO: 'VIDEO',
    CHOICE: 'AUTO',
    SHORT: 'AUTO',
  };
  const encoder = new TextEncoder();
  const size = (input: unknown) => encoder.encode(JSON.stringify(input)).byteLength;
  const result: Part[] = [];
  function next() {
    const batchId = `file-${batch.id}-${mode}-${result.length + 1}`;
    const part: Part = { action: 'importBatch', batchId, mode, format: 'ROWS', rows: [] };
    result.push(part);
    return { part, bytes: size({ version: 1, batchId, mode, format: 'ROWS', rows: [] }) };
  }
  let current = next();
  for (const row of batch.rows) {
    if (row.kind === 'BAD' || encoder.encode(row.raw).byteLength > 4096) continue;
    const entry = { line: row.line, raw: row.raw, type: types[row.kind] ?? 'AUTO' };
    const bytes = size(entry);
    if (current.bytes + bytes + 1 >= max || current.part.rows.length === 500) current = next();
    current.bytes += bytes + (current.part.rows.length ? 1 : 0);
    current.part.rows.push(entry);
  }
  return result.filter((v) => v.rows.length > 0);
}
