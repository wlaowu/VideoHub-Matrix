CREATE TABLE "admin_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"action" text NOT NULL,
	"result" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "desktop_release_policy" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"current_id" uuid,
	"revision" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "desktop_policy_singleton" CHECK ("desktop_release_policy"."id"=1)
);
--> statement-breakpoint
CREATE TABLE "desktop_releases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version" text NOT NULL,
	"sha256" text NOT NULL,
	"size" integer NOT NULL,
	"signature" text NOT NULL,
	"schema_min" integer NOT NULL,
	"schema_max" integer NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"minimum_version" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	"withdrawn_at" timestamp with time zone,
	CONSTRAINT "desktop_releases_version_unique" UNIQUE("version"),
	CONSTRAINT "desktop_releases_sha256_unique" UNIQUE("sha256"),
	CONSTRAINT "release_limits" CHECK ("desktop_releases"."size" between 1 and 805306368 and "desktop_releases"."schema_min" between 0 and "desktop_releases"."schema_max"),
	CONSTRAINT "release_status" CHECK (("desktop_releases"."published_at" is null) = ("desktop_releases"."minimum_version" is null) and ("desktop_releases"."withdrawn_at" is null or "desktop_releases"."published_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "super_admin" ADD COLUMN "totp_secret" "bytea";--> statement-breakpoint
ALTER TABLE "super_admin" ADD COLUMN "totp_last_step" integer;--> statement-breakpoint
ALTER TABLE "super_admin" ADD COLUMN "totp_pending" "bytea";--> statement-breakpoint
ALTER TABLE "super_admin" ADD COLUMN "totp_pending_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "super_admin" ADD COLUMN "recovery_hashes" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "super_admin" ADD COLUMN "security_failures" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "super_admin" ADD COLUMN "security_retry_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "desktop_version" text;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "desktop_seen_at" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "paid_at" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "desktop_release_policy" ADD CONSTRAINT "desktop_release_policy_current_id_desktop_releases_id_fk" FOREIGN KEY ("current_id") REFERENCES "public"."desktop_releases"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admin_events_created" ON "admin_events" USING btree ("created_at" DESC NULLS LAST);
--> statement-breakpoint
INSERT INTO desktop_release_policy (id) VALUES (1);
--> statement-breakpoint
UPDATE orders o SET paid_at = coalesce((
 SELECT min(m.created_at) FROM member_operations m
 WHERE m.member_id=o.member_id AND m.action='recharge_paid' AND m.detail->>'details'=o.id::text
), o.created_at) WHERE o.state='paid';
--> statement-breakpoint
-- A non-updatable view lets the runtime attest migration order without Drizzle schema privileges.
CREATE VIEW application_migrations AS SELECT created_at,hash FROM drizzle.__drizzle_migrations GROUP BY id,created_at,hash;
