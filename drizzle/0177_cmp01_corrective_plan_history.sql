-- CMP-01: Historial append-only de cierre y reapertura de planes correctivos
-- Migración candidata: NO aplicar a operativo fuera de OPS-03.

CREATE TABLE IF NOT EXISTS "corrective_plan_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "branch_id" uuid REFERENCES "branches"("id"),
  "plan_id" uuid NOT NULL REFERENCES "nom035_action_plans"("id") ON DELETE CASCADE,
  "event_type" text NOT NULL CHECK ("event_type" IN ('CLOSED', 'REOPENED')),
  "cycle_number" integer NOT NULL DEFAULT 1 CHECK ("cycle_number" >= 1),
  "action_summary" text,
  "evidence_id" uuid,
  "verified_by" text REFERENCES "users"("id"),
  "actor_id" text NOT NULL REFERENCES "users"("id"),
  "reason" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "corrective_plan_events_close_check" CHECK (
    ("event_type" <> 'CLOSED') OR ("action_summary" IS NOT NULL AND "evidence_id" IS NOT NULL AND "verified_by" IS NOT NULL)
  ),
  CONSTRAINT "corrective_plan_events_reopen_check" CHECK (
    ("event_type" <> 'REOPENED') OR ("reason" IS NOT NULL AND length(btrim("reason")) >= 10)
  )
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "corrective_plan_events_company_plan_idx"
  ON "corrective_plan_events" ("company_id", "plan_id", "created_at");--> statement-breakpoint

ALTER TABLE "corrective_plan_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "corrective_plan_events" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "corrective_plan_events_tenant_isolation" ON "corrective_plan_events";--> statement-breakpoint
CREATE POLICY "corrective_plan_events_tenant_isolation"
  ON "corrective_plan_events" AS PERMISSIVE FOR ALL
  USING ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_app') THEN
    GRANT SELECT, INSERT ON TABLE "corrective_plan_events" TO pulso_app;
  END IF;
END $$;
