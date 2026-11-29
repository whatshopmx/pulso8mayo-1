-- Folios consecutivos auditables para Tesorería y CxP:
--   CP-[SUCURSAL|CORP]-[AÑO]-[0001] -> payment_runs (emitido en DRAFT -> PENDING_APPROVAL)
--   SP-[SUCURSAL|CORP]-[AÑO]-[0001] -> payment_requests (emitido al crear)
--   GO-[SUCURSAL]-[AÑO]-[0001]      -> operating_expenses (emitido al registrar)

ALTER TYPE "approval_doc_type" ADD VALUE IF NOT EXISTS 'CP';--> statement-breakpoint
ALTER TYPE "approval_doc_type" ADD VALUE IF NOT EXISTS 'SP';--> statement-breakpoint
ALTER TYPE "approval_doc_type" ADD VALUE IF NOT EXISTS 'GO';--> statement-breakpoint

-- Permitir contadores corporativos (branch_id NULL -> scope_key = 'CORP') sin romper series existentes.
ALTER TABLE "folio_counters" ALTER COLUMN "branch_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "folio_counters" ADD COLUMN IF NOT EXISTS "scope_key" text;--> statement-breakpoint
UPDATE "folio_counters"
SET "scope_key" = COALESCE("branch_id"::text, 'CORP')
WHERE "scope_key" IS NULL;--> statement-breakpoint
ALTER TABLE "folio_counters" ALTER COLUMN "scope_key" SET NOT NULL;--> statement-breakpoint

DROP INDEX IF EXISTS "folio_counters_unique";--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "folio_counters_unique"
  ON "folio_counters" ("company_id", "scope_key", "doc_type", "year");--> statement-breakpoint

-- Columna `folio` e índice único parcial por empresa en las 3 tablas financieras.
ALTER TABLE "payment_runs" ADD COLUMN IF NOT EXISTS "folio" text;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "payment_runs_company_folio_unique"
  ON "payment_runs" ("company_id", "folio")
  WHERE "folio" IS NOT NULL;--> statement-breakpoint

ALTER TABLE "payment_requests" ADD COLUMN IF NOT EXISTS "folio" text;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "payment_requests_company_folio_unique"
  ON "payment_requests" ("company_id", "folio")
  WHERE "folio" IS NOT NULL;--> statement-breakpoint

ALTER TABLE "operating_expenses" ADD COLUMN IF NOT EXISTS "folio" text;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "operating_expenses_company_folio_unique"
  ON "operating_expenses" ("company_id", "folio")
  WHERE "folio" IS NOT NULL;
