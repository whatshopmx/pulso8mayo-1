-- QSR-INV-04 (Task 6): Plantillas corporativas de mapeo POS/canal persistidas
-- en BD por empresa para reutilizarse en web, workflows (`upload-pos`) y correo.

CREATE TABLE IF NOT EXISTS "pos_csv_mapping_profiles" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "source" text DEFAULT 'pos' NOT NULL,
  "name" text DEFAULT 'Plantilla Principal' NOT NULL,
  "mapping" jsonb NOT NULL,
  "delimiter" text,
  "is_default" boolean DEFAULT true NOT NULL,
  "updated_by" text NOT NULL REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "pos_csv_mapping_profiles_default_unique"
  ON "pos_csv_mapping_profiles" ("company_id", "source")
  WHERE "is_default" = true;

CREATE INDEX IF NOT EXISTS "pos_csv_mapping_profiles_company_idx"
  ON "pos_csv_mapping_profiles" ("company_id");

ALTER TABLE "pos_csv_mapping_profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_csv_mapping_profiles" FORCE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'pos_csv_mapping_profiles'
      AND policyname = 'pos_csv_mapping_profiles_tenant_isolation'
  ) THEN
    CREATE POLICY "pos_csv_mapping_profiles_tenant_isolation"
      ON "pos_csv_mapping_profiles"
      USING ("company_id" = nullif(current_setting('app.current_company_id', true), '')::uuid)
      WITH CHECK ("company_id" = nullif(current_setting('app.current_company_id', true), '')::uuid);
  END IF;
END $$;
