-- 0190_inv_rem14_batch_storage_location.sql
-- INV-REM-14 (tasks/plan-remediacion-inventario.md): vincula `inventory_batches`
-- con `storage_locations` para rastrear stock físico y filtrar conteos por zona
-- (Cámara Fría, Congelador, Barra, Almacén Seco).
--> statement-breakpoint
ALTER TABLE "inventory_batches" ADD COLUMN IF NOT EXISTS "storage_location_id" uuid;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_batches_branch_location_idx" ON "inventory_batches" ("branch_id", "storage_location_id") WHERE "storage_location_id" IS NOT NULL;
