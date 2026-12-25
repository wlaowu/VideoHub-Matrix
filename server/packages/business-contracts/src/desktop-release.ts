import { z } from 'zod';

// Workspace format shipped with the first VideoHub 2.0 client.
export const firstWorkspaceSchema = 24;
export const product = 'videohub';
export const identifier = 'io.github.wlaowu.videobuddy-youtube';
export const versionPattern = /^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/;
const maxSize = 768 * 1024 * 1024;
export const releaseMetadata = z.strictObject({
  product: z.literal(product),
  identifier: z.literal(identifier),
  version: z
    .string()
    .regex(versionPattern)
    .refine((v) => v !== '0.0.0'),
  size: z.int().min(2).max(maxSize),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  signature: z.base64().min(1).max(4096),
  schema_min: z.literal(0),
  schema_max: z.int().min(firstWorkspaceSchema).max(2147483647),
});
export type Metadata = z.infer<typeof releaseMetadata>;
