ALTER TABLE "resource_library_channels" ADD COLUMN "next_scan_at" timestamp(6) with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "resource_library_channels" ADD COLUMN "last_qualified_at" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "resource_library_channels" ADD COLUMN "quiet_scans" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "resource_library_channels" ADD COLUMN "backfill_pending" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "resource_library_channels" ADD COLUMN "scan_parent_id" uuid;--> statement-breakpoint
CREATE INDEX "resource_channel_due" ON "resource_library_channels" USING btree ("theater","state","next_scan_at","id");--> statement-breakpoint
CREATE INDEX "resource_job_sync_channel" ON "resource_library_jobs" USING btree ("theater",("params"->>'channelId'),"created_at" DESC NULLS LAST) WHERE "resource_library_jobs"."kind"='sync';
--> statement-breakpoint
UPDATE resource_library_channels AS c
SET next_scan_at = c.last_scan_at + (s.config->>'syncHours')::int * interval '1 hour',
    backfill_pending = false
FROM resource_library_settings AS s WHERE c.theater=s.theater AND c.last_scan_at IS NOT NULL;
--> statement-breakpoint
UPDATE resource_library_channels AS c SET last_qualified_at=v.latest
FROM (SELECT theater,channel_id,max(published_at) AS latest FROM resource_library_videos
      WHERE state IN ('candidate','published') AND jsonb_array_length(matches)>0 GROUP BY theater,channel_id) v
WHERE c.theater=v.theater AND c.id=v.channel_id;
--> statement-breakpoint
-- Extend only the original English seed list. Preserve administrator-defined lists.
UPDATE resource_library_settings SET config=jsonb_set(config,'{queries}',(config->'queries')||'["vertical romance drama","shortmax full movie"]'::jsonb)
WHERE theater='en' AND revision=0 AND last_discovery_at IS NULL AND config->'queries'='["vertical drama full movie","short drama full episodes","reelshort full movie","dramabox full episodes"]'::jsonb;
