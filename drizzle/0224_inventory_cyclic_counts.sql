-- INV-CTL-06: configuración de conteos cíclicos ABC y bitácora idempotente de corridas.
CREATE TABLE IF NOT EXISTS "inventory_cyclic_count_configs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "enabled" boolean NOT NULL DEFAULT true,
  "class_a_cadence" text NOT NULL DEFAULT 'DAILY'
    CHECK ("class_a_cadence" IN ('DAILY', 'TWICE_WEEKLY', 'WEEKLY', 'MONTHLY', 'OFF')),
  "class_b_cadence" text NOT NULL DEFAULT 'TWICE_WEEKLY'
    CHECK ("class_b_cadence" IN ('DAILY', 'TWICE_WEEKLY', 'WEEKLY', 'MONTHLY', 'OFF')),
  "class_c_cadence" text NOT NULL DEFAULT 'WEEKLY'
    CHECK ("class_c_cadence" IN ('DAILY', 'TWICE_WEEKLY', 'WEEKLY', 'MONTHLY', 'OFF')),
  "lookback_days" integer NOT NULL DEFAULT 30 CHECK ("lookback_days" > 0),
  "max_daily_critical" integer NOT NULL DEFAULT 10 CHECK ("max_daily_critical" > 0),
  "updated_by" text NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "inventory_cyclic_count_configs_company_unique"
  ON "inventory_cyclic_count_configs" ("company_id");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "inventory_cyclic_count_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "branch_id" uuid NOT NULL REFERENCES "branches"("id"),
  "business_date" date NOT NULL,
  "workflow_instance_id" uuid NOT NULL,
  "item_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "inventory_cyclic_count_runs_company_branch_date_unique"
  ON "inventory_cyclic_count_runs" ("company_id", "branch_id", "business_date");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "inventory_cyclic_count_runs_company_branch_idx"
  ON "inventory_cyclic_count_runs" ("company_id", "branch_id", "business_date");--> statement-breakpoint

ALTER TABLE "inventory_cyclic_count_configs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "inventory_cyclic_count_configs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "inventory_cyclic_count_configs_tenant_isolation" ON "inventory_cyclic_count_configs";--> statement-breakpoint
CREATE POLICY "inventory_cyclic_count_configs_tenant_isolation"
  ON "inventory_cyclic_count_configs"
  AS PERMISSIVE
  FOR ALL
  USING ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);--> statement-breakpoint

ALTER TABLE "inventory_cyclic_count_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "inventory_cyclic_count_runs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "inventory_cyclic_count_runs_tenant_isolation" ON "inventory_cyclic_count_runs";--> statement-breakpoint
CREATE POLICY "inventory_cyclic_count_runs_tenant_isolation"
  ON "inventory_cyclic_count_runs"
  AS PERMISSIVE
  FOR ALL
  USING ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_app') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE "inventory_cyclic_count_configs" TO pulso_app;
    GRANT SELECT, INSERT, UPDATE ON TABLE "inventory_cyclic_count_runs" TO pulso_app;
  END IF;
END $$;
