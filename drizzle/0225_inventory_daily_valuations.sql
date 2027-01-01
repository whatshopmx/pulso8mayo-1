-- INV-CTL-08: valorización diaria del inventario por sucursal (upsert idempotente).
CREATE TABLE IF NOT EXISTS "inventory_daily_valuations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "branch_id" uuid NOT NULL REFERENCES "branches"("id"),
  "valuation_date" date NOT NULL,
  "value_cents" bigint NOT NULL DEFAULT 0 CHECK ("value_cents" >= 0),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "inventory_daily_valuations_company_branch_date_unique"
  ON "inventory_daily_valuations" ("company_id", "branch_id", "valuation_date");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "inventory_daily_valuations_company_branch_date_idx"
  ON "inventory_daily_valuations" ("company_id", "branch_id", "valuation_date");--> statement-breakpoint

ALTER TABLE "inventory_daily_valuations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "inventory_daily_valuations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "inventory_daily_valuations_tenant_isolation" ON "inventory_daily_valuations";--> statement-breakpoint
CREATE POLICY "inventory_daily_valuations_tenant_isolation"
  ON "inventory_daily_valuations"
  AS PERMISSIVE
  FOR ALL
  USING ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_app') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE "inventory_daily_valuations" TO pulso_app;
  END IF;
END $$;
