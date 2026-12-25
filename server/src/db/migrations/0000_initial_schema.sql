CREATE TYPE "public"."resource_channel_state" AS ENUM('active', 'paused', 'hidden');--> statement-breakpoint
CREATE TYPE "public"."resource_genre" AS ENUM('live_action', 'animation', 'novel');--> statement-breakpoint
CREATE TYPE "public"."resource_job_kind" AS ENUM('search', 'import', 'sync', 'refresh', 'discovery', 'test');--> statement-breakpoint
CREATE TYPE "public"."resource_job_state" AS ENUM('queued', 'running', 'waiting_quota', 'succeeded', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."resource_quota_bucket" AS ENUM('search', 'data');--> statement-breakpoint
CREATE TYPE "public"."resource_video_state" AS ENUM('candidate', 'published', 'rejected', 'unpublished');--> statement-breakpoint
CREATE TYPE "public"."binding_state" AS ENUM('present', 'absent');--> statement-breakpoint
CREATE TYPE "public"."mail_purpose" AS ENUM('registration', 'password');--> statement-breakpoint
CREATE TYPE "public"."order_state" AS ENUM('draft', 'unknown', 'paid', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."refund_state" AS ENUM('freezing', 'frozen', 'resolving', 'transferred', 'cancelled', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."removal_outcome" AS ENUM('relay_closed', 'shared_account_retained', 'never_provisioned', 'relay_binding_absent');--> statement-breakpoint
CREATE TABLE "super_admin" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"hash" "bytea" NOT NULL,
	"salt" "bytea" NOT NULL,
	"generation" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "only_one_admin" CHECK ("super_admin"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "admin_sessions" (
	"digest" text PRIMARY KEY NOT NULL,
	"admin_id" integer NOT NULL,
	"expires" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "resource_library_channels" (
	"id" text PRIMARY KEY NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"search_text" text DEFAULT '' NOT NULL,
	"state" "resource_channel_state" DEFAULT 'active' NOT NULL,
	"revision" bigint DEFAULT 1 NOT NULL,
	"fetched_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	"last_scan_at" timestamp(6) with time zone,
	"created_at" timestamp(6) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "resource_library_observations" (
	"video_id" text NOT NULL,
	"observed_at" timestamp(6) with time zone NOT NULL,
	"view_count" numeric(20, 0) NOT NULL,
	CONSTRAINT "resource_library_observations_video_id_observed_at_pk" PRIMARY KEY("video_id","observed_at"),
	CONSTRAINT "resource_observations_views" CHECK ("resource_library_observations"."view_count">=0)
);
--> statement-breakpoint
CREATE TABLE "resource_library_cache_state" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"namespace" uuid DEFAULT gen_random_uuid() NOT NULL,
	"catalog_version" bigint DEFAULT 0 NOT NULL,
	"settings_version" bigint DEFAULT 0 NOT NULL,
	"rules_version" bigint DEFAULT 0 NOT NULL,
	"jobs_version" bigint DEFAULT 0 NOT NULL,
	"credential_version" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "resource_cache_singleton" CHECK ("resource_library_cache_state"."id"=1)
);
--> statement-breakpoint
CREATE TABLE "resource_library_commands" (
	"id" uuid PRIMARY KEY NOT NULL,
	"action" text NOT NULL,
	"reason" text NOT NULL,
	"digest" text NOT NULL,
	"resource_id" text NOT NULL,
	"revision" bigint NOT NULL,
	"created_at" timestamp(6) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "resource_library_decisions" (
	"resource_hash" text PRIMARY KEY NOT NULL,
	"state" "resource_video_state" NOT NULL,
	"updated_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "resource_moderation_state" CHECK ("resource_library_decisions"."state"<>'candidate')
);
--> statement-breakpoint
CREATE TABLE "resource_library_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "resource_job_kind" NOT NULL,
	"state" "resource_job_state" DEFAULT 'queued' NOT NULL,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"cursor" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"results" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error_code" text,
	"next_attempt_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	"lease_owner" uuid,
	"lease_until" timestamp(6) with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "resource_job_lease" CHECK (("resource_library_jobs"."state"='running' and "resource_library_jobs"."lease_owner" is not null and "resource_library_jobs"."lease_until" is not null) or ("resource_library_jobs"."state"<>'running' and "resource_library_jobs"."lease_owner" is null and "resource_library_jobs"."lease_until" is null))
);
--> statement-breakpoint
CREATE TABLE "resource_library_quota" (
	"day" date NOT NULL,
	"bucket" "resource_quota_bucket" NOT NULL,
	"used" integer NOT NULL,
	CONSTRAINT "resource_library_quota_day_bucket_pk" PRIMARY KEY("day","bucket"),
	CONSTRAINT "resource_quota_used" CHECK ("resource_library_quota"."used">=0)
);
--> statement-breakpoint
CREATE TABLE "resource_library_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"config" jsonb NOT NULL,
	"rules" jsonb NOT NULL,
	"discovery_state" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"revision" bigint DEFAULT 0 NOT NULL,
	"rules_revision" bigint DEFAULT 0 NOT NULL,
	"encrypted_credential" "bytea",
	"verified_at" timestamp(6) with time zone,
	"last_discovery_at" timestamp(6) with time zone,
	"last_refresh_at" timestamp(6) with time zone,
	CONSTRAINT "resource_settings_singleton" CHECK ("resource_library_settings"."id"=1)
);
--> statement-breakpoint
CREATE TABLE "resource_library_search_cache" (
	"cache_key" text PRIMARY KEY NOT NULL,
	"credential_version" bigint DEFAULT 0 NOT NULL,
	"ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"job_id" uuid,
	"fill_owner" uuid,
	"lease_until" timestamp(6) with time zone,
	"fetched_at" timestamp(6) with time zone,
	"expires_at" timestamp(6) with time zone,
	"last_access" timestamp(6) with time zone DEFAULT now() NOT NULL,
	"bytes" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "resource_search_size" CHECK ("resource_library_search_cache"."bytes">=0)
);
--> statement-breakpoint
CREATE TABLE "resource_library_videos" (
	"id" text PRIMARY KEY NOT NULL,
	"channel_id" text NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"search_text" text DEFAULT '' NOT NULL,
	"view_count" numeric(20, 0),
	"duration_seconds" integer,
	"published_at" timestamp(6) with time zone NOT NULL,
	"catalog_published_at" timestamp(6) with time zone,
	"fetched_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	"genre" "resource_genre" NOT NULL,
	"state" "resource_video_state" DEFAULT 'candidate' NOT NULL,
	"available" boolean DEFAULT true NOT NULL,
	"curated_title" text,
	"matches" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"source" text NOT NULL,
	"revision" bigint DEFAULT 1 NOT NULL,
	CONSTRAINT "resource_video_stats" CHECK ("resource_library_videos"."view_count">=0 and "resource_library_videos"."duration_seconds">=0)
);
--> statement-breakpoint
CREATE TABLE "cards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"digest" text NOT NULL,
	"days" integer NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"activated" timestamp(6) with time zone,
	"device" text,
	"revoked_at" timestamp(6) with time zone,
	"revision" bigint DEFAULT 1 NOT NULL,
	"confirmed_revision" bigint DEFAULT 0 NOT NULL,
	"sync_error" text,
	"created_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cards_digest_unique" UNIQUE("digest"),
	CONSTRAINT "cards_days" CHECK ("cards"."days" between 1 and 3652058),
	CONSTRAINT "cards_revision" CHECK ("cards"."revision">0 and "cards"."confirmed_revision" between 0 and "cards"."revision"),
	CONSTRAINT "cards_device" CHECK ("cards"."device" is null or ("cards"."device" ~ '^[0-9a-f]{64}$' and "cards"."activated" is not null))
);
--> statement-breakpoint
CREATE TABLE "challenges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"card_id" uuid NOT NULL,
	"device" text NOT NULL,
	"created_at" timestamp(6) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "member_closure_requests" (
	"member_id" uuid PRIMARY KEY NOT NULL,
	"requested_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	"requested_by" text NOT NULL,
	"original_key_id" uuid,
	"binding_state" "binding_state",
	"resolved_key_id" uuid,
	"checked_at" timestamp(6) with time zone,
	"issue" text,
	"outcome" "removal_outcome",
	"closed_at" timestamp(6) with time zone,
	"revision" bigint DEFAULT 1 NOT NULL,
	CONSTRAINT "closure_outcome" CHECK (("member_closure_requests"."closed_at" is null) = ("member_closure_requests"."outcome" is null))
);
--> statement-breakpoint
CREATE TABLE "device_sessions" (
	"digest" text PRIMARY KEY NOT NULL,
	"card_id" uuid NOT NULL,
	"device" text NOT NULL,
	"expires" timestamp(6) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_codes" (
	"card_id" uuid NOT NULL,
	"purpose" "mail_purpose" NOT NULL,
	"email" text NOT NULL,
	"digest" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"sent_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	"reservation" uuid DEFAULT gen_random_uuid() NOT NULL,
	CONSTRAINT "mail_codes_card_id_purpose_pk" PRIMARY KEY("card_id","purpose"),
	CONSTRAINT "mail_codes_attempts" CHECK ("mail_codes"."attempts" >= 0)
);
--> statement-breakpoint
CREATE TABLE "mail_send_cooldowns" (
	"scope" text NOT NULL,
	"target" text NOT NULL,
	"sent_at" timestamp(6) with time zone NOT NULL,
	"reservation" uuid NOT NULL,
	CONSTRAINT "mail_send_cooldowns_scope_target_pk" PRIMARY KEY("scope","target")
);
--> statement-breakpoint
CREATE TABLE "member_operations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" uuid NOT NULL,
	"action" text NOT NULL,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"operator" text NOT NULL,
	"created_at" timestamp(6) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "member_passwords" (
	"member_id" uuid PRIMARY KEY NOT NULL,
	"hash" "bytea" NOT NULL,
	"salt" "bytea" NOT NULL,
	"verified_device" text,
	"remember_until" timestamp(6) with time zone
);
--> statement-breakpoint
CREATE TABLE "members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"card_id" uuid NOT NULL,
	"email" text NOT NULL,
	"created_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	"key_id" uuid,
	"encrypted_key" "bytea",
	"generation" bigint DEFAULT 0 NOT NULL,
	"registration_proof" text,
	"provision_attempted" boolean DEFAULT false NOT NULL,
	"provision_conflict" boolean DEFAULT false NOT NULL,
	"retired_binding" boolean DEFAULT false NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"revision" bigint DEFAULT 1 NOT NULL,
	CONSTRAINT "members_cardId_unique" UNIQUE("card_id"),
	CONSTRAINT "members_keyId_unique" UNIQUE("key_id"),
	CONSTRAINT "members_generation" CHECK ("members"."generation" >= 0),
	CONSTRAINT "members_key" CHECK ("members"."encrypted_key" is null or ("members"."key_id" is not null and "members"."generation">0 and not "members"."archived"))
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" uuid NOT NULL,
	"key_id" uuid NOT NULL,
	"points" numeric(20, 6) NOT NULL,
	"rate" numeric(20, 6) NOT NULL,
	"amount" numeric(20, 6) NOT NULL,
	"state" "order_state" DEFAULT 'draft' NOT NULL,
	"receipt" text,
	"issue" text,
	"revision" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_amounts" CHECK ("orders"."points">0 and "orders"."rate">0 and "orders"."amount">0 and "orders"."amount" * "orders"."rate" = "orders"."points")
);
--> statement-breakpoint
CREATE TABLE "member_password_attempts" (
	"card_id" uuid PRIMARY KEY NOT NULL,
	"count" integer NOT NULL,
	"next_window" timestamp(6) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"points" numeric(20, 6) NOT NULL,
	"amount" numeric(20, 6) NOT NULL,
	"reason" text NOT NULL,
	"state" "refund_state" NOT NULL,
	"outcome" text,
	"reference" text,
	"issue" text,
	"revision" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refund_positive" CHECK ("order_refunds"."points">0 and "order_refunds"."amount">0)
);
--> statement-breakpoint
ALTER TABLE "admin_sessions" ADD CONSTRAINT "admin_sessions_admin_id_super_admin_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."super_admin"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_library_observations" ADD CONSTRAINT "resource_library_observations_video_id_resource_library_videos_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."resource_library_videos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_library_search_cache" ADD CONSTRAINT "resource_library_search_cache_job_id_resource_library_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."resource_library_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_library_videos" ADD CONSTRAINT "resource_library_videos_channel_id_resource_library_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."resource_library_channels"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "challenges" ADD CONSTRAINT "challenges_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_closure_requests" ADD CONSTRAINT "member_closure_requests_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_sessions" ADD CONSTRAINT "device_sessions_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_codes" ADD CONSTRAINT "mail_codes_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_operations" ADD CONSTRAINT "member_operations_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_passwords" ADD CONSTRAINT "member_passwords_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_password_attempts" ADD CONSTRAINT "member_password_attempts_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_refunds" ADD CONSTRAINT "order_refunds_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admin_sessions_expiry" ON "admin_sessions" USING btree ("expires");--> statement-breakpoint
CREATE INDEX "resource_observations_time" ON "resource_library_observations" USING btree ("observed_at","video_id");--> statement-breakpoint
CREATE INDEX "resource_job_queue" ON "resource_library_jobs" USING btree ("state","next_attempt_at","created_at");--> statement-breakpoint
CREATE INDEX "resource_search_expiry" ON "resource_library_search_cache" USING btree ("expires_at","last_access");--> statement-breakpoint
CREATE INDEX "resource_video_channel" ON "resource_library_videos" USING btree ("channel_id","state","published_at","id");--> statement-breakpoint
CREATE INDEX "resource_video_catalog" ON "resource_library_videos" USING btree ("state","catalog_published_at" DESC NULLS LAST,"published_at" DESC NULLS LAST,"id");--> statement-breakpoint
CREATE INDEX "resource_video_recent" ON "resource_library_videos" USING btree ("state","published_at" DESC NULLS LAST,"id");--> statement-breakpoint
CREATE INDEX "resource_video_views" ON "resource_library_videos" USING btree ("state","view_count" DESC NULLS LAST,"id");--> statement-breakpoint
CREATE INDEX "resource_video_created" ON "resource_library_videos" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "challenges_card" ON "challenges" USING btree ("card_id","created_at");--> statement-breakpoint
CREATE INDEX "challenges_expiry" ON "challenges" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "member_closures_pending" ON "member_closure_requests" USING btree ("requested_at") WHERE "member_closure_requests"."closed_at" is null;--> statement-breakpoint
CREATE INDEX "device_sessions_expiry" ON "device_sessions" USING btree ("expires");--> statement-breakpoint
CREATE INDEX "mail_codes_email_sent" ON "mail_codes" USING btree ("email","sent_at");--> statement-breakpoint
CREATE INDEX "mail_cooldowns_sent" ON "mail_send_cooldowns" USING btree ("sent_at");--> statement-breakpoint
CREATE INDEX "member_operations_timeline" ON "member_operations" USING btree ("member_id","created_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "members_active_email" ON "members" USING btree (lower("email")) WHERE not "members"."archived";--> statement-breakpoint
CREATE UNIQUE INDEX "orders_unknown_member" ON "orders" USING btree ("member_id") WHERE "orders"."state"='unknown';--> statement-breakpoint
CREATE INDEX "orders_member_created" ON "orders" USING btree ("member_id","created_at");--> statement-breakpoint
CREATE INDEX "refund_order_created" ON "order_refunds" USING btree ("order_id","created_at");
--> statement-breakpoint
INSERT INTO "resource_library_cache_state" ("id") VALUES (1);

--> statement-breakpoint
INSERT INTO resource_library_settings (id, config, rules) VALUES (1,
'{
  "enabled": false,
  "reviewMode": "automatic",
  "lookbackDays": 3,
  "maxChannels": 500,
  "syncHours": 24,
  "refreshHours": 24,
  "discoverHours": 24,
  "autoDiscovery": true,
  "searchBudget": 50,
  "dataBudget": 5000,
  "queries": [
    "短剧 全集",
    "漫剧 完整版",
    "小说推文",
    "短劇 全集",
    "微短剧 完整版",
    "爽剧 合集",
    "漫劇 完整版",
    "动态漫 全集",
    "小說 解說"
  ],
  "policyVersion": 2,
  "popularDays": 30,
  "popularLimit": 20,
  "newChannelsPerRun": 20,
  "discoveryPages": 2,
  "discoverySearchReserve": 20,
  "projectSearchLimit": null,
  "projectDataLimit": null,
  "projectQuotaCheckedAt": null
}'::jsonb,
'[
  {
    "id": "short-drama",
    "name": "真人短剧",
    "genre": "live_action",
    "enabled": true,
    "field": "title_description",
    "include": [
      [
        "短剧"
      ],
      [
        "短劇"
      ],
      [
        "微短剧"
      ],
      [
        "微短劇"
      ],
      [
        "爽剧"
      ],
      [
        "爽劇"
      ],
      [
        "short drama"
      ],
      [
        "shortdrama"
      ]
    ],
    "exclude": [
      "预告片",
      "預告片",
      "花絮",
      "采访",
      "採訪",
      "trailer"
    ],
    "minDuration": null,
    "maxDuration": null,
    "minViews": null
  },
  {
    "id": "animation",
    "name": "漫剧与动画",
    "genre": "animation",
    "enabled": true,
    "field": "title_description",
    "include": [
      [
        "漫剧"
      ],
      [
        "漫劇"
      ],
      [
        "动态漫"
      ],
      [
        "動態漫"
      ],
      [
        "有声漫画"
      ],
      [
        "有聲漫畫"
      ],
      [
        "动画",
        "全集"
      ],
      [
        "動畫",
        "全集"
      ]
    ],
    "exclude": [
      "预告片",
      "預告片",
      "花絮",
      "采访",
      "採訪",
      "trailer"
    ],
    "minDuration": null,
    "maxDuration": null,
    "minViews": null
  },
  {
    "id": "novel",
    "name": "小说推文",
    "genre": "novel",
    "enabled": true,
    "field": "title_description",
    "include": [
      [
        "小说",
        "推文"
      ],
      [
        "小說",
        "推文"
      ],
      [
        "小说",
        "解说"
      ],
      [
        "小說",
        "解說"
      ],
      [
        "番茄",
        "小说"
      ],
      [
        "番茄",
        "小説"
      ],
      [
        "番茄",
        "小說"
      ]
    ],
    "exclude": [
      "预告片",
      "預告片",
      "花絮",
      "采访",
      "採訪",
      "trailer"
    ],
    "minDuration": null,
    "maxDuration": null,
    "minViews": null
  }
]'::jsonb
);
