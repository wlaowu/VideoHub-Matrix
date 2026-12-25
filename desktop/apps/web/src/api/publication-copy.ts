import { invoke } from '@tauri-apps/api/core';
import { z } from 'zod';
import { publisherGenerationReceiptSchema } from '../../../../contracts/publisher-billing';
import { jobSchema } from '../../../../contracts/publisher';
import {
  paidRequestSchema,
  publicationCommandSchema,
  publicationDraftSchema,
  publicationSettingsSchema,
  sourceKeywordPlanSchema,
  type PublicationCommand,
} from '../../../../contracts/publication-copy';

const replySchema = z
  .object({
    paid_requests: z.array(paidRequestSchema).optional(),
    source_poster_available: z.boolean().optional(),
    cover_recovery_available: z.boolean().optional(),
    conversion_fingerprint: z.string().optional(),
    generation_receipt: publisherGenerationReceiptSchema.optional(),
    cover_generation_receipt: publisherGenerationReceiptSchema.optional(),
    keyword_adjustment: sourceKeywordPlanSchema.optional(),
    settings: publicationSettingsSchema,
    draft: publicationDraftSchema.nullable(),
    job: jobSchema.nullable(),
    description: z.string().nullable(),
  })
  .strict();
export async function publicationCopy(command: PublicationCommand) {
  const input = publicationCommandSchema.safeParse(command);
  if (!input.success)
    throw {
      code: 'publication_validation',
      message: '请核对发布文案，标签最多60个，目标数量为1至60，剧情依据最多20000字。',
    };
  return replySchema.parse(
    await invoke<unknown>('publisher_publication', {
      command: input.data,
    }),
  );
}
