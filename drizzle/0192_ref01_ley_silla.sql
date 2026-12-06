CREATE TABLE IF NOT EXISTS "ley_silla_assessments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL,
  "branch_id" uuid NOT NULL,
  "job_role" text NOT NULL,
  "standing_risk_type" text NOT NULL,
  "hours_standing_per_shift" integer NOT NULL,
  "has_backrest_chair" boolean NOT NULL,
  "seat_location" text NOT NULL,
  "rit_pauses_configured" boolean NOT NULL,
  "pause_interval_minutes" integer NOT NULL,
  "is_compliant" boolean NOT NULL,
  "risk_score" integer NOT NULL,
  "status" text NOT NULL,
  "violations" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "recommendations" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "legal_basis" text NOT NULL,
  "evaluated_by" text NOT NULL,
  "evaluated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "ley_silla_company_branch_idx" ON "ley_silla_assessments" ("company_id", "branch_id");
CREATE INDEX IF NOT EXISTS "ley_silla_company_evaluated_idx" ON "ley_silla_assessments" ("company_id", "evaluated_at");

ALTER TABLE "ley_silla_assessments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ley_silla_assessments" FORCE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'ley_silla_assessments' AND policyname = 'ley_silla_tenant_isolation'
  ) THEN
    CREATE POLICY "ley_silla_tenant_isolation" ON "ley_silla_assessments"
      USING ("company_id" = nullif(current_setting('app.current_company_id', true), '')::uuid)
      WITH CHECK ("company_id" = nullif(current_setting('app.current_company_id', true), '')::uuid);
  END IF;
END $$;
