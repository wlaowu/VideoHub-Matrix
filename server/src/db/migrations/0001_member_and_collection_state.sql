CREATE TABLE "resource_library_removals" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "resource_library_removals_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"kind" text NOT NULL,
	"resource_hash" text NOT NULL,
	"prior_revision" bigint NOT NULL,
	"prior_state" text NOT NULL,
	"removed_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	"restored_at" timestamp(6) with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX "resource_removal_active" ON "resource_library_removals" USING btree ("kind","resource_hash") WHERE "resource_library_removals"."restored_at" is null;