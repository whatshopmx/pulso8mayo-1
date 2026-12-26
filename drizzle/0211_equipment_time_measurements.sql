-- Additive: retain legacy duration_minutes without claiming it was measured.
-- Apply before deploying writers/readers of the new columns. No backfill.
ALTER TABLE "equipment_maintenance_history"
  ADD COLUMN IF NOT EXISTS "estimated_duration_minutes" integer,
  ADD COLUMN IF NOT EXISTS "actual_duration_minutes" integer,
  ADD COLUMN IF NOT EXISTS "downtime_minutes" integer;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'equipment_history_estimate_nonnegative'
  ) THEN
    ALTER TABLE "equipment_maintenance_history"
      ADD CONSTRAINT "equipment_history_estimate_nonnegative" CHECK (estimated_duration_minutes >= 0);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'equipment_history_actual_nonnegative'
  ) THEN
    ALTER TABLE "equipment_maintenance_history"
      ADD CONSTRAINT "equipment_history_actual_nonnegative" CHECK (actual_duration_minutes >= 0);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'equipment_history_downtime_nonnegative'
  ) THEN
    ALTER TABLE "equipment_maintenance_history"
      ADD CONSTRAINT "equipment_history_downtime_nonnegative" CHECK (downtime_minutes >= 0);
  END IF;
END $$;
