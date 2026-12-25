import { z } from 'zod';

export const aiPresetSchema = z.enum([
  'platform',
  'aliyun_bailian',
  'volcengine_ark',
  'deepseek',
  'siliconflow',
  'openai_compatible',
]);
const chatFormat = z.enum(['json_object', 'json_schema']);
const aiChannel = z
  .object({
    preset: aiPresetSchema,
    base_url: z.string().optional(),
    model: z.string().optional(),
    share_text_key: z.boolean().optional(),
    vision: z.boolean().optional(),
    structured_output: chatFormat.optional(),
    image_protocol: z.enum(['generations', 'edits']).optional(),
    image_reference: z.boolean().optional(),
    image_download_host: z.string().optional(),
  })
  .strict();
export const aiChannelsSchema = z.object({ text: aiChannel, image: aiChannel }).strict();
const aiChannelStatus = z
  .object({
    preset: aiPresetSchema,
    has_key: z.boolean(),
    vision: z.boolean(),
    structured_output: chatFormat.nullable(),
  })
  .strict();
export const aiChannelsStatusSchema = z
  .object({ text: aiChannelStatus, image: aiChannelStatus })
  .strict();
export const aiChannelKeysSchema = z
  .object({ text: z.string().optional(), image: z.string().optional() })
  .strict();

export const aiRoleSchema = z.enum(['text', 'image']);
export type AiRole = z.infer<typeof aiRoleSchema>;
export type AiPreset = z.infer<typeof aiPresetSchema>;
export type AiChannel = z.infer<typeof aiChannel>;
export type AiChannels = z.infer<typeof aiChannelsSchema>;
export type AiChannelKeys = z.infer<typeof aiChannelKeysSchema>;
