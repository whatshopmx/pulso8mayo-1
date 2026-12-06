-- QSR-INV-09 (Task 15): Tipo de unidad operativa (`STORE` | `CEDIS` | `DARK_KITCHEN`)
-- en `branches` para excluir CEDIS de rankings de venta/Food Cost de tienda.

ALTER TABLE "branches"
  ADD COLUMN IF NOT EXISTS "branch_type" text DEFAULT 'STORE' NOT NULL;

CREATE INDEX IF NOT EXISTS "branches_company_type_idx"
  ON "branches" ("company_id", "branch_type");
