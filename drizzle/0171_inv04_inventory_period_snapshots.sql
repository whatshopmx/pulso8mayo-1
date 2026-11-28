-- INV-04: Congelar costo y varianza del período por sucursal
-- Migración candidata: NO aplicar a operativo fuera de OPS-03.

CREATE TABLE IF NOT EXISTS "inventory_period_snapshots" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "branch_id" uuid NOT NULL REFERENCES "branches"("id"),
  "period_start" date NOT NULL,
  "period_end" date NOT NULL,
  "version" integer NOT NULL CHECK ("version" >= 1),
  "status" text NOT NULL DEFAULT 'ACTIVE' CHECK ("status" IN ('ACTIVE', 'SUPERSEDED')),
  "costing_method" text NOT NULL CHECK ("costing_method" IN ('LAST_COST', 'AVERAGE_COST')),
  "currency" text NOT NULL DEFAULT 'MXN',
  "fingerprint" text NOT NULL,
  "usage_cost_cents" bigint NOT NULL DEFAULT 0,
  "waste_cost_cents" bigint NOT NULL DEFAULT 0,
  "adjustment_cost_cents" bigint NOT NULL DEFAULT 0,
  "receiving_cost_cents" bigint NOT NULL DEFAULT 0,
  "variance_cost_cents" bigint NOT NULL DEFAULT 0,
  "waste_percent_bps" integer NOT NULL DEFAULT 0 CHECK ("waste_percent_bps" >= 0),
  "used_cost_fallback" boolean NOT NULL DEFAULT false,
  "sources" jsonb NOT NULL,
  "item_lines" jsonb NOT NULL,
  "closed_by" text NOT NULL REFERENCES "users"("id"),
  "closed_at" timestamp with time zone DEFAULT now() NOT NULL,
  "close_reason" text,
  "reopened_by" text REFERENCES "users"("id"),
  "reopened_at" timestamp with time zone,
  "reopen_reason" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "inventory_period_snapshots_window_check" CHECK ("period_start" <= "period_end"),
  CONSTRAINT "inventory_period_snapshots_reopen_state_check" CHECK (
    ("status" = 'ACTIVE' AND "reopened_by" IS NULL AND "reopened_at" IS NULL AND "reopen_reason" IS NULL)
    OR ("status" = 'SUPERSEDED' AND "reopened_by" IS NOT NULL AND "reopened_at" IS NOT NULL AND length(btrim("reopen_reason")) BETWEEN 10 AND 500)
  )
);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "inventory_period_snapshots_version_unique"
  ON "inventory_period_snapshots" ("company_id", "branch_id", "period_start", "period_end", "version");--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "inventory_period_snapshots_active_unique"
  ON "inventory_period_snapshots" ("company_id", "branch_id", "period_start", "period_end")
  WHERE ("status" = 'ACTIVE');--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "inventory_period_snapshots_company_branch_idx"
  ON "inventory_period_snapshots" ("company_id", "branch_id", "period_start", "period_end");--> statement-breakpoint

ALTER TABLE "inventory_period_snapshots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "inventory_period_snapshots" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "inventory_period_snapshots_tenant_isolation" ON "inventory_period_snapshots";--> statement-breakpoint
CREATE POLICY "inventory_period_snapshots_tenant_isolation"
  ON "inventory_period_snapshots"
  AS PERMISSIVE
  FOR ALL
  USING ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_app') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE "inventory_period_snapshots" TO pulso_app;
  END IF;
END $$;
