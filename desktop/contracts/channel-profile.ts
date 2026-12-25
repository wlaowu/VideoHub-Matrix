import { z } from 'zod';

const scope = z.string().regex(/^(channel|draft):[A-Za-z0-9_-]{1,128}$/);
const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const text = (limit: number) => z.string().refine((value) => Array.from(value).length <= limit);
export const channelBriefSchema = z
  .object({
    positioning: text(1000),
    content_type: text(1000),
    audience: text(1000),
    language: text(1000),
    style: text(1000),
    keep_name: z.boolean(),
  })
  .strict();
export const channelProfileDraftSchema = z
  .object({
    scope,
    revision,
    brief: channelBriefSchema,
    name: z.string(),
    description: z.string(),
    candidates: z.array(z.string()).max(3),
    generated_description: z.string(),
    request_id: z.string().nullable(),
    upstream_request_id: z.string().max(128).optional(),
    supersedes: z.string().optional(),
    generation_state: z.string(),
    message: z.string(),
    prompt_version: z.number().int().nonnegative(),
  })
  .strict();
export const channelProfileCommandSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('read'), scope }).strict(),
  z
    .object({
      kind: z.literal('save'),
      scope,
      revision,
      brief: channelBriefSchema,
      name: text(80),
      description: text(1000),
    })
    .strict(),
  z.object({ kind: z.literal('generate'), scope, revision, regenerate: z.boolean() }).strict(),
  z
    .object({
      kind: z.literal('retry_unknown'),
      scope,
      revision,
      request_id: z.string().min(1).max(128),
    })
    .strict(),
  z
    .object({
      kind: z.literal('use_manual'),
      scope,
      revision,
      request_id: z.string().min(1).max(128),
    })
    .strict(),
  z.object({ kind: z.literal('cancel') }).strict(),
]);
export type ChannelBrief = z.infer<typeof channelBriefSchema>;
export type ChannelProfileDraft = z.infer<typeof channelProfileDraftSchema>;
export type ChannelProfileCommand = z.infer<typeof channelProfileCommandSchema>;
