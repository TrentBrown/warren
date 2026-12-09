CREATE TABLE "run_steers" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"sent_at" text NOT NULL,
	"principal" text NOT NULL,
	"sender_kind" text NOT NULL,
	"sender_coordinator_id" text,
	"sender_label" text,
	"sender_name" text,
	"sender_verification" text NOT NULL,
	"kind" text NOT NULL,
	"kind_source" text NOT NULL,
	"body" text NOT NULL,
	"question_id" text,
	"workflow_id" text,
	"run_coordinator_id" text,
	"run_workflow_id" text,
	"priority" text NOT NULL,
	"disposition" text NOT NULL,
	"message_id" text,
	"grant_question_id" text
);
--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "workflow_id" text;--> statement-breakpoint
CREATE INDEX "run_steers_run_sent_idx" ON "run_steers" USING btree ("run_id","sent_at");--> statement-breakpoint
CREATE INDEX "run_steers_question_idx" ON "run_steers" USING btree ("question_id");--> statement-breakpoint
ALTER TABLE "run_steers" ENABLE ROW LEVEL SECURITY;