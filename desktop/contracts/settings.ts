import { z } from 'zod';

export const settingsSchema = z
  .object({
    schemaVersion: z.literal(1),
    workspaceName: z
      .string()
      .refine(
        (value) =>
          value.trim().length > 0 &&
          [...value.trim()].length <= 40 &&
          !/[\u0000-\u001f\u007f-\u009f]/.test(value),
        '请输入 1 到 40 个字符的工作区名称。',
      ),
    theme: z.enum(['system', 'light', 'dark']),
  })
  .strict();

export type Settings = z.infer<typeof settingsSchema>;
