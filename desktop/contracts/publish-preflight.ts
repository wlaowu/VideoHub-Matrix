import { z } from 'zod';

export const publishPreflightInputSchema = z
  .object({
    id: z.string().regex(/^[a-fA-F0-9]{32}$/),
    sessionScope: z.string().min(1).max(256),
  })
  .strict();
export const publishPreflightSchema = z.discriminatedUnion('ready', [
  z.object({ ready: z.literal(true), blocker: z.null() }).strict(),
  z
    .object({
      ready: z.literal(false),
      blocker: z
        .object({
          code: z.string().min(1),
          message: z.string().min(1),
          target: z.enum(['content', 'publish', 'account', 'recovery']),
        })
        .strict(),
    })
    .strict(),
]);
export type PublishPreflight = z.infer<typeof publishPreflightSchema>;
