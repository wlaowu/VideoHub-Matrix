ALTER TABLE "resource_library_removals" ADD COLUMN "policy_reason" text;--> statement-breakpoint
ALTER TABLE "resource_library_removals" ADD COLUMN "recheck_at" timestamp(6) with time zone;--> statement-breakpoint
CREATE TEMP TABLE duration_floor_retire ON COMMIT DROP AS
SELECT theater, id, revision, state,
    encode(sha256(convert_to('resource-library:youtube:' || id, 'UTF8')), 'hex') AS resource_hash,
    CASE
        WHEN metadata->>'_live' = 'true'
            OR metadata->'eligibility'->>'live' = 'true'
            OR metadata->>'liveBroadcastContent' IN ('live', 'upcoming') THEN 'live'
        WHEN duration_seconds <= 2400 THEN 'too_short'
        WHEN metadata->>'_shorts' = 'true' OR metadata->'eligibility'->>'shorts' = 'true' THEN 'shorts'
        ELSE 'duration_unknown'
    END AS policy_reason
FROM resource_library_videos
WHERE duration_seconds IS NULL OR duration_seconds <= 2400
    OR metadata->>'_live' = 'true' OR metadata->'eligibility'->>'live' = 'true'
    OR metadata->>'liveBroadcastContent' IN ('live', 'upcoming')
    OR metadata->>'_shorts' = 'true' OR metadata->'eligibility'->>'shorts' = 'true';
--> statement-breakpoint
INSERT INTO resource_library_removals AS removal (
    theater, kind, resource_hash, prior_revision, prior_state, decision, observations,
    policy_reason, recheck_at
)
SELECT v.theater, 'video', v.resource_hash, v.revision, v.state,
    CASE WHEN d.resource_hash IS NOT NULL
        THEN jsonb_build_object('state', d.state, 'updatedAt', d.updated_at) END,
    (SELECT jsonb_agg(jsonb_build_object('observedAt', o.observed_at, 'viewCount', o.view_count::text)
        ORDER BY o.observed_at)
     FROM resource_library_observations o WHERE (o.theater, o.video_id) = (v.theater, v.id)),
    v.policy_reason,
    CASE WHEN v.policy_reason <> 'too_short' THEN now() + interval '24 hours' END
FROM duration_floor_retire v
LEFT JOIN resource_library_decisions d USING (theater, resource_hash)
ON CONFLICT (theater, kind, resource_hash) WHERE restored_at IS NULL DO UPDATE SET
    prior_revision = greatest(removal.prior_revision, excluded.prior_revision),
    prior_state = CASE WHEN excluded.prior_revision >= removal.prior_revision
        THEN excluded.prior_state ELSE removal.prior_state END,
    decision = coalesce(excluded.decision, removal.decision),
    observations = (SELECT jsonb_agg(sample ORDER BY (sample->>'observedAt')::timestamptz)
        FROM (
            SELECT value AS sample FROM jsonb_array_elements(coalesce(removal.observations, '[]'))
            UNION
            SELECT value FROM jsonb_array_elements(coalesce(excluded.observations, '[]'))
        ) evidence),
    policy_reason = excluded.policy_reason,
    recheck_at = excluded.recheck_at;
--> statement-breakpoint
DELETE FROM resource_library_decisions d USING duration_floor_retire v
WHERE (d.theater, d.resource_hash) = (v.theater, v.resource_hash);
--> statement-breakpoint
DELETE FROM resource_library_videos r USING duration_floor_retire v
WHERE (r.theater, r.id) = (v.theater, v.id);
--> statement-breakpoint
DELETE FROM resource_library_search_cache;
--> statement-breakpoint
UPDATE resource_library_jobs
SET state = 'cancelled', lease_owner = NULL, lease_until = NULL,
    cursor = CASE WHEN cursor ? 'requestTicket'
        THEN jsonb_build_object('retiredRequestTicket', cursor->'requestTicket')
        ELSE '{}'::jsonb END,
    results = '[]'::jsonb, error_code = 'RESOURCE_POLICY_CHANGED', updated_at = now()
WHERE (state IN ('queued', 'running', 'waiting_quota')
        OR (state IN ('failed', 'cancelled') AND cursor ?| ARRAY['pageToken','page','exploration','verifications','continuous','fetched','previewState']))
    AND (kind IN ('sync', 'discovery', 'import')
        OR (kind = 'search' AND params->>'target' IS DISTINCT FROM 'channel'));
--> statement-breakpoint
UPDATE resource_library_settings
SET rules_revision = rules_revision + 1,
    discovery_state = CASE WHEN jsonb_typeof(discovery_state->'queries') = 'object'
        THEN jsonb_set(discovery_state, '{queries}',
            coalesce((SELECT jsonb_object_agg(key, value - 'pageToken')
                FROM jsonb_each(discovery_state->'queries')), '{}'::jsonb))
        ELSE discovery_state END;
--> statement-breakpoint
UPDATE resource_library_cache_state
SET catalog_version = catalog_version + 1, rules_version = rules_version + 1,
    jobs_version = jobs_version + 1;
--> statement-breakpoint
ALTER TABLE "resource_library_videos" ADD CONSTRAINT "resource_video_duration_floor" CHECK ("resource_library_videos"."duration_seconds" is not null and "resource_library_videos"."duration_seconds" > 2400);
