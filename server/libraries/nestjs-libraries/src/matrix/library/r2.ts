import {
  DeleteObjectCommand,
  HeadObjectCommand,
  NotFound,
  type S3Client,
} from '@aws-sdk/client-s3';
import type { CleanupBucket } from './index';

// Only M07 may construct this adapter. The client is pinned to the private
// bucket by the trusted caller, never by a desktop request or a returned URL.
export async function privateBucket(name: string, client: S3Client): Promise<CleanupBucket> {
  if ((await client.config.maxAttempts()) !== 1) throw new Error('cleanup_requires_single_attempt');
  return {
    name,
    async inspect(object) {
      if (name !== object.bucket) return 'changed';
      try {
        const head = await client.send(new HeadObjectCommand({ Bucket: name, Key: object.key }));
        // These are consistency checks against an independently verified,
        // sealed upload. Metadata and multipart ETags alone are not proof.
        if (head.$metadata.httpStatusCode !== 200 || head.DeleteMarker) return 'unknown';
        return head.ETag === object.etag &&
          head.ContentLength === object.bytes &&
          head.Metadata?.sha256 === object.sha256 &&
          head.Metadata?.['matrix-object-id'] === object.id
          ? 'same'
          : 'changed';
      } catch (error) {
        return error instanceof NotFound && error.$metadata.httpStatusCode === 404
          ? 'missing'
          : 'unknown';
      }
    },
    async remove(object) {
      if (name !== object.bucket) throw new Error('cleanup_bucket_changed');
      // R2 support for conditional DELETE must be verified before deployment.
      // The ledger's non-reusable key and write fence remain mandatory.
      await client.send(
        new DeleteObjectCommand({ Bucket: name, Key: object.key, IfMatch: object.etag }),
      );
    },
  };
}
