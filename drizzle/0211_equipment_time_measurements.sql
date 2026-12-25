-- Additive: retain legacy duration_minutes without claiming it was measured.
-- Apply before deploying writers/readers of the new columns. No backfill.
ALTER TABLE "equipment_maintenance_history"
  ADD COLUMN "estimated_duration_minutes" integer,
  ADD COLUMN "actual_duration_minutes" integer,
  ADD COLUMN "downtime_minutes" integer;
--> statement-breakpoint
ALTER TABLE "equipment_maintenance_history"
  ADD CONSTRAINT "equipment_history_estimate_nonnegative" CHECK (estimated_duration_minutes >= 0),
  ADD CONSTRAINT "equipment_history_actual_nonnegative" CHECK (actual_duration_minutes >= 0),
  ADD CONSTRAINT "equipment_history_downtime_nonnegative" CHECK (downtime_minutes >= 0);
