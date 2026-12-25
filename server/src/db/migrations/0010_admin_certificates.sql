CREATE TABLE "certificate_operations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"body" jsonb NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "certificate_operations_requested_at" ON "certificate_operations" USING btree ("requested_at");