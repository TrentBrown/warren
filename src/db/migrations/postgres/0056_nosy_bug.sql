ALTER TABLE "events" ADD COLUMN "source_seq" integer;--> statement-breakpoint
-- warren#26 backfill. Rows the bridge stored carry a non-null "origin"
-- (since warren-5a07); keep their sandbox seq as "source_seq", the bridge's
-- resume cursor. Warren-authored rows keep NULL.
UPDATE "events" SET "source_seq" = "sandbox_event_seq" WHERE "origin" IS NOT NULL;--> statement-breakpoint
-- Renumber each run in id (insertion) order with a running maximum,
-- new_i = max(old_i, new_{i-1} + 1) = rn_i + max_{j<=i}(old_j - rn_j).
-- A tie, or a row stored after a row with a higher seq (a late Warren row),
-- moves up past everything inserted before it; a run with neither keeps
-- every value; no value moves down.
UPDATE "events" SET "sandbox_event_seq" = "renumbered"."new_seq" FROM (
	SELECT "id", "rn" + MAX("sandbox_event_seq" - "rn") OVER (
		PARTITION BY "run_id" ORDER BY "id" ROWS UNBOUNDED PRECEDING
	) AS "new_seq"
	FROM (
		SELECT "id", "run_id", "sandbox_event_seq",
			ROW_NUMBER() OVER (PARTITION BY "run_id" ORDER BY "id") AS "rn"
		FROM "events"
	) AS "numbered"
) AS "renumbered"
WHERE "events"."id" = "renumbered"."id" AND "events"."sandbox_event_seq" <> "renumbered"."new_seq";--> statement-breakpoint
DROP INDEX "events_run_seq_idx";--> statement-breakpoint
CREATE UNIQUE INDEX "events_run_seq_idx" ON "events" USING btree ("run_id","sandbox_event_seq");
