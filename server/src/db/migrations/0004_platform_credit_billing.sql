CREATE TYPE "public"."billing_mode" AS ENUM('trial', 'live');--> statement-breakpoint
CREATE TYPE "public"."billing_operation" AS ENUM('title', 'cover', 'avatar', 'banner');--> statement-breakpoint
CREATE TYPE "public"."billing_phase" AS ENUM('asset', 'prompt');--> statement-breakpoint
CREATE TYPE "public"."billing_state" AS ENUM('reserved', 'running', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."credit_category" AS ENUM('card_gift', 'manual_gift', 'compensation', 'correction_credit', 'correction_debit', 'ai_hold', 'ai_charge', 'ai_release', 'service_refund');--> statement-breakpoint
CREATE TABLE "billing_configs" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"version_id" text NOT NULL,
	CONSTRAINT "billing_configs_singleton" CHECK ("billing_configs"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "billing_price_versions" (
	"version_id" text PRIMARY KEY NOT NULL,
	"mode" "billing_mode" NOT NULL,
	"title_price" bigint,
	"cover_price" bigint,
	"avatar_price" bigint,
	"banner_price" bigint,
	"reason" text NOT NULL,
	"operator" text NOT NULL,
	"created_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_prices_range" CHECK ("billing_price_versions"."title_price" between 0 and 1000000000000
      and "billing_price_versions"."cover_price" between 0 and 1000000000000
      and "billing_price_versions"."avatar_price" between 0 and 1000000000000
      and "billing_price_versions"."banner_price" between 0 and 1000000000000)
);
--> statement-breakpoint
CREATE TABLE "billing_quotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" uuid NOT NULL,
	"version_id" text NOT NULL,
	"task_id" text NOT NULL,
	"operation" "billing_operation" NOT NULL,
	"phase" "billing_phase" NOT NULL,
	"request_id" text NOT NULL,
	"input_sha256" text NOT NULL,
	"quoted_credits" bigint NOT NULL,
	"mode" "billing_mode" NOT NULL,
	"created_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp(6) with time zone DEFAULT now() + interval '120 seconds' NOT NULL,
	CONSTRAINT "billing_quote_hash" CHECK ("billing_quotes"."input_sha256" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "billing_quote_expiry" CHECK ("billing_quotes"."expires_at" > "billing_quotes"."created_at"),
	CONSTRAINT "billing_quote_credits" CHECK ("billing_quotes"."quoted_credits" >= 0 and ("billing_quotes"."mode" = 'live' or "billing_quotes"."quoted_credits" = 0))
);
--> statement-breakpoint
CREATE TABLE "billing_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" text NOT NULL,
	"member_id" uuid NOT NULL,
	"quote_id" uuid NOT NULL,
	"version_id" text NOT NULL,
	"task_id" text NOT NULL,
	"operation" "billing_operation" NOT NULL,
	"phase" "billing_phase" NOT NULL,
	"text_format" text NOT NULL,
	"input_sha256" text NOT NULL,
	"command_json" jsonb NOT NULL,
	"state" "billing_state" DEFAULT 'reserved' NOT NULL,
	"mode" "billing_mode" NOT NULL,
	"quoted_credits" bigint NOT NULL,
	"charged_credits" bigint DEFAULT 0 NOT NULL,
	"hold_entry_id" uuid,
	"final_entry_id" uuid,
	"input_tokens" bigint,
	"output_tokens" bigint,
	"total_tokens" bigint,
	"error_code" text,
	"error_message" text,
	"result_json" jsonb,
	"result_expires_at" timestamp(6) with time zone,
	"lease_id" uuid,
	"attempt_until" timestamp(6) with time zone,
	"created_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp(6) with time zone,
	CONSTRAINT "billing_requests_quoteId_unique" UNIQUE("quote_id"),
	CONSTRAINT "billing_request_hash" CHECK ("billing_requests"."input_sha256" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "billing_request_credits" CHECK ("billing_requests"."quoted_credits" >= 0 and "billing_requests"."charged_credits" between 0 and "billing_requests"."quoted_credits"
          and ("billing_requests"."state" = 'succeeded' or "billing_requests"."charged_credits" = 0)
          and ("billing_requests"."mode" = 'live' or "billing_requests"."quoted_credits" = 0)),
	CONSTRAINT "billing_request_result" CHECK ("billing_requests"."result_json" is null or ("billing_requests"."state" = 'succeeded' and "billing_requests"."result_expires_at" is not null)),
	CONSTRAINT "billing_request_tokens" CHECK ("billing_requests"."input_tokens" >= 0 and "billing_requests"."output_tokens" >= 0 and "billing_requests"."total_tokens" >= 0)
);
--> statement-breakpoint
CREATE TABLE "credit_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" uuid NOT NULL,
	"reservation_id" uuid,
	"card_id" uuid,
	"source_key" text NOT NULL,
	"category" "credit_category" NOT NULL,
	"delta" bigint NOT NULL,
	"balance_before" bigint NOT NULL,
	"balance_after" bigint NOT NULL,
	"available_delta" bigint NOT NULL,
	"available_after" bigint NOT NULL,
	"held_delta" bigint NOT NULL,
	"held_after" bigint NOT NULL,
	"spent_delta" bigint NOT NULL,
	"spent_after" bigint NOT NULL,
	"wallet_version" bigint NOT NULL,
	"description" text NOT NULL,
	"internal_note" text,
	"operator" text,
	"task_id" text,
	"operation" "billing_operation",
	"reversal_of" uuid,
	"created_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_entries_sourceKey_unique" UNIQUE("source_key"),
	CONSTRAINT "credit_entries_balances" CHECK ("credit_entries"."available_after" >= 0 and "credit_entries"."held_after" >= 0 and "credit_entries"."spent_after" >= 0
          and "credit_entries"."wallet_version" > 0 and "credit_entries"."balance_before" >= 0
          and "credit_entries"."delta" = "credit_entries"."available_delta" + "credit_entries"."held_delta"
          and "credit_entries"."balance_after" = "credit_entries"."available_after" + "credit_entries"."held_after"
          and "credit_entries"."balance_after" = "credit_entries"."balance_before" + "credit_entries"."delta")
);
--> statement-breakpoint
CREATE TABLE "member_wallets" (
	"member_id" uuid PRIMARY KEY NOT NULL,
	"available" bigint DEFAULT 0 NOT NULL,
	"held" bigint DEFAULT 0 NOT NULL,
	"spent" bigint DEFAULT 0 NOT NULL,
	"gifted_total" bigint DEFAULT 0 NOT NULL,
	"version" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_wallets_nonnegative" CHECK ("member_wallets"."available" >= 0 and "member_wallets"."held" >= 0 and "member_wallets"."spent" >= 0
          and "member_wallets"."gifted_total" >= 0 and "member_wallets"."version" >= 0)
);
--> statement-breakpoint
ALTER TABLE "member_closure_requests" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "orders" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_refunds" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "member_closure_requests";--> statement-breakpoint
DROP TABLE "order_refunds";--> statement-breakpoint
DROP TABLE "orders";--> statement-breakpoint
ALTER TABLE "members" DROP CONSTRAINT "members_keyId_unique";--> statement-breakpoint
ALTER TABLE "cards" DROP CONSTRAINT "cards_revision";--> statement-breakpoint
ALTER TABLE "members" DROP CONSTRAINT "members_generation";--> statement-breakpoint
ALTER TABLE "members" DROP CONSTRAINT "members_key";--> statement-breakpoint
ALTER TABLE "cards" ADD COLUMN "gift_points" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "gateway_token_digest" text;--> statement-breakpoint
ALTER TABLE "billing_configs" ADD CONSTRAINT "billing_configs_version_id_billing_price_versions_version_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."billing_price_versions"("version_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_quotes" ADD CONSTRAINT "billing_quotes_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_quotes" ADD CONSTRAINT "billing_quotes_version_id_billing_price_versions_version_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."billing_price_versions"("version_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_requests" ADD CONSTRAINT "billing_requests_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_requests" ADD CONSTRAINT "billing_requests_quote_id_billing_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."billing_quotes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_requests" ADD CONSTRAINT "billing_requests_version_id_billing_price_versions_version_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."billing_price_versions"("version_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_requests" ADD CONSTRAINT "billing_requests_hold_entry_id_credit_entries_id_fk" FOREIGN KEY ("hold_entry_id") REFERENCES "public"."credit_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_requests" ADD CONSTRAINT "billing_requests_final_entry_id_credit_entries_id_fk" FOREIGN KEY ("final_entry_id") REFERENCES "public"."credit_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_entries" ADD CONSTRAINT "credit_entries_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_entries" ADD CONSTRAINT "credit_entries_reservation_id_billing_requests_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."billing_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_entries" ADD CONSTRAINT "credit_entries_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_entries" ADD CONSTRAINT "credit_entries_reversal_of_credit_entries_id_fk" FOREIGN KEY ("reversal_of") REFERENCES "public"."credit_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_wallets" ADD CONSTRAINT "member_wallets_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "billing_quotes_member_request" ON "billing_quotes" USING btree ("member_id","request_id");--> statement-breakpoint
CREATE INDEX "billing_quotes_expiry" ON "billing_quotes" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "billing_requests_member_request" ON "billing_requests" USING btree ("member_id","request_id");--> statement-breakpoint
CREATE INDEX "billing_requests_history" ON "billing_requests" USING btree ("member_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "billing_requests_failures" ON "billing_requests" USING btree ("member_id","input_sha256","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "billing_requests_leases" ON "billing_requests" USING btree ("attempt_until") WHERE "billing_requests"."state" in ('reserved','running');--> statement-breakpoint
CREATE INDEX "billing_requests_cached_expiry" ON "billing_requests" USING btree ("result_expires_at") WHERE "billing_requests"."result_json" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "credit_entries_member_version" ON "credit_entries" USING btree ("member_id","wallet_version" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "credit_entries_reversal" ON "credit_entries" USING btree ("reversal_of");--> statement-breakpoint
CREATE INDEX "credit_entries_member_category" ON "credit_entries" USING btree ("member_id","category","wallet_version" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "credit_entries_member_created" ON "credit_entries" USING btree ("member_id","created_at" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "cards" DROP COLUMN "confirmed_revision";--> statement-breakpoint
ALTER TABLE "cards" DROP COLUMN "sync_error";--> statement-breakpoint
ALTER TABLE "members" DROP COLUMN "key_id";--> statement-breakpoint
ALTER TABLE "members" DROP COLUMN "encrypted_key";--> statement-breakpoint
ALTER TABLE "members" DROP COLUMN "generation";--> statement-breakpoint
ALTER TABLE "members" DROP COLUMN "provision_attempted";--> statement-breakpoint
ALTER TABLE "members" DROP COLUMN "provision_conflict";--> statement-breakpoint
ALTER TABLE "members" DROP COLUMN "retired_binding";--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_gatewayTokenDigest_unique" UNIQUE("gateway_token_digest");--> statement-breakpoint
ALTER TABLE "cards" ADD CONSTRAINT "cards_gift_points" CHECK ("cards"."gift_points" between 0 and 1000000000);--> statement-breakpoint
ALTER TABLE "cards" ADD CONSTRAINT "cards_revision" CHECK ("cards"."revision" > 0);--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_gateway_digest" CHECK ("members"."gateway_token_digest" ~ '^[a-f0-9]{64}$');--> statement-breakpoint
DROP TYPE "public"."binding_state";--> statement-breakpoint
DROP TYPE "public"."order_state";--> statement-breakpoint
DROP TYPE "public"."refund_state";--> statement-breakpoint
DROP TYPE "public"."removal_outcome";--> statement-breakpoint
INSERT INTO "billing_price_versions" ("version_id", "mode", "reason", "operator")
VALUES ('v1', 'live', '初始化平台计价', 'system');--> statement-breakpoint
INSERT INTO "billing_configs" ("id", "version_id") VALUES (1, 'v1');--> statement-breakpoint
INSERT INTO "member_wallets" ("member_id") SELECT "id" FROM "members";
