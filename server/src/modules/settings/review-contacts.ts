import { inflateSync } from 'node:zlib';
import { and, eq, sql } from 'drizzle-orm';
import { decode as decodeJpeg } from 'jpeg-js';
import { PNG } from 'pngjs';
import { z } from 'zod';
import type { Db, Tx } from '../../db/client.ts';
import { reviewContacts } from '../../db/schema/youtube.ts';
import { HttpFailure } from '../../http/failure.ts';
import { imageMime } from './contact-image.ts';

const maxBytes = 256 * 1024;
const maxImageLength = 4 * Math.ceil(maxBytes / 3) + 'data:image/jpeg;base64,'.length;
const dimensionsFit = (width: number, height: number) =>
  width >= 1 && height >= 1 && width <= 1024 && height <= 1024;

function validatePng(bytes: Buffer) {
  const width = bytes.readUInt32BE(16),
    height = bytes.readUInt32BE(20);
  if (!dimensionsFit(width, height)) return false;
  const depth = bytes[24],
    channels = [1, 0, 3, 1, 2, 0, 4][bytes[25]];
  const passes = bytes[28]
    ? [
        [0, 0, 8, 8],
        [4, 0, 8, 8],
        [0, 4, 4, 8],
        [2, 0, 4, 4],
        [0, 2, 2, 4],
        [1, 0, 2, 2],
        [0, 1, 1, 2],
      ]
    : [[0, 0, 1, 1]];
  let scanBytes = 0;
  for (const [x, y, dx, dy] of passes) {
    const columns = Math.ceil((width - x) / dx),
      rows = Math.ceil((height - y) / dy);
    if (columns > 0 && rows > 0)
      scanBytes += rows * (1 + Math.ceil((columns * depth * channels) / 8));
  }
  const data: Buffer[] = [];
  for (let offset = 8; offset < bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    if (bytes.toString('ascii', offset + 4, offset + 8) === 'IDAT')
      data.push(bytes.subarray(offset + 8, offset + 8 + length));
    offset += length + 12;
  }
  // The PNG decoder inflates interlaced streams without an output cap.
  if (inflateSync(Buffer.concat(data), { maxOutputLength: scanBytes }).length !== scanBytes)
    return false;
  PNG.sync.read(bytes, { checkCRC: true });
  return true;
}

function validateJpeg(bytes: Buffer) {
  // Find the frame dimensions before handing the data to the decoder.
  let offset = 2;
  while (offset + 3 < bytes.length) {
    if (bytes[offset++] !== 0xff) return false;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xda || offset + 2 > bytes.length) return false;
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length) return false;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (
        length < 8 ||
        !dimensionsFit(bytes.readUInt16BE(offset + 5), bytes.readUInt16BE(offset + 3))
      )
        return false;
      const decoded = decodeJpeg(bytes, {
        tolerantDecoding: false,
        maxResolutionInMP: 1.05,
        maxMemoryUsageInMB: 32,
      });
      return dimensionsFit(decoded.width, decoded.height);
    }
    offset += length;
  }
  return false;
}

function validContactImage(value: string) {
  const comma = value.indexOf(',');
  if (comma < 0) return false;
  const header = value.slice(0, comma);
  if (header !== 'data:image/png;base64' && header !== 'data:image/jpeg;base64') return false;
  const encoded = value.slice(comma + 1);
  const bytes = Buffer.from(encoded, 'base64');
  if (!bytes.length || bytes.length > maxBytes || bytes.toString('base64') !== encoded)
    return false;
  try {
    const mime = imageMime(bytes);
    if (!mime || header !== 'data:' + mime + ';base64') return false;
    return mime === 'image/png' ? validatePng(bytes) : validateJpeg(bytes);
  } catch {
    return false;
  }
}

const messageText = (max: number) =>
  z
    .string()
    .trim()
    .max(2 * max)
    .refine((value) => value.isWellFormed() && !value.includes('\0') && [...value].length <= max);
const inputSchema = z.strictObject({
  revision: z.union([z.number().int().transform(BigInt), z.bigint()]).pipe(
    z
      .bigint()
      .positive()
      .max(2n ** 63n - 1n),
  ),
  message: messageText(300),
  items: z
    .array(z.strictObject({ label: messageText(32), image: z.string().max(maxImageLength) }))
    .max(8),
});

const fields = {
  revision: reviewContacts.revision,
  message: reviewContacts.message,
  items: reviewContacts.items,
};

export async function readReviewContacts(db: Db | Tx) {
  const [row] = await db.select(fields).from(reviewContacts).where(eq(reviewContacts.id, 1));
  if (!row) throw new Error('REVIEW_CONTACTS_MISSING');
  return row;
}

function invalid(message: string) {
  return new HttpFailure(400, 'REVIEW_CONTACTS_INVALID', undefined, message);
}

export async function saveReviewContacts(ctx: { db: Db }, input: unknown) {
  const result = inputSchema.safeParse(input);
  if (!result.success) throw invalid('请核对提示语、二维码名称及图片大小。');
  const { revision, message, items } = result.data;
  if (items.length && !message) throw invalid('请填写提示语，最多 300 个字。');
  for (const item of items) {
    if (!item.label) throw invalid('请为每个二维码填写名称，最多 32 个字。');
    if (!validContactImage(item.image))
      throw invalid('二维码图片无法读取，请重新选择 PNG 或 JPG 图片。');
  }

  const [row] = await ctx.db
    .update(reviewContacts)
    .set({ revision: sql`${reviewContacts.revision} + 1`, message, items })
    .where(and(eq(reviewContacts.id, 1), eq(reviewContacts.revision, revision)))
    .returning(fields);
  if (!row)
    throw new HttpFailure(
      409,
      'REVIEW_CONTACTS_REVISION_CHANGED',
      undefined,
      '其他管理员已修改联系方式，请刷新页面后再编辑。',
    );
  return row;
}
