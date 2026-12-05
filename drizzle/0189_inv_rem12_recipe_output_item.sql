-- 0189_inv_rem12_recipe_output_item.sql
-- INV-REM-12 (tasks/plan-remediacion-inventario.md): vincula opcionalmente una
-- receta de sub-receta / semi-elaborado a un `inventory_items.id` de salida
-- para generar lotes `AVAILABLE` (`origin = 'PRODUCTION'`) en clientes con
-- `tenant_operating_config.food_production IN ('COCINA_CENTRAL', 'MIXTO')`.
--> statement-breakpoint
ALTER TABLE "recipes" ADD COLUMN IF NOT EXISTS "output_item_id" uuid;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "recipes_output_item_idx" ON "recipes" ("company_id", "output_item_id") WHERE "output_item_id" IS NOT NULL;
