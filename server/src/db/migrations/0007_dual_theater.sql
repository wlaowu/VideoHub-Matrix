CREATE TYPE "public"."resource_scope" AS ENUM('zh', 'en', 'global');--> statement-breakpoint
CREATE TYPE "public"."resource_theater" AS ENUM('zh', 'en');--> statement-breakpoint
CREATE TABLE "resource_library_connection" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"encrypted_credential" "bytea",
	"verified_at" timestamp(6) with time zone,
	"revision" bigint DEFAULT 0 NOT NULL,
	"credential_version" bigint DEFAULT 0 NOT NULL,
	"search_budget" integer NOT NULL,
	"data_budget" integer NOT NULL,
	"project_search_limit" integer,
	"project_data_limit" integer,
	"project_quota_checked_at" timestamp(6) with time zone,
	"discovery_state" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "resource_connection_singleton" CHECK ("resource_library_connection"."id"=1)
);
--> statement-breakpoint
ALTER TABLE "resource_library_cache_state" DROP CONSTRAINT "resource_cache_singleton";--> statement-breakpoint
ALTER TABLE "resource_library_quota" DROP CONSTRAINT "resource_quota_used";--> statement-breakpoint
ALTER TABLE "resource_library_settings" DROP CONSTRAINT "resource_settings_singleton";--> statement-breakpoint
-- Remove observations through the original cascading foreign key.
UPDATE resource_library_videos SET metadata=metadata||'{"_legacyEnglishMatch":true}'::jsonb
WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(matches) m WHERE m->'terms' ?| array['short drama','shortdrama']);
DELETE FROM resource_library_videos WHERE genre='novel';
-- A retained video may also have matched a retired rule.
UPDATE resource_library_videos SET matches=coalesce((
  SELECT jsonb_agg(m ORDER BY n) FROM jsonb_array_elements(matches) WITH ORDINALITY item(m,n)
  WHERE m->>'genre'<>'novel'
),'[]'::jsonb) WHERE matches @> '[{"genre":"novel"}]';
-- Preserve the charged ticket as historical evidence. No old lease may resume.
UPDATE resource_library_jobs SET
  cursor=CASE WHEN cursor ? 'requestTicket' THEN (cursor-'requestTicket')||jsonb_build_object('retiredRequestTicket',cursor->'requestTicket') ELSE cursor END,
  error_code=CASE WHEN cursor ? 'requestTicket' THEN 'RESOURCE_REQUEST_OUTCOME_UNKNOWN' ELSE 'RESOURCE_POLICY_CHANGED' END,
  state='cancelled',lease_owner=NULL,lease_until=NULL,updated_at=now()
