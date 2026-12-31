import { unzipSync } from 'fflate';
import { SaxesParser } from 'saxes';
import { check, fail, identifier, message, type Body } from './input';

export type ImportRow = {
  line: number;
  raw: string;
  type: string;
  value: string;
  duplicateOf?: number;
};
const maxRows = 500;
const kind = new Set(['HANDLE', 'PROFILE', 'VIDEO', 'NICKNAME', 'UID', 'AUTO']);
function parse(raw: string, line: number, mode = 'AUTO'): ImportRow {
  const value = raw.trim();
  const invalid = { line, raw, type: 'INVALID', value: '' };
  if (
    !kind.has(mode) ||
    !value ||
    value.length > 2048 ||
    /[\p{Cc}\p{Cs}]/u.test(value) ||
    /^[+-]?[0-9.]+e[+-]?\d+$/i.test(value)
  )
    return invalid;
  if (mode === 'UID') return /^\d{1,256}$/.test(value) ? { line, raw, type: mode, value } : invalid;
  const links = value.match(/https?:\/\/[^\s，。]+/gi);
  if (links) {
    if (links.length !== 1 || !URL.canParse(links[0])) return invalid;
    const url = new URL(links[0]);
    if (
      url.protocol !== 'https:' ||
      url.port ||
      url.username ||
      url.password ||
      ![
        'douyin.com',
        'www.douyin.com',
        'm.douyin.com',
        'v.douyin.com',
        'www.iesdouyin.com',
      ].includes(url.hostname)
    )
      return invalid;
    const match = /^\/(?:share\/)?(user|video)\/([a-zA-Z0-9_-]{1,256})\/?$/.exec(url.pathname);
    if (!match)
      return url.hostname === 'v.douyin.com' && /^\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname)
        ? { line, raw, type: 'SHORT_LINK', value: url.origin + url.pathname }
        : invalid;
    const type = match[1] === 'user' ? 'PROFILE' : 'VIDEO';
    if ((mode !== 'AUTO' && mode !== type) || (type === 'VIDEO' && !/^\d+$/.test(match[2])))
      return invalid;
    return { line, raw, type, value: match[2] };
  }
  const clean = value.replace(/^@/, '');
  if (!clean || clean.length > 256 || /^[+-]?[0-9.]+e[+-]?\d+$/i.test(clean)) return invalid;
  if (mode === 'VIDEO' && !/^\d+$/.test(clean)) return invalid;
  if (['PROFILE', 'HANDLE'].includes(mode) && !/^[-\w.]+$/.test(clean)) return invalid;
  const type =
    mode !== 'AUTO'
      ? mode
      : value.startsWith('@')
      ? 'AUTO'
      : /^[-\w.]+$/.test(clean)
      ? 'HANDLE'
      : 'NICKNAME';
  return { line, raw, type, value: clean };
}

// Read only the first worksheet, as text. Do not evaluate formulas or recover
// identifiers from numeric cells. Keep the physical row number across blanks.
function workbook(encoded: string): ImportRow[] {
  const bytes = Buffer.from(encoded, 'base64');
  check(bytes.toString('base64') === encoded && bytes.length <= 700000);
  let budget = 4 * 1024 * 1024;
  const targets = new Set(['xl/sharedStrings.xml', 'xl/worksheets/sheet1.xml']);
  const zip = unzipSync(bytes, {
    filter(file) {
      if (!targets.delete(file.name)) return false;
      budget -= file.originalSize;
      check(budget >= 0);
      return true;
    },
  });
  const strings: string[] = [];
  const rows: ImportRow[] = [];
  function sheet(name: string, shared: boolean) {
    if (!zip[name] && shared) return;
    check(!!zip[name]);
    const xml = new TextDecoder('utf-8', { fatal: true }).decode(zip[name]);
    const parser = new SaxesParser({ xmlns: false });
    let line = 0,
      field = '',
      type = '',
      val = '',
      path = '',
      formula = false;
    let columns: Record<string, string> = {},
      bad = false;
    parser.on('doctype', () => fail(400, 'INVALID_INPUT'));
    parser.on('opentag', (tag) => {
      path = tag.name;
      if (path === 'si') val = '';
      if (path === 'row') {
        line = Number(tag.attributes.r);
        columns = {};
        bad = false;
      }
      if (path === 'c') {
        field = String(tag.attributes.r).replace(/\d+$/, '');
        type = String(tag.attributes.t ?? 'n');
        formula = false;
        val = '';
      }
      if (path === 'f') formula = true;
    });
    parser.on('text', (t) => {
      if (path === 't' || path === 'v') val += t;
    });
    parser.on('closetag', (tag) => {
      path = '';
      if (shared && tag.name === 'si') {
        check(strings.length < 10000);
        strings.push(val);
      }
      if (tag.name === 'c' && ['A', 'B'].includes(field)) {
        if (formula || !['inlineStr', 's', 'str'].includes(type) || field in columns) bad = true;
        columns[field] = type === 's' ? strings[Number(val)] ?? '' : val;
      }
      if (tag.name === 'row' && Object.keys(columns).length) {
        rows.push(parse(columns.A ?? '', line, bad ? 'INVALID' : columns.B || 'AUTO'));
        check(rows.length <= maxRows);
      }
    });
    parser.write(xml).close();
  }
  sheet('xl/sharedStrings.xml', true);
  sheet('xl/worksheets/sheet1.xml', false);
  return rows;
}
export async function parseImport(body: Body) {
  const format = body?.format;
  message(body, ['batchId', 'mode', 'format', format === 'ROWS' ? 'rows' : 'content']);
  identifier(body.batchId);
  check(body.mode === undefined || body.mode === 'DISCOVER' || body.mode === 'DIRECT');
  let rows: ImportRow[];
  if (format === 'ROWS') {
    check(Array.isArray(body.rows));
    rows = body.rows.map((r) => {
      check(
        r &&
          typeof r === 'object' &&
          typeof r.raw === 'string' &&
          Object.keys(r).every((k) => ['line', 'raw', 'type'].includes(k)),
      );
      return parse(r.raw, r.line, r.type);
    });
  } else {
    check(typeof body.content === 'string');
    if (format === 'TXT')
      rows = body.content
        .replace(/^\uFEFF/, '')
        .split(/\r\n?|\n/)
        .map((raw, i) => parse(raw, i + 1))
        .filter((row) => row.raw.trim());
    else {
      check(format === 'XLSX');
      try {
        rows = workbook(body.content);
      } catch {
        return fail(400, 'INVALID_INPUT');
      }
    }
  }
  check(rows.length > 0 && rows.length <= maxRows);
  const distinct = new Map<string, number>();
  const lines = new Set<number>();
  for (const row of rows) {
    check(
      Number.isSafeInteger(row.line) &&
        row.line > 0 &&
        row.line <= 1048576 &&
        !lines.has(row.line) &&
        !row.raw.includes('\0'),
    );
    lines.add(row.line);
    if (row.type === 'INVALID') continue;
    const id = row.type + ':' + row.value;
    if (distinct.has(id)) row.duplicateOf = distinct.get(id);
    else distinct.set(id, row.line);
  }
  return rows;
}
