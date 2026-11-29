-- OPE-04: Registro manual de disponibilidad de canales delivery (online/offline)
-- Migración candidata: NO aplicar a operativo fuera de OPS-03.

CREATE TABLE IF NOT EXISTS "delivery_channel_availability" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "branch_id" uuid NOT NULL REFERENCES "branches"("id"),
  "channel" text NOT NULL CHECK ("channel" IN ('UBER_EATS', 'RAPPI', 'DIDI_FOOD', 'PROPIO', 'OTRO')),
  "status" text NOT NULL CHECK ("status" IN ('ONLINE', 'OFFLINE')),
  "reason" text,
  "control_mode" text NOT NULL DEFAULT 'MANUAL_REPORTED' CHECK ("control_mode" IN ('MANUAL_REPORTED')),
  "estimated_downtime_minutes" integer CHECK ("estimated_downtime_minutes" IS NULL OR "estimated_downtime_minutes" >= 0),
  "threshold_alert_triggered" boolean NOT NULL DEFAULT false,
  "alert_exception_id" uuid,
  "recorded_by" text NOT NULL REFERENCES "users"("id"),
  "recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "delivery_channel_availability_offline_reason_check" CHECK (
    ("status" = 'ONLINE') OR ("status" = 'OFFLINE' AND "reason" IS NOT NULL AND length(btrim("reason")) >= 4)
  )
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "delivery_channel_availability_idx"
  ON "delivery_channel_availability" ("company_id", "branch_id", "channel", "recorded_at");--> statement-breakpoint

ALTER TABLE "delivery_channel_availability" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "delivery_channel_availability" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "delivery_channel_availability_tenant_isolation" ON "delivery_channel_availability";--> statement-breakpoint
CREATE POLICY "delivery_channel_availability_tenant_isolation"
  ON "delivery_channel_availability" AS PERMISSIVE FOR ALL
  USING ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_app') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE "delivery_channel_availability" TO pulso_app;
  END IF;
END $$;
