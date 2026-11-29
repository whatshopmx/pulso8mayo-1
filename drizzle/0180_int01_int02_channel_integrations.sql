-- INT-01 & INT-02: Mapeo versionado de canal a receta/SKU e importación por fuente
-- Migración candidata: NO aplicar a operativo fuera de OPS-03.

CREATE TABLE IF NOT EXISTS "channel_sku_mappings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "source" text NOT NULL CHECK ("source" IN ('pos', 'uber', 'rappi', 'didi', 'otros')),
  "channel" text NOT NULL,
  "external_product_code" text NOT NULL,
  "external_product_name" text,
  "version" integer NOT NULL CHECK ("version" >= 1),
  "recipe_id" uuid REFERENCES "recipes"("id"),
  "inventory_item_id" uuid REFERENCES "inventory_items"("id"),
  "status" text NOT NULL DEFAULT 'ACTIVE' CHECK ("status" IN ('ACTIVE', 'PENDING_AMBIGUOUS', 'SUPERSEDED')),
  "effective_from" timestamp with time zone NOT NULL,
  "effective_until" timestamp with time zone,
  "created_by" text NOT NULL REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "channel_sku_mappings_version_unique"
  ON "channel_sku_mappings" ("company_id", "source", "channel", "external_product_code", "version");--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "channel_sku_mappings_active_unique"
  ON "channel_sku_mappings" ("company_id", "source", "channel", "external_product_code")
  WHERE ("status" = 'ACTIVE');--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "channel_import_batches" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "branch_id" uuid NOT NULL REFERENCES "branches"("id"),
  "source" text NOT NULL CHECK ("source" IN ('pos', 'uber', 'rappi', 'didi', 'otros')),
  "import_key" text NOT NULL,
  "revision" integer NOT NULL DEFAULT 1 CHECK ("revision" >= 1),
  "status" text NOT NULL DEFAULT 'IMPORTED' CHECK ("status" IN ('IMPORTED', 'PARTIAL_ERROR', 'VOIDED')),
  "file_name" text NOT NULL,
  "file_hash" text NOT NULL,
  "row_count" integer NOT NULL DEFAULT 0,
  "valid_row_count" integer NOT NULL DEFAULT 0,
  "error_row_count" integer NOT NULL DEFAULT 0,
  "void_reason" text,
  "voided_by" text REFERENCES "users"("id"),
  "voided_at" timestamp with time zone,
  "imported_by" text NOT NULL REFERENCES "users"("id"),
  "imported_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "channel_import_batches_rev_unique"
  ON "channel_import_batches" ("company_id", "source", "import_key", "revision");--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "channel_import_batches_active_key_unique"
  ON "channel_import_batches" ("company_id", "source", "import_key")
  WHERE ("status" <> 'VOIDED');--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "channel_import_rows" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "batch_id" uuid NOT NULL REFERENCES "channel_import_batches"("id") ON DELETE CASCADE,
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "row_number" integer NOT NULL,
  "external_order_id" text NOT NULL,
  "business_date" text NOT NULL,
  "external_product_code" text NOT NULL,
  "quantity" numeric(12, 4) NOT NULL,
  "gross_cents" bigint NOT NULL DEFAULT 0,
  "commission_cents" bigint NOT NULL DEFAULT 0,
  "net_cents" bigint NOT NULL DEFAULT 0,
  "resolved_mapping_version" integer,
  "row_status" text NOT NULL DEFAULT 'VALID' CHECK ("row_status" IN ('VALID', 'ERROR', 'PENDING_SKU')),
  "error_message" text
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "channel_import_rows_batch_idx"
  ON "channel_import_rows" ("batch_id", "row_number");--> statement-breakpoint

ALTER TABLE "channel_sku_mappings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "channel_sku_mappings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "channel_sku_mappings_tenant_isolation" ON "channel_sku_mappings";--> statement-breakpoint
CREATE POLICY "channel_sku_mappings_tenant_isolation"
  ON "channel_sku_mappings" AS PERMISSIVE FOR ALL
  USING ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);--> statement-breakpoint

ALTER TABLE "channel_import_batches" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "channel_import_batches" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "channel_import_batches_tenant_isolation" ON "channel_import_batches";--> statement-breakpoint
CREATE POLICY "channel_import_batches_tenant_isolation"
  ON "channel_import_batches" AS PERMISSIVE FOR ALL
  USING ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);--> statement-breakpoint

ALTER TABLE "channel_import_rows" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "channel_import_rows" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "channel_import_rows_tenant_isolation" ON "channel_import_rows";--> statement-breakpoint
CREATE POLICY "channel_import_rows_tenant_isolation"
  ON "channel_import_rows" AS PERMISSIVE FOR ALL
  USING ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_app') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE "channel_sku_mappings" TO pulso_app;
    GRANT SELECT, INSERT, UPDATE ON TABLE "channel_import_batches" TO pulso_app;
    GRANT SELECT, INSERT, UPDATE ON TABLE "channel_import_rows" TO pulso_app;
  END IF;
END $$;
