-- FIN-04: Solicitud de pago trazable (obligación única, aprobación/ejecución independientes y saldo)
-- Migración candidata: NO aplicar a operativo fuera de OPS-03.

CREATE TABLE IF NOT EXISTS "payment_requests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "branch_id" uuid REFERENCES "branches"("id"),
  "obligation_type" text NOT NULL CHECK ("obligation_type" IN ('INVOICE', 'EXPENSE', 'PAYROLL', 'SERVICE_ORDER', 'OTHER')),
  "obligation_id" text NOT NULL,
  "description" text NOT NULL,
  "currency" text NOT NULL DEFAULT 'MXN',
  "total_amount_cents" bigint NOT NULL CHECK ("total_amount_cents" > 0),
  "paid_amount_cents" bigint NOT NULL DEFAULT 0 CHECK ("paid_amount_cents" >= 0),
  "remaining_balance_cents" bigint NOT NULL CHECK ("remaining_balance_cents" >= 0),
  "approval_status" text NOT NULL DEFAULT 'PENDING' CHECK ("approval_status" IN ('PENDING', 'APPROVED', 'REJECTED')),
  "execution_status" text NOT NULL DEFAULT 'UNPAID' CHECK ("execution_status" IN ('UNPAID', 'PARTIAL', 'PAID', 'CANCELLED')),
  "payment_run_id" uuid,
  "requested_by" text NOT NULL REFERENCES "users"("id"),
  "approved_by" text REFERENCES "users"("id"),
  "approved_at" timestamp with time zone,
  "approval_reason" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "payment_requests_balance_check" CHECK ("paid_amount_cents" + "remaining_balance_cents" = "total_amount_cents")
);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "payment_requests_company_obligation_unique"
  ON "payment_requests" ("company_id", "obligation_type", "obligation_id");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "payment_requests_company_status_idx"
  ON "payment_requests" ("company_id", "approval_status", "execution_status");--> statement-breakpoint

ALTER TABLE "payment_requests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "payment_requests" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS "payment_requests_tenant_isolation" ON "payment_requests";--> statement-breakpoint
CREATE POLICY "payment_requests_tenant_isolation"
  ON "payment_requests" AS PERMISSIVE FOR ALL
  USING ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_app') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE "payment_requests" TO pulso_app;
  END IF;
END $$;
