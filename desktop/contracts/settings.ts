import { z } from 'zod';

export const settingsSchema = z
  .object({
    schemaVersion: z.literal(1),
    workspaceName: z.string().refine((value) => {
      // Reject controls before trimming, and lone surrogates unsupported by Rust strings.
      if (/[\p{Cc}\p{Cs}]/u.test(value)) return false;
      const length = [...value.trim()].length;
      return length > 0 && length <= 40;
    }, '请输入 1 到 40 个字符的工作区名称。'),
    theme: z.enum(['system', 'light', 'dark']),
  })
  .strict();

export type Settings = z.infer<typeof settingsSchema>;
