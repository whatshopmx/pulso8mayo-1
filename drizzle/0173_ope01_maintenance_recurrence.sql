-- OPE-01.a / OPE-01.b: Recurrencias de mantenimiento (zona, responsable, vigencia)
-- y generación durable sin duplicados por clave de ocurrencia.
-- Migración candidata: NO aplicar a operativo fuera de OPS-03.

ALTER TABLE "equipment_maintenance_schedules"
  ADD COLUMN IF NOT EXISTS "zone" text,
  ADD COLUMN IF NOT EXISTS "assignee_id" text REFERENCES "users"("id"),
  ADD COLUMN IF NOT EXISTS "effective_from" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "effective_until" timestamp with time zone;--> statement-breakpoint

ALTER TABLE "equipment_maintenance_history"
  ADD COLUMN IF NOT EXISTS "schedule_id" uuid REFERENCES "equipment_maintenance_schedules"("id"),
  ADD COLUMN IF NOT EXISTS "occurrence_key" text,
  ADD COLUMN IF NOT EXISTS "assignee_id" text REFERENCES "users"("id"),
  ADD COLUMN IF NOT EXISTS "zone" text;--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "equipment_maintenance_history_schedule_occurrence_unique"
  ON "equipment_maintenance_history" ("company_id", "schedule_id", "occurrence_key")
  WHERE ("schedule_id" IS NOT NULL AND "occurrence_key" IS NOT NULL);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "equipment_maintenance_schedules_due_idx"
  ON "equipment_maintenance_schedules" ("company_id", "branch_id", "is_active", "next_scheduled_date");--> statement-breakpoint

ALTER TABLE "equipment_maintenance_schedules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "equipment_maintenance_schedules" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "equipment_maintenance_schedules_tenant_isolation" ON "equipment_maintenance_schedules";--> statement-breakpoint
CREATE POLICY "equipment_maintenance_schedules_tenant_isolation"
  ON "equipment_maintenance_schedules"
  AS PERMISSIVE
  FOR ALL
  USING ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_app') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE "equipment_maintenance_schedules" TO pulso_app;
    GRANT SELECT, INSERT, UPDATE ON TABLE "equipment_maintenance_history" TO pulso_app;
  END IF;
END $$;
