-- QSR-INV-07 (Tasks 12 & 13): Modificadores POS (`recipe_modifiers`) y reglas
-- de empaques por canal (`channel_packaging_rules`) con aislamiento RLS.

CREATE TABLE IF NOT EXISTS "recipe_modifiers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "name" text NOT NULL,
  "external_code" text NOT NULL,
  "action" text NOT NULL,
  "item_id" uuid NOT NULL,
  "replace_item_id" uuid,
  "quantity" numeric(12, 4) NOT NULL,
  "unit" text NOT NULL,
  "price_delta_cents" integer DEFAULT 0 NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "recipe_modifiers_company_code_unique"
  ON "recipe_modifiers" ("company_id", "external_code");
CREATE INDEX IF NOT EXISTS "recipe_modifiers_company_idx"
  ON "recipe_modifiers" ("company_id");

ALTER TABLE "recipe_modifiers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "recipe_modifiers" FORCE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'recipe_modifiers'
      AND policyname = 'recipe_modifiers_tenant_isolation'
  ) THEN
    CREATE POLICY "recipe_modifiers_tenant_isolation"
      ON "recipe_modifiers"
      USING ("company_id" = nullif(current_setting('app.current_company_id', true), '')::uuid)
      WITH CHECK ("company_id" = nullif(current_setting('app.current_company_id', true), '')::uuid);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "channel_packaging_rules" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "channel" text NOT NULL,
  "scope" text DEFAULT 'PER_RECIPE' NOT NULL,
  "recipe_id" uuid,
  "category" text,
  "item_id" uuid NOT NULL,
  "quantity" numeric(12, 4) NOT NULL,
  "unit" text NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "channel_packaging_rules_company_channel_idx"
  ON "channel_packaging_rules" ("company_id", "channel", "active");

ALTER TABLE "channel_packaging_rules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "channel_packaging_rules" FORCE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'channel_packaging_rules'
      AND policyname = 'channel_packaging_rules_tenant_isolation'
  ) THEN
    CREATE POLICY "channel_packaging_rules_tenant_isolation"
      ON "channel_packaging_rules"
      USING ("company_id" = nullif(current_setting('app.current_company_id', true), '')::uuid)
      WITH CHECK ("company_id" = nullif(current_setting('app.current_company_id', true), '')::uuid);
  END IF;
END $$;
