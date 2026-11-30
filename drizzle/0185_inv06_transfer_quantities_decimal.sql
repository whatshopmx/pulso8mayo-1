-- 0185_inv06_transfer_quantities_decimal.sql
-- QSR-07 (tasks/plan.md#qsr-07): las cuatro cantidades de
-- `inventory_transfer_items` pasan de `integer` a `numeric(12,4)`, la misma
-- convención que `inventory_batches` (0051) y `production_ingredients` (0054).
--
-- En `integer` un traslado de 1.5 kg no tenía soporte consistente: el envío
-- guardaba la cantidad aprobada y la recepción rechazaba cualquier fracción
-- (`Number.isSafeInteger`), así que la mercancía real se redondeaba o no se
-- podía recibir (P1-07 de la auditoría QSR 2026-11-30).
--
-- El cast es ampliante (integer → numeric(12,4)): ningún entero existente
-- pierde valor. El rango de la columna es 99,999,999.9999; un entero mayor a
-- 99,999,999 haría fallar la migración en lugar de truncarse — se prefiere el
-- error explícito a un inventario recortado (ver `apps/scripts` de diagnóstico).
--
-- Los CHECK impiden cantidades negativas incluso por escritura directa en SQL.
-- La precisión (más de 4 decimales) se rechaza en el servicio, porque
-- `numeric(12,4)` redondearía en silencio antes de cualquier CHECK.
--
-- Reversible sólo en papel, y perdiendo fracciones:
--   ALTER TABLE "inventory_transfer_items" ALTER COLUMN "requested_quantity" TYPE integer USING round("requested_quantity");
--   (idem approved/shipped/received)
--> statement-breakpoint
ALTER TABLE "inventory_transfer_items" ALTER COLUMN "requested_quantity" SET DATA TYPE numeric(12, 4) USING "requested_quantity"::numeric;--> statement-breakpoint
ALTER TABLE "inventory_transfer_items" ALTER COLUMN "approved_quantity" SET DATA TYPE numeric(12, 4) USING "approved_quantity"::numeric;--> statement-breakpoint
ALTER TABLE "inventory_transfer_items" ALTER COLUMN "shipped_quantity" SET DATA TYPE numeric(12, 4) USING "shipped_quantity"::numeric;--> statement-breakpoint
ALTER TABLE "inventory_transfer_items" ALTER COLUMN "received_quantity" SET DATA TYPE numeric(12, 4) USING "received_quantity"::numeric;--> statement-breakpoint
ALTER TABLE "inventory_transfer_items" ADD CONSTRAINT "inventory_transfer_items_requested_quantity_nonnegative" CHECK ("requested_quantity" >= 0);--> statement-breakpoint
ALTER TABLE "inventory_transfer_items" ADD CONSTRAINT "inventory_transfer_items_approved_quantity_nonnegative" CHECK ("approved_quantity" IS NULL OR "approved_quantity" >= 0);--> statement-breakpoint
ALTER TABLE "inventory_transfer_items" ADD CONSTRAINT "inventory_transfer_items_shipped_quantity_nonnegative" CHECK ("shipped_quantity" IS NULL OR "shipped_quantity" >= 0);--> statement-breakpoint
ALTER TABLE "inventory_transfer_items" ADD CONSTRAINT "inventory_transfer_items_received_quantity_nonnegative" CHECK ("received_quantity" IS NULL OR "received_quantity" >= 0);