WHERE state IN ('queued','running','waiting_quota');
DELETE FROM resource_library_search_cache;
ALTER TABLE "resource_library_observations" DROP CONSTRAINT "resource_library_observations_video_id_resource_library_videos_id_fk";
--> statement-breakpoint
ALTER TABLE "resource_library_videos" DROP CONSTRAINT "resource_library_videos_channel_id_resource_library_channels_id_fk";
--> statement-breakpoint
ALTER TABLE "resource_library_videos" ALTER COLUMN "genre" SET DATA TYPE text;--> statement-breakpoint
DROP TYPE "public"."resource_genre";--> statement-breakpoint
CREATE TYPE "public"."resource_genre" AS ENUM('live_action', 'animation', 'ai_animation');--> statement-breakpoint
ALTER TABLE "resource_library_videos" ALTER COLUMN "genre" SET DATA TYPE "public"."resource_genre" USING "genre"::"public"."resource_genre";--> statement-breakpoint
DROP INDEX "resource_observations_time";--> statement-breakpoint
DROP INDEX "resource_job_queue";--> statement-breakpoint
DROP INDEX "resource_removal_active";--> statement-breakpoint
DROP INDEX "resource_video_channel";--> statement-breakpoint
DROP INDEX "resource_video_catalog";--> statement-breakpoint
DROP INDEX "resource_video_recent";--> statement-breakpoint
DROP INDEX "resource_video_views";--> statement-breakpoint
DROP INDEX "resource_video_created";--> statement-breakpoint
ALTER TABLE "resource_library_observations" DROP CONSTRAINT "resource_library_observations_video_id_observed_at_pk";--> statement-breakpoint
ALTER TABLE "resource_library_quota" DROP CONSTRAINT "resource_library_quota_day_bucket_pk";--> statement-breakpoint
ALTER TABLE "resource_library_channels" DROP CONSTRAINT "resource_library_channels_pkey";--> statement-breakpoint
ALTER TABLE "resource_library_decisions" DROP CONSTRAINT "resource_library_decisions_pkey";--> statement-breakpoint
ALTER TABLE "resource_library_videos" DROP CONSTRAINT "resource_library_videos_pkey";--> statement-breakpoint
ALTER TABLE resource_library_channels ADD COLUMN theater resource_theater NOT NULL DEFAULT 'zh';
ALTER TABLE resource_library_channels ALTER COLUMN theater DROP DEFAULT;
ALTER TABLE resource_library_observations ADD COLUMN theater resource_theater NOT NULL DEFAULT 'zh';
ALTER TABLE resource_library_observations ALTER COLUMN theater DROP DEFAULT;
ALTER TABLE resource_library_cache_state ADD COLUMN theater resource_theater NOT NULL DEFAULT 'zh';
ALTER TABLE resource_library_cache_state ALTER COLUMN theater DROP DEFAULT;
ALTER TABLE resource_library_commands ADD COLUMN theater resource_scope NOT NULL DEFAULT 'zh';
ALTER TABLE resource_library_commands ALTER COLUMN theater DROP DEFAULT;
ALTER TABLE resource_library_decisions ADD COLUMN theater resource_theater NOT NULL DEFAULT 'zh';
ALTER TABLE resource_library_decisions ALTER COLUMN theater DROP DEFAULT;
ALTER TABLE resource_library_jobs ADD COLUMN theater resource_scope NOT NULL DEFAULT 'zh';
ALTER TABLE resource_library_jobs ALTER COLUMN theater DROP DEFAULT;
ALTER TABLE resource_library_quota ADD COLUMN scope resource_scope NOT NULL DEFAULT 'zh';
ALTER TABLE resource_library_quota ALTER COLUMN scope DROP DEFAULT;
ALTER TABLE resource_library_removals ADD COLUMN theater resource_theater NOT NULL DEFAULT 'zh';
ALTER TABLE resource_library_removals ALTER COLUMN theater DROP DEFAULT;
ALTER TABLE resource_library_settings ADD COLUMN theater resource_theater NOT NULL DEFAULT 'zh';
ALTER TABLE resource_library_settings ALTER COLUMN theater DROP DEFAULT;
ALTER TABLE resource_library_search_cache ADD COLUMN theater resource_theater NOT NULL DEFAULT 'zh';
ALTER TABLE resource_library_search_cache ALTER COLUMN theater DROP DEFAULT;
ALTER TABLE resource_library_videos ADD COLUMN theater resource_theater NOT NULL DEFAULT 'zh';
ALTER TABLE resource_library_videos ALTER COLUMN theater DROP DEFAULT;
ALTER TABLE "resource_library_channels" ADD CONSTRAINT "resource_library_channels_theater_id_pk" PRIMARY KEY("theater","id");--> statement-breakpoint
ALTER TABLE "resource_library_observations" ADD CONSTRAINT "resource_library_observations_theater_video_id_observed_at_pk" PRIMARY KEY("theater","video_id","observed_at");--> statement-breakpoint
ALTER TABLE "resource_library_decisions" ADD CONSTRAINT "resource_library_decisions_theater_resource_hash_pk" PRIMARY KEY("theater","resource_hash");--> statement-breakpoint
ALTER TABLE "resource_library_quota" ADD CONSTRAINT "resource_library_quota_day_bucket_scope_pk" PRIMARY KEY("day","bucket","scope");--> statement-breakpoint
ALTER TABLE "resource_library_videos" ADD CONSTRAINT "resource_library_videos_theater_id_pk" PRIMARY KEY("theater","id");--> statement-breakpoint
ALTER TABLE "resource_library_quota" ADD COLUMN "interactive" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "resource_library_observations" ADD CONSTRAINT "resource_library_observations_theater_video_id_resource_library_videos_theater_id_fk" FOREIGN KEY ("theater","video_id") REFERENCES "public"."resource_library_videos"("theater","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_library_videos" ADD CONSTRAINT "resource_library_videos_theater_channel_id_resource_library_channels_theater_id_fk" FOREIGN KEY ("theater","channel_id") REFERENCES "public"."resource_library_channels"("theater","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "resource_cache_theater" ON "resource_library_cache_state" USING btree ("theater");--> statement-breakpoint
CREATE UNIQUE INDEX "resource_settings_theater" ON "resource_library_settings" USING btree ("theater");--> statement-breakpoint
CREATE INDEX "resource_observations_time" ON "resource_library_observations" USING btree ("theater","observed_at","video_id");--> statement-breakpoint
CREATE INDEX "resource_job_queue" ON "resource_library_jobs" USING btree ("state","next_attempt_at","theater","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "resource_removal_active" ON "resource_library_removals" USING btree ("theater","kind","resource_hash") WHERE "resource_library_removals"."restored_at" is null;--> statement-breakpoint
CREATE INDEX "resource_video_channel" ON "resource_library_videos" USING btree ("theater","channel_id","state","published_at","id");--> statement-breakpoint
CREATE INDEX "resource_video_catalog" ON "resource_library_videos" USING btree ("theater","state","catalog_published_at" DESC NULLS LAST,"published_at" DESC NULLS LAST,"id");--> statement-breakpoint
CREATE INDEX "resource_video_recent" ON "resource_library_videos" USING btree ("theater","state","published_at" DESC NULLS LAST,"id");--> statement-breakpoint
CREATE INDEX "resource_video_views" ON "resource_library_videos" USING btree ("theater","state","view_count" DESC NULLS LAST,"id");--> statement-breakpoint
CREATE INDEX "resource_video_created" ON "resource_library_videos" USING btree ("theater","created_at");--> statement-breakpoint
INSERT INTO resource_library_connection(id,encrypted_credential,verified_at,revision,credential_version,search_budget,data_budget,project_search_limit,project_data_limit,project_quota_checked_at,discovery_state)
SELECT 1,s.encrypted_credential,s.verified_at,s.revision,c.credential_version,(config->>'searchBudget')::integer,(config->>'dataBudget')::integer,(config->>'projectSearchLimit')::integer,(config->>'projectDataLimit')::integer,(config->>'projectQuotaCheckedAt')::timestamptz,
jsonb_strip_nulls(jsonb_build_object('lastCredentialValidationAt',s.discovery_state->'lastCredentialValidationAt','validationGeneration',s.discovery_state->'validationGeneration','failureCircuits',(select jsonb_object_agg(key,value) from jsonb_each(s.discovery_state->'failureCircuits') where value->>'scope' in ('credential','quota','endpoint'))))
FROM resource_library_settings s CROSS JOIN resource_library_cache_state c;
UPDATE resource_library_jobs SET theater='global' WHERE kind='test';
UPDATE resource_library_commands SET theater='global' WHERE action IN ('credential.save','credential.delete','test');
UPDATE resource_library_cache_state SET namespace=gen_random_uuid(),catalog_version=catalog_version+1,jobs_version=jobs_version+1,settings_version=settings_version+1,rules_version=rules_version+1;
INSERT INTO resource_library_cache_state(id,theater) VALUES (2,'en');
UPDATE resource_library_settings SET discovery_state=(discovery_state-ARRAY['queries','lastCredentialValidationAt','validationGeneration','failureCircuits'])||jsonb_build_object('failureCircuits',coalesce((select jsonb_object_agg(key,value) from jsonb_each(discovery_state->'failureCircuits') where value->>'scope' not in ('credential','quota','endpoint')),'{}'::jsonb)),
  config=jsonb_set(config,'{queries}',coalesce((select jsonb_agg(q order by pos) from jsonb_array_elements_text(config->'queries') with ordinality e(q,pos) where q not in ('小说推文','小說 解說')),'[]'::jsonb)),
  rules=coalesce((
    SELECT jsonb_agg(
      CASE WHEN r->>'id'='short-drama' AND cleaned.groups IS NOT NULL
        THEN jsonb_set(r,'{include}',cleaned.groups)
        ELSE r END ORDER BY pos)
    FROM jsonb_array_elements(rules) WITH ORDINALITY item(r,pos)
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(g ORDER BY n) AS groups
      FROM jsonb_array_elements(r->'include') WITH ORDINALITY inc(g,n)
      WHERE g NOT IN ('["short drama"]'::jsonb,'["shortdrama"]'::jsonb)
    ) cleaned ON true
    WHERE r->>'genre'<>'novel'
  ),'[]'::jsonb),
  rules_revision=rules_revision+1, revision=revision+1;
-- Preserve custom rule identities and the 50-rule editing limit.
UPDATE resource_library_settings SET rules='[{"id": "ai-animation", "name": "AI漫剧", "genre": "ai_animation", "enabled": true, "field": "title_description", "include": [["AI漫剧"], ["AI漫劇"], ["AI动画"], ["AI動畫"], ["AI动漫"], ["AI動漫"], ["AI短剧", "漫"]], "exclude": [], "minDuration": null, "maxDuration": null, "minViews": null}]'::jsonb || rules
WHERE jsonb_array_length(rules)<50 AND NOT rules @> '[{"id":"ai-animation"}]';
INSERT INTO resource_library_settings(id,theater,config,rules)
SELECT 2,'en',config||'{"enabled":false,"reviewMode":"manual","queries":["vertical drama full movie","short drama full episodes","reelshort full movie","dramabox full episodes"]}'::jsonb,'[{"id": "en-ai-animation", "name": "英文AI漫剧", "genre": "ai_animation", "enabled": false, "field": "title_description", "include": [["ai animated drama"], ["ai animation", "drama"]], "exclude": [], "minDuration": null, "maxDuration": null, "minViews": null}, {"id": "en-animation", "name": "英文漫剧动画", "genre": "animation", "enabled": false, "field": "title_description", "include": [["motion comic"], ["animated drama"]], "exclude": [], "minDuration": null, "maxDuration": null, "minViews": null}, {"id": "en-short-drama", "name": "欧美真人短剧", "genre": "live_action", "enabled": true, "field": "title_description", "include": [["short drama"], ["vertical drama"], ["mini drama"], ["reelshort"], ["dramabox"], ["shortmax"], ["full movie", "billionaire"], ["full movie", "heiress"], ["full movie", "werewolf"], ["full episodes", "billionaire"], ["full episodes", "heiress"], ["full episodes", "werewolf"]], "exclude": ["trailer", "teaser", "reaction", "recap"], "minDuration": 300, "maxDuration": null, "minViews": null}]'::jsonb FROM resource_library_settings WHERE theater='zh';
ALTER TABLE "resource_library_settings" DROP COLUMN "encrypted_credential";--> statement-breakpoint
ALTER TABLE "resource_library_settings" DROP COLUMN "verified_at";--> statement-breakpoint
ALTER TABLE "resource_library_quota" ADD CONSTRAINT "resource_quota_used" CHECK ("resource_library_quota"."used">="resource_library_quota"."interactive" and "resource_library_quota"."interactive">=0);