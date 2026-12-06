-- QSR-INV-03 (Tasks 4 & 5): Política de déficit diferido en ventas POS y tabla
-- de déficits abiertos reconciliables al recibir mercancía.

ALTER TABLE "tenant_operating_config"
  ADD COLUMN IF NOT EXISTS "sale_shortfall_policy" text DEFAULT 'BLOCK';

CREATE TABLE IF NOT EXISTS "inventory_consumption_shortfalls" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "branch_id" uuid NOT NULL REFERENCES "branches"("id"),
  "item_id" uuid NOT NULL,
  "unit" text NOT NULL,
  "identity_id" uuid,
  "sale_revision" integer,
  "shortfall_quantity" numeric(12, 4) NOT NULL,
  "remaining_quantity" numeric(12, 4) NOT NULL,
  "status" text DEFAULT 'OPEN' NOT NULL,
  "reconciled_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "inv_shortfalls_company_branch_status_idx"
  ON "inventory_consumption_shortfalls" ("company_id", "branch_id", "status");
CREATE INDEX IF NOT EXISTS "inv_shortfalls_branch_item_status_idx"
  ON "inventory_consumption_shortfalls" ("branch_id", "item_id", "status");
CREATE INDEX IF NOT EXISTS "inv_shortfalls_identity_idx"
  ON "inventory_consumption_shortfalls" ("identity_id");

ALTER TABLE "inventory_consumption_shortfalls" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "inventory_consumption_shortfalls" FORCE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'inventory_consumption_shortfalls'
      AND policyname = 'inventory_consumption_shortfalls_tenant_isolation'
  ) THEN
    CREATE POLICY "inventory_consumption_shortfalls_tenant_isolation"
      ON "inventory_consumption_shortfalls"
      USING ("company_id" = nullif(current_setting('app.current_company_id', true), '')::uuid)
      WITH CHECK ("company_id" = nullif(current_setting('app.current_company_id', true), '')::uuid);
  END IF;
END $$;
