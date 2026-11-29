-- OPE-03.handoff: Entrega de turno con pendientes trazables, aceptación explícita e idempotencia
-- Migración candidata: NO aplicar a operativo fuera de OPS-03.

CREATE TABLE IF NOT EXISTS "shift_handoffs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "branch_id" uuid NOT NULL REFERENCES "branches"("id"),
  "handoff_key" text NOT NULL,
  "outgoing_shift" text NOT NULL,
  "incoming_shift" text NOT NULL,
  "handed_over_by" text NOT NULL REFERENCES "users"("id"),
  "handed_over_at" timestamp with time zone DEFAULT now() NOT NULL,
  "status" text NOT NULL DEFAULT 'PENDING_ACCEPTANCE' CHECK ("status" IN ('PENDING_ACCEPTANCE', 'ACCEPTED', 'REJECTED')),
  "accepted_by" text REFERENCES "users"("id"),
  "accepted_at" timestamp with time zone,
  "acceptance_notes" text,
  "summary_notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "shift_handoffs_acceptance_check" CHECK (
    ("status" <> 'ACCEPTED') OR ("accepted_by" IS NOT NULL AND "accepted_at" IS NOT NULL AND "accepted_by" <> "handed_over_by")
  )
);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "shift_handoffs_company_key_unique"
  ON "shift_handoffs" ("company_id", "handoff_key");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "shift_handoffs_company_branch_idx"
  ON "shift_handoffs" ("company_id", "branch_id", "handed_over_at");--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "shift_handoff_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "handoff_id" uuid NOT NULL REFERENCES "shift_handoffs"("id") ON DELETE CASCADE,
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "item_key" text NOT NULL,
  "origin_type" text NOT NULL,
  "origin_id" text,
  "owner_id" text NOT NULL REFERENCES "users"("id"),
  "title" text NOT NULL,
  "notes" text,
  "status" text NOT NULL DEFAULT 'OPEN' CHECK ("status" IN ('OPEN', 'CARRIED_OVER', 'RESOLVED')),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "shift_handoff_items_handoff_key_unique"
  ON "shift_handoff_items" ("handoff_id", "item_key");--> statement-breakpoint

ALTER TABLE "shift_handoffs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "shift_handoffs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "shift_handoffs_tenant_isolation" ON "shift_handoffs";--> statement-breakpoint
CREATE POLICY "shift_handoffs_tenant_isolation"
  ON "shift_handoffs" AS PERMISSIVE FOR ALL
  USING ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);--> statement-breakpoint

ALTER TABLE "shift_handoff_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "shift_handoff_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "shift_handoff_items_tenant_isolation" ON "shift_handoff_items";--> statement-breakpoint
CREATE POLICY "shift_handoff_items_tenant_isolation"
  ON "shift_handoff_items" AS PERMISSIVE FOR ALL
  USING ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK ("company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_app') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE "shift_handoffs" TO pulso_app;
    GRANT SELECT, INSERT, UPDATE ON TABLE "shift_handoff_items" TO pulso_app;
  END IF;
END $$;
