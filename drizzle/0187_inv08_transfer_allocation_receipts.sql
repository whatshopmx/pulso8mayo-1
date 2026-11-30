-- 0187_inv08_transfer_allocation_receipts.sql
-- QSR-09 (tasks/plan.md#qsr-09): cantidad recibida por lote (P0-01).
--
-- El envío ya guarda una asignación por (partida, lote) con su identidad y
-- costo (0186). Sin registrar la recepción por asignación, el destino seguía
-- creando un solo lote y el valor recibido no era trazable por lote.
--
-- `received_quantity` NULL significa "esta asignación todavía no se recibió";
-- `0` es una recepción válida en la que no llegó mercancía de ese lote y toda
-- la cantidad se registra como merma en tránsito.
--
-- Aditiva: no reescribe asignaciones históricas ni inventa recepciones. Las
-- transferencias anteriores a 0186 no tienen desglose y siguen el camino
-- anterior (lectura del lote principal) sin fila de asignación.
--> statement-breakpoint
ALTER TABLE "inventory_transfer_allocations" ADD COLUMN IF NOT EXISTS "received_quantity" numeric(12,4);--> statement-breakpoint
ALTER TABLE "inventory_transfer_allocations" ADD CONSTRAINT "inventory_transfer_allocations_received_quantity_nonnegative" CHECK ("received_quantity" IS NULL OR "received_quantity" >= 0);
