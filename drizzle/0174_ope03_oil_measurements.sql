-- OPE-03.aceite: Medición de calidad de aceite (TPM/tiras/color), recambio y evidencia
-- Migración candidata: NO aplicar a operativo fuera de OPS-03.

CREATE TABLE IF NOT EXISTS "fryer_oil_measurements" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "branch_id" uuid NOT NULL REFERENCES "branches"("id"),
  "equipment_id" uuid REFERENCES "branch_equipments"("id"),
  "station_name" text NOT NULL,
  "reading_value" numeric(8, 2) NOT NULL CHECK ("reading_value" >= 0),
  "unit" text NOT NULL DEFAULT 'TPM_PERCENT' CHECK ("unit" IN ('TPM_PERCENT', 'TEST_STRIP_LEVEL', 'COLOR_SCALE')),
  "max_allowed_value" numeric(8, 2) NOT NULL CHECK ("max_allowed_value" > 0),
  "out_of_range" boolean NOT NULL DEFAULT false,
  "action_required" text NOT NULL DEFAULT 'NONE' CHECK ("action_required" IN ('NONE', 'REPLACE_OIL', 'DISCARD_AND_CLEAN')),
  "action_exception_id" uuid,
  "oil_replaced" boolean NOT NULL DEFAULT false,
  "replaced_by" text REFERENCES "users"("id"),
  "replaced_at" timestamp with time zone,
  "evidence_id" uuid,
  "evidence_url" text,
  "notes" text,
  "measured_by" text NOT NULL REFERENCES "users"("id"),
  "measured_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "fryer_oil_measurements_replacement_check" CHECK (
    ("oil_replaced" = false) OR ("oil_replaced" = true AND "replaced_by" IS NOT NULL AND "replaced_at" IS NOT NULL)
  )
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "fryer_oil_measurements_company_branch_idx"
  ON "fryer_oil_measurements" ("company_id", "branch_id", "measured_at");--> statement-breakpoint

ALTER TABLE "fryer_oil_measurements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "fryer_oil_measurements" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "fryer_oil_measurements_tenant_isolation" ON "fryer_oil_measurements";--> statement-breakpoint
CREATE POLICY "fryer_oil_measurements_tenant_isolation"
  ON "fryer_oil_measurements"
  AS PERMISSIVE
  FOR ALL
  USING ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_app') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE "fryer_oil_measurements" TO pulso_app;
  END IF;
END $$;
