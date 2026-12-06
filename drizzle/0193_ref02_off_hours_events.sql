CREATE TABLE IF NOT EXISTS "off_hours_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL,
  "branch_id" uuid NOT NULL,
  "user_id" text NOT NULL,
  "event_title" text NOT NULL,
  "event_date" text NOT NULL,
  "hours_spent" integer NOT NULL,
  "is_rest_day_event" boolean DEFAULT false NOT NULL,
  "extra_surcharge_rate" text DEFAULT '1.0' NOT NULL,
  "justification_by_employer" text NOT NULL,
  "compensatory_rest_status" text DEFAULT 'PENDING_SELECTION' NOT NULL,
  "compensatory_rest_chosen_date" text,
  "selection_deadline" text NOT NULL,
  "legal_status" text DEFAULT 'POLICY' NOT NULL,
  "legal_basis_note" text NOT NULL,
  "created_by" text NOT NULL,
  "selected_by" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "off_hours_events_company_branch_idx" ON "off_hours_events" ("company_id", "branch_id");
CREATE INDEX IF NOT EXISTS "off_hours_events_company_user_idx" ON "off_hours_events" ("company_id", "user_id");
CREATE INDEX IF NOT EXISTS "off_hours_events_company_status_idx" ON "off_hours_events" ("company_id", "compensatory_rest_status");

ALTER TABLE "off_hours_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "off_hours_events" FORCE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'off_hours_events' AND policyname = 'off_hours_events_tenant_isolation'
  ) THEN
    CREATE POLICY "off_hours_events_tenant_isolation" ON "off_hours_events"
      USING ("company_id" = nullif(current_setting('app.current_company_id', true), '')::uuid)
      WITH CHECK ("company_id" = nullif(current_setting('app.current_company_id', true), '')::uuid);
  END IF;
END $$;
