CREATE TYPE "public"."binding_state" AS ENUM('present', 'absent');--> statement-breakpoint
CREATE TYPE "public"."order_state" AS ENUM('draft', 'unknown', 'paid', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."refund_state" AS ENUM('freezing', 'frozen', 'resolving', 'transferred', 'cancelled', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."removal_outcome" AS ENUM('relay_closed', 'shared_account_retained', 'never_provisioned', 'relay_binding_absent');--> statement-breakpoint
CREATE TABLE "member_closure_requests" (
	"member_id" uuid PRIMARY KEY NOT NULL,
	"requested_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	"requested_by" text NOT NULL,
	"original_key_id" uuid,
	"binding_state" "binding_state",
	"resolved_key_id" uuid,
	"checked_at" timestamp(6) with time zone,
	"settlement_key_id" uuid,
	"attempt_until" timestamp(6) with time zone,
	"issue" text,
	"outcome" "removal_outcome",
	"closed_at" timestamp(6) with time zone,
	"revision" bigint DEFAULT 1 NOT NULL,
	CONSTRAINT "closure_outcome" CHECK (("member_closure_requests"."closed_at" is null) = ("member_closure_requests"."outcome" is null)),
	CONSTRAINT "closure_settlement_binding" CHECK ("member_closure_requests"."settlement_key_id" is null or ("member_closure_requests"."closed_at" is null and "member_closure_requests"."attempt_until" is null and "member_closure_requests"."binding_state" is not distinct from 'present' and "member_closure_requests"."resolved_key_id" is not distinct from "member_closure_requests"."settlement_key_id"))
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
-- Drop the retired tables together because billing_requests and credit_entries reference each other.
DROP TABLE "billing_configs", "billing_price_versions", "billing_quotes",
  "billing_requests", "credit_entries", "member_wallets";--> statement-breakpoint
ALTER TABLE "members" DROP CONSTRAINT "members_gatewayTokenDigest_unique";--> statement-breakpoint
ALTER TABLE "cards" DROP CONSTRAINT "cards_gift_points";--> statement-breakpoint
ALTER TABLE "cards" DROP CONSTRAINT "cards_revision";--> statement-breakpoint
ALTER TABLE "members" DROP CONSTRAINT "members_gateway_digest";--> statement-breakpoint
-- Migration 0004 discarded upstream bindings and confirmations. Existing cards start unconfirmed.
ALTER TABLE "cards" ADD COLUMN "confirmed_revision" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "cards" ADD COLUMN "sync_error" text;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "key_id" uuid;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "encrypted_key" "bytea";--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "generation" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "provision_attempted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "provision_conflict" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "retired_binding" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- An existing bound account may have a remote binding that 0004 could not preserve.
UPDATE "members" SET "provision_attempted" = true WHERE "card_id" IS NOT NULL AND NOT "archived";--> statement-breakpoint
ALTER TABLE "member_closure_requests" ADD CONSTRAINT "member_closure_requests_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_refunds" ADD CONSTRAINT "order_refunds_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "member_closures_pending" ON "member_closure_requests" USING btree ("requested_at") WHERE "member_closure_requests"."closed_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "orders_unknown_member" ON "orders" USING btree ("member_id") WHERE "orders"."state"='unknown';--> statement-breakpoint
CREATE INDEX "orders_member_created" ON "orders" USING btree ("member_id","created_at");--> statement-breakpoint
CREATE INDEX "refund_order_created" ON "order_refunds" USING btree ("order_id","created_at");--> statement-breakpoint
ALTER TABLE "cards" DROP COLUMN "gift_points";--> statement-breakpoint
ALTER TABLE "members" DROP COLUMN "gateway_token_digest";--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_keyId_unique" UNIQUE("key_id");--> statement-breakpoint
ALTER TABLE "cards" ADD CONSTRAINT "cards_revision" CHECK ("cards"."revision">0 and "cards"."confirmed_revision" between 0 and "cards"."revision");--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_generation" CHECK ("members"."generation" >= 0);--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_key" CHECK ("members"."encrypted_key" is null or ("members"."key_id" is not null and "members"."generation">0 and not "members"."archived"));--> statement-breakpoint
DROP TYPE "public"."billing_mode";--> statement-breakpoint
DROP TYPE "public"."billing_operation";--> statement-breakpoint
DROP TYPE "public"."billing_phase";--> statement-breakpoint
DROP TYPE "public"."billing_state";--> statement-breakpoint
DROP TYPE "public"."credit_category";
