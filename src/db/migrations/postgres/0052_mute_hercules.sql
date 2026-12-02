ALTER TABLE "runs" ADD COLUMN "delivery_mode" text DEFAULT 'standard' NOT NULL;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "delivery_authorization" jsonb;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "delivery_result" jsonb;