-- INV-05: Parámetros PAR / min-max por sucursal e insumo
-- Migración candidata: NO aplicar a operativo fuera de OPS-03.

CREATE TABLE IF NOT EXISTS "branch_inventory_par_configs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "branch_id" uuid NOT NULL REFERENCES "branches"("id"),
  "item_id" uuid NOT NULL REFERENCES "inventory_items"("id"),
  "min_level" numeric(12, 4) NOT NULL DEFAULT 0 CHECK ("min_level" >= 0),
  "max_level" numeric(12, 4) CHECK ("max_level" IS NULL OR "max_level" >= "min_level"),
  "par_level" numeric(12, 4) CHECK ("par_level" IS NULL OR "par_level" >= "min_level"),
  "lead_time_days" integer CHECK ("lead_time_days" IS NULL OR "lead_time_days" >= 0),
  "updated_by" text NOT NULL REFERENCES "users"("id"),
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "branch_inventory_par_configs_unique"
  ON "branch_inventory_par_configs" ("company_id", "branch_id", "item_id");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "branch_inventory_par_configs_company_branch_idx"
  ON "branch_inventory_par_configs" ("company_id", "branch_id");--> statement-breakpoint

ALTER TABLE "branch_inventory_par_configs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "branch_inventory_par_configs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "branch_inventory_par_configs_tenant_isolation" ON "branch_inventory_par_configs";--> statement-breakpoint
CREATE POLICY "branch_inventory_par_configs_tenant_isolation"
  ON "branch_inventory_par_configs"
  AS PERMISSIVE
  FOR ALL
  USING ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_app') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE "branch_inventory_par_configs" TO pulso_app;
  END IF;
END $$;
