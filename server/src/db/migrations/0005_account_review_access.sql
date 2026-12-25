CREATE TYPE "public"."account_code_purpose" AS ENUM('register', 'reset');--> statement-breakpoint
CREATE TYPE "public"."member_review_state" AS ENUM('pending', 'approved', 'rejected');--> statement-breakpoint
CREATE TABLE "account_codes" (
	"email" text PRIMARY KEY NOT NULL,
	"purpose" "account_code_purpose" NOT NULL,
	"proof" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"sent_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_codes_proof" CHECK ("account_codes"."proof" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "account_codes_attempts" CHECK ("account_codes"."attempts" between 0 and 4)
);
--> statement-breakpoint
CREATE TABLE "account_limits" (
	"bucket" text PRIMARY KEY NOT NULL,
	"count" integer NOT NULL,
	"expires" timestamp(6) with time zone NOT NULL,
	CONSTRAINT "account_limits_bucket" CHECK ("account_limits"."bucket" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "account_limits_count" CHECK ("account_limits"."count" > 0)
);
--> statement-breakpoint
CREATE TABLE "account_passwords" (
	"member_id" uuid PRIMARY KEY NOT NULL,
	"hash" "bytea" NOT NULL,
	"salt" "bytea" NOT NULL,
	"updated_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_password_proof_size" CHECK (octet_length("account_passwords"."hash") = 32 and octet_length("account_passwords"."salt") = 16)
);
--> statement-breakpoint
CREATE TABLE "account_sessions" (
	"digest" text PRIMARY KEY NOT NULL,
	"member_id" uuid NOT NULL,
	"device_label" text DEFAULT '桌面客户端' NOT NULL,
	"device_public_key" text,
	"expires" timestamp(6) with time zone NOT NULL,
	"created_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_sessions_digest" CHECK ("account_sessions"."digest" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "account_sessions_device_label" CHECK (char_length("account_sessions"."device_label") between 1 and 80),
	CONSTRAINT "account_sessions_public_key" CHECK ("account_sessions"."device_public_key" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint
CREATE TABLE "mail_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"encrypted" "bytea",
	CONSTRAINT "mail_settings_singleton" CHECK ("mail_settings"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "review_contacts" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"revision" bigint DEFAULT 1 NOT NULL,
	"message" text NOT NULL,
	"items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "review_contacts_singleton" CHECK ("review_contacts"."id" = 1),
	CONSTRAINT "review_contacts_revision" CHECK ("review_contacts"."revision" > 0),
	CONSTRAINT "review_contacts_message" CHECK (char_length("review_contacts"."message") <= 300),
	CONSTRAINT "review_contacts_items" CHECK (case when jsonb_typeof("review_contacts"."items") = 'array' then jsonb_array_length("review_contacts"."items") <= 8 else false end)
);
--> statement-breakpoint
ALTER TABLE "members" ALTER COLUMN "card_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "review_state" "member_review_state" DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "account_passwords" ADD CONSTRAINT "account_passwords_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_sessions" ADD CONSTRAINT "account_sessions_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_codes_sent" ON "account_codes" USING btree ("sent_at");--> statement-breakpoint
CREATE INDEX "account_limits_expiry" ON "account_limits" USING btree ("expires");--> statement-breakpoint
CREATE INDEX "account_sessions_member_expiry" ON "account_sessions" USING btree ("member_id","expires" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "account_sessions_expiry" ON "account_sessions" USING btree ("expires");--> statement-breakpoint
CREATE INDEX "members_review_created" ON "members" USING btree ("review_state","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
-- Existing paid access and password proofs survive the protocol change; session grants do not.
UPDATE "members" SET "review_state" = 'approved', "gateway_token_digest" = NULL;--> statement-breakpoint
INSERT INTO "account_passwords" ("member_id", "hash", "salt")
SELECT p."member_id", p."hash", p."salt"
FROM "member_passwords" p JOIN "members" m ON m."id" = p."member_id"
WHERE NOT m."archived";--> statement-breakpoint
INSERT INTO "review_contacts" ("id", "message") VALUES
  (1, '用手机扫描下方二维码联系我们。添加好友时，请备注注册邮箱，方便我们核对。');--> statement-breakpoint
INSERT INTO "mail_settings" ("id") VALUES (1);--> statement-breakpoint
ALTER TABLE "members" DROP COLUMN "registration_proof";--> statement-breakpoint
DROP TABLE "challenges";--> statement-breakpoint
DROP TABLE "device_sessions";--> statement-breakpoint
DROP TABLE "mail_codes";--> statement-breakpoint
DROP TABLE "mail_send_cooldowns";--> statement-breakpoint
DROP TABLE "member_passwords";--> statement-breakpoint
DROP TABLE "member_password_attempts";--> statement-breakpoint
DROP TYPE "public"."mail_purpose";
