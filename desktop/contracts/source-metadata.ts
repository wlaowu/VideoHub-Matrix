import { z } from 'zod';

export const resourceTextPolicySchema = z.enum(['ai_source_cleanup_v1', 'material_modes_v1']);
export const materialModeSchema = z.enum(['reuse_source', 'ai_regenerate']);
export type MaterialMode = z.infer<typeof materialModeSchema>;
export const materialModeLabels: Record<MaterialMode, string> = {
  reuse_source: '沿用原素材',
  ai_regenerate: 'AI重新生成',
};

export const sourceModeSchema = z.enum(['channel_rules', 'source_with_channel', 'source_original']);
export type SourceMode = z.infer<typeof sourceModeSchema>;
export const sourceModeLabels: Record<SourceMode, string> = {
  channel_rules: '按频道规则处理',
  source_with_channel: '原资料加本频道模板',
  source_original: '完整沿用原资料',
};
export const sourceMetadataSchema = z
  .object({
    identity: z
      .object({
        channel_id: z.string().nullable(),
        uploader: z.string().nullable(),
        uploader_id: z.string().nullable(),
        uploader_url: z.string().nullable(),
      })
      .strict()
      .optional(),
    source_id: z.string(),
    title: z.string().max(20000).nullable(),
    description: z.string().max(20000).nullable(),
    thumbnail: z.string().max(8192).nullable(),
    tags: z.array(z.string().max(1000)).max(1000).nullable(),
    channel: z.string().max(500).nullable(),
    channel_url: z.string().max(8192).nullable(),
    fetched_at: z.number().finite(),
  })
  .strict();
