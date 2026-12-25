import { releaseMetadata as metadata } from '../../../packages/business-contracts/src/desktop-release';
import { z } from 'zod';
import { AdminError, adminRequest, uploadDesktopRelease } from './api';

const digest = z.string().regex(/^[a-f0-9]{64}$/i);
const timestamp = z.string().refine((value) => Number.isFinite(Date.parse(value)));
const release = z.object({
  id: z.string().min(1),
  version: z.string().min(1),
  sha256: digest,
  size: z.int().positive(),
  notes: z.string(),
  state: z.enum(['draft', 'current', 'history', 'withdrawn']),
  created_at: timestamp,
  published_at: timestamp.nullable(),
});

export const releases = z.object({
  configured: z.boolean(),
  current: z.string().nullable(),
  minimum_version: z.string().nullable(),
  revision: z.union([z.int().nonnegative(), z.bigint().nonnegative()]),
  items: z.array(release),
});

export const statistics = z.object({
  items: z.array(z.object({ version: z.string(), count: z.int().nonnegative() })),
});

export type Release = z.infer<typeof release>;
export type Releases = z.infer<typeof releases>;
export type ReleaseAction =
  { type: 'upload' } | { type: 'publish' | 'withdraw' | 'delete-draft' | 'detail'; item: Release };

async function upload(file: File, json: File) {
  if (!/\.exe$/i.test(file.name) || !/\.json$/i.test(json.name))
    throw new Error('请选择 .exe 安装包和对应的 .json 文件。');
  // Only the companion file is read into memory. The server verifies the digest and signature.
  if (json.size > 64 * 1024) throw new Error('配套 JSON 过大，请选择构建生成的签名文件。');
  let value: unknown;
  try {
    value = JSON.parse(await json.text());
  } catch {
    throw new Error('无法读取配套 JSON，请检查文件格式。');
  }
  const parsed = metadata.safeParse(value);
  if (!parsed.success)
    throw new Error('配套 JSON 无效，请检查产品标识、版本、工作区兼容范围、签名和安装包信息。');
  if (parsed.data.size !== file.size)
    throw new Error('安装包大小与配套 JSON 不符，请重新选择文件。');
  return uploadDesktopRelease(file, value as object);
}

export async function submitRelease(
  action: ReleaseAction,
  revision: Releases['revision'],
  form: FormData,
  mandatory: boolean,
) {
  if (action.type === 'detail') return;
  const result =
    action.type === 'upload'
      ? await upload(form.get('installer') as File, form.get('metadata') as File)
      : await adminRequest(
          '/desktop-releases/' + encodeURIComponent(action.item.id) + '/' + action.type,
          {
            revision,
            ...(action.type === 'publish' && { notes: form.get('notes'), mandatory }),
          },
        );
  if (result.ok !== true) throw new AdminError('ADMIN_PROTOCOL', '未收到操作回执。', 502);
}
