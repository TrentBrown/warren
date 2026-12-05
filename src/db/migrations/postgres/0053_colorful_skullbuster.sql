CREATE TABLE "question_outcomes" (
	"id" serial PRIMARY KEY NOT NULL,
	"question_id" text NOT NULL,
	"key" text NOT NULL,
	"body" text NOT NULL,
	"links" jsonb NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "questions" (
	"id" text PRIMARY KEY NOT NULL,
	"external_key" text NOT NULL,
	"project_id" text NOT NULL,
	"run_id" text,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"options" jsonb NOT NULL,
	"recommended_option_id" text,
	"labels" jsonb NOT NULL,
	"links" jsonb NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"answer" jsonb,
	"withdrawal" jsonb,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "question_outcomes" ADD CONSTRAINT "question_outcomes_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "question_outcomes_question_key_idx" ON "question_outcomes" USING btree ("question_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "questions_external_key_idx" ON "questions" USING btree ("external_key");--> statement-breakpoint
CREATE INDEX "questions_state_created_idx" ON "questions" USING btree ("state","created_at");--> statement-breakpoint
CREATE INDEX "questions_project_idx" ON "questions" USING btree ("project_id");--> statement-breakpoint
ALTER TABLE "questions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "question_outcomes" ENABLE ROW LEVEL SECURITY;