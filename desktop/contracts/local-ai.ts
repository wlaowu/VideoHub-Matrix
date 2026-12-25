import { z } from 'zod';

const usage = z.object({ total_tokens: z.number().nullable().optional() }).nullable();
export const localStatus = z.object({
  connected: z.boolean(),
  plan_enabled: z.boolean(),
  account_label: z.string(),
  connection_id: z.string().nullable(),
  busy: z.boolean(),
  auth_pending: z.boolean(),
  billing_mode: z.literal('chatgpt_plan'),
  paid_api_fallback: z.literal(false),
  image_generation: z.boolean(),
  csrf: z.string().min(1),
  base_url: z.string().url(),
  last_result: z
    .object({
      completed_at: z.number(),
      model: z.string(),
      response_id: z.string().nullable(),
      usage,
      billing_mode: z.literal('chatgpt_plan'),
    })
    .nullable(),
});
export const localModels = z.object({
  data: z.array(
    z.object({ id: z.string().min(1), display_name: z.string().nullable().optional() }),
  ),
});
export const generatedText = z.object({
  id: z.string().optional(),
  output: z
    .array(
      z.object({
        content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional(),
      }),
    )
    .optional(),
  usage: usage.optional(),
});
export type LocalStatus = z.infer<typeof localStatus>;
export type LocalModel = z.infer<typeof localModels>['data'][number];
