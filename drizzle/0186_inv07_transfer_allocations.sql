-- 0186_inv07_transfer_allocations.sql
-- QSR-08 (tasks/plan.md#qsr-08): evidencia por lote de cada envío (P0-01).
--
-- `shipTransfer` descontaba varios lotes por FEFO, pero la partida conservaba
-- sólo el `batch_id` del lote con mayor asignación; la recepción creaba un
-- lote con esa identidad y sin costo. Esta tabla guarda una fila por
-- (partida, lote) con cantidad, identidad y costo tal como estaban al enviar.
--
-- Es aditiva: no toca las columnas ni los datos existentes. Los envíos hechos
-- antes de esta migración no tienen desglose y quedan como ambiguos en el
-- diagnóstico `scripts/audits/qsr-data-diagnosis.ts` (no se inventan lotes).
--
-- `unit_cost_cents` NULL = costo desconocido al enviar, no cero.
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "inventory_transfer_allocations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "transfer_id" uuid NOT NULL,
  "transfer_item_id" uuid NOT NULL,
  "item_id" uuid NOT NULL,
  "source_batch_id" uuid NOT NULL,
  "allocation_method" text NOT NULL,
  "quantity" numeric(12,4) NOT NULL,
  "lot_number" text,
  "expiration_date" timestamp,
  "unit_cost_cents" integer,
  "created_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "inventory_transfer_allocations_quantity_positive" CHECK ("quantity" > 0),
  CONSTRAINT "inventory_transfer_allocations_method_valid" CHECK ("allocation_method" IN ('FEFO', 'EXPLICIT')),
  CONSTRAINT "inventory_transfer_allocations_cost_nonnegative" CHECK ("unit_cost_cents" IS NULL OR "unit_cost_cents" >= 0)
);--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "inventory_transfer_allocations"
    ADD CONSTRAINT "inventory_transfer_allocations_transfer_id_inventory_transfers_id_fk"
    FOREIGN KEY ("transfer_id") REFERENCES "public"."inventory_transfers"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "inventory_transfer_allocations"
    ADD CONSTRAINT "inventory_transfer_allocations_transfer_item_id_inventory_transfer_items_id_fk"
    FOREIGN KEY ("transfer_item_id") REFERENCES "public"."inventory_transfer_items"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_transfer_allocations_item_idx"
  ON "inventory_transfer_allocations" USING btree ("transfer_item_id");--> statement-breakpoint
-- Una partida no puede asignar el mismo lote dos veces: duplicaría el envío.
CREATE UNIQUE INDEX IF NOT EXISTS "inventory_transfer_allocations_item_batch_unique"
  ON "inventory_transfer_allocations" USING btree ("transfer_item_id", "source_batch_id");
