import { z } from 'zod';

export const publisherLicenseImportSchema = z
  .object({
    content: z
      .string()
      .min(1)
      .refine((value) => new TextEncoder().encode(value).length <= 16384),
    sessionScope: z.string().min(1).max(128),
  })
  .strict();
