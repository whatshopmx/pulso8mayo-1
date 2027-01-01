-- 0188_inv_rem04_po_receiving_quantities_decimal.sql
-- INV-REM-04 (tasks/plan-remediacion-inventario.md): alinea las cantidades de
-- `purchase_order_items`, `receiving_report_items` y `requisition_items` de
-- `integer` a `numeric(12,4)`, la misma convención que `inventory_batches`,
-- `inventory_movements`, `inventory_waste`, `stock_counts` e
-- `inventory_transfer_items` (0185).
--
-- Antes de este cambio, recibir una cantidad fraccionaria (p. ej. 2.5 kg de
-- carne) fallaba con error 500 de Postgres (`invalid input syntax for type
-- integer`) al insertar en `receiving_report_items` o actualizar
-- `purchase_order_items`.
--
-- El cast es ampliante (integer → numeric(12,4)): ningún entero existente
-- pierde valor. `discrepancy_qty` admite valores negativos (sobre-recepción).
--> statement-breakpoint
ALTER TABLE "purchase_order_items" ALTER COLUMN "ordered_quantity" SET DATA TYPE numeric(12, 4) USING "ordered_quantity"::numeric;--> statement-breakpoint
ALTER TABLE "purchase_order_items" ALTER COLUMN "received_quantity" SET DATA TYPE numeric(12, 4) USING "received_quantity"::numeric;--> statement-breakpoint
ALTER TABLE "purchase_order_items" ALTER COLUMN "received_quantity" SET DEFAULT '0';--> statement-breakpoint
ALTER TABLE "receiving_report_items" ALTER COLUMN "ordered_quantity" SET DATA TYPE numeric(12, 4) USING "ordered_quantity"::numeric;--> statement-breakpoint
ALTER TABLE "receiving_report_items" ALTER COLUMN "received_quantity" SET DATA TYPE numeric(12, 4) USING "received_quantity"::numeric;--> statement-breakpoint
ALTER TABLE "receiving_report_items" ALTER COLUMN "discrepancy_qty" SET DATA TYPE numeric(12, 4) USING "discrepancy_qty"::numeric;--> statement-breakpoint
ALTER TABLE "receiving_report_items" ALTER COLUMN "discrepancy_qty" SET DEFAULT '0';--> statement-breakpoint
ALTER TABLE "requisition_items" ALTER COLUMN "requested_quantity" SET DATA TYPE numeric(12, 4) USING "requested_quantity"::numeric;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'purchase_order_items_ordered_quantity_nonnegative'
  ) THEN
    ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_ordered_quantity_nonnegative" CHECK ("ordered_quantity" >= 0);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'purchase_order_items_received_quantity_nonnegative'
  ) THEN
    ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_received_quantity_nonnegative" CHECK ("received_quantity" IS NULL OR "received_quantity" >= 0);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'receiving_report_items_received_quantity_nonnegative'
  ) THEN
    ALTER TABLE "receiving_report_items" ADD CONSTRAINT "receiving_report_items_received_quantity_nonnegative" CHECK ("received_quantity" >= 0);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'requisition_items_requested_quantity_nonnegative'
  ) THEN
    ALTER TABLE "requisition_items" ADD CONSTRAINT "requisition_items_requested_quantity_nonnegative" CHECK ("requested_quantity" >= 0);
  END IF;
END $$;
