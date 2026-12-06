CREATE TABLE IF NOT EXISTS "severance_simulations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL,
  "user_id" text NOT NULL,
  "effective_date" text NOT NULL,
  "wage_zone" text NOT NULL,
  "is_ai_replacement" boolean DEFAULT false NOT NULL,
  "ai_premium_policy_enabled" boolean DEFAULT false NOT NULL,
  "legal_total_cents" integer NOT NULL,
  "ai_premium_cents" integer DEFAULT 0 NOT NULL,
  "authorized_amount_cents" integer NOT NULL,
  "minimum_wage_daily_cents" integer NOT NULL,
  "minimum_wage_source" text NOT NULL,
  "ai_premium_legal_status" text DEFAULT 'PENDING_INITIATIVE' NOT NULL,
  "status" text DEFAULT 'SIMULATED' NOT NULL,
  "inputs_snapshot" jsonb NOT NULL,
  "breakdown_snapshot" jsonb NOT NULL,
  "created_by" text NOT NULL,
  "authorized_by" text,
  "authorized_at" timestamp with time zone,
  "termination_linked_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "severance_sim_company_user_idx" ON "severance_simulations" ("company_id", "user_id");
CREATE INDEX IF NOT EXISTS "severance_sim_company_status_idx" ON "severance_simulations" ("company_id", "status");

ALTER TABLE "severance_simulations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "severance_simulations" FORCE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'severance_simulations' AND policyname = 'severance_simulations_tenant_isolation'
  ) THEN
    CREATE POLICY "severance_simulations_tenant_isolation" ON "severance_simulations"
      USING ("company_id" = nullif(current_setting('app.current_company_id', true), '')::uuid)
      WITH CHECK ("company_id" = nullif(current_setting('app.current_company_id', true), '')::uuid);
  END IF;
END $$;
