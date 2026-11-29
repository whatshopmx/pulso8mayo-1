-- FIN-02.a: Contrato versionado de cierre financiero (DRAFT / CLOSED / REOPENED)
-- Migración candidata: NO aplicar a operativo fuera de OPS-03.

CREATE TABLE IF NOT EXISTS "financial_period_close_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "year" integer NOT NULL CHECK ("year" BETWEEN 2000 AND 2100),
  "month" integer NOT NULL CHECK ("month" BETWEEN 1 AND 12),
  "version" integer NOT NULL CHECK ("version" >= 1),
  "state" text NOT NULL DEFAULT 'DRAFT' CHECK ("state" IN ('DRAFT', 'CLOSED', 'REOPENED')),
  "provisionality" text NOT NULL DEFAULT 'FIRM' CHECK ("provisionality" IN ('FIRM', 'PROVISIONAL')),
  "missing_data" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "close_reason" text,
  "closed_by" text REFERENCES "users"("id"),
  "closed_at" timestamp with time zone,
  "reopen_reason" text,
  "reopened_by" text REFERENCES "users"("id"),
  "reopened_at" timestamp with time zone,
  "snapshot_payload" jsonb,
  "created_by" text NOT NULL REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "fin_close_ver_closed_check" CHECK (
    ("state" <> 'CLOSED') OR ("closed_by" IS NOT NULL AND "closed_at" IS NOT NULL)
  ),
  CONSTRAINT "fin_close_ver_reopened_check" CHECK (
    ("state" <> 'REOPENED') OR ("reopened_by" IS NOT NULL AND "reopened_at" IS NOT NULL AND length(btrim("reopen_reason")) BETWEEN 10 AND 500)
  )
);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "financial_period_close_versions_ver_unique"
  ON "financial_period_close_versions" ("company_id", "year", "month", "version");--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "financial_period_close_versions_closed_unique"
  ON "financial_period_close_versions" ("company_id", "year", "month")
  WHERE ("state" = 'CLOSED');--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "financial_period_close_versions_period_idx"
  ON "financial_period_close_versions" ("company_id", "year", "month");--> statement-breakpoint

ALTER TABLE "financial_period_close_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "financial_period_close_versions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "financial_period_close_versions_tenant_isolation" ON "financial_period_close_versions";--> statement-breakpoint
CREATE POLICY "financial_period_close_versions_tenant_isolation"
  ON "financial_period_close_versions" AS PERMISSIVE FOR ALL
  USING ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_app') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE "financial_period_close_versions" TO pulso_app;
  END IF;
END $$;
