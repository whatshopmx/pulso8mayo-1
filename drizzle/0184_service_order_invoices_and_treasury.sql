-- Separación de Órdenes de Servicio (SERVICE_ORDER) como destino de primera clase
-- en invoices, tipo de partida en Tesorería, y unificación de contrapartes (payee_id)
-- en service_providers y recurring_contracts.

-- 1. Tipo de partida SERVICE_ORDER en corridas de pago de Tesorería.
ALTER TYPE "payment_run_item_type" ADD VALUE IF NOT EXISTS 'SERVICE_ORDER';--> statement-breakpoint

-- 2. Enlace de contraparte (payee_id) en service_providers y recurring_contracts.
ALTER TABLE "service_providers" ADD COLUMN IF NOT EXISTS "payee_id" uuid;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "service_providers"
    ADD CONSTRAINT "service_providers_payee_id_payees_id_fk"
    FOREIGN KEY ("payee_id") REFERENCES "public"."payees"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_providers_company_payee_idx"
  ON "service_providers" USING btree ("company_id", "payee_id");--> statement-breakpoint

ALTER TABLE "recurring_contracts" ADD COLUMN IF NOT EXISTS "payee_id" uuid;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "recurring_contracts"
    ADD CONSTRAINT "recurring_contracts_payee_id_payees_id_fk"
    FOREIGN KEY ("payee_id") REFERENCES "public"."payees"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "recurring_contracts_company_payee_idx"
  ON "recurring_contracts" USING btree ("company_id", "payee_id");--> statement-breakpoint

-- 3. Backfill seguro de payee_id cuando existe coincidencia exacta en la misma empresa.
UPDATE "service_providers" sp
SET "payee_id" = p."id"
FROM "payees" p
WHERE sp."payee_id" IS NULL
  AND p."company_id" = sp."company_id"
  AND (
    (sp."tax_id" IS NOT NULL AND nullif(btrim(sp."tax_id"), '') IS NOT NULL
      AND p."tax_id" IS NOT NULL AND upper(regexp_replace(p."tax_id", '\s', '', 'g')) = upper(regexp_replace(sp."tax_id", '\s', '', 'g')))
    OR lower(btrim(p."name")) = lower(btrim(sp."name"))
  );--> statement-breakpoint

UPDATE "recurring_contracts" rc
SET "payee_id" = s."payee_id"
FROM "suppliers" s
WHERE rc."payee_id" IS NULL
  AND s."id" = rc."supplier_id"
  AND s."company_id" = rc."company_id"
  AND s."payee_id" IS NOT NULL;--> statement-breakpoint

-- 4. Actualizar primero el validador diferido para cubrir SERVICE_ORDER.
CREATE OR REPLACE FUNCTION "public"."validate_invoice_destination"(target_invoice_id uuid) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  doc public.invoices%ROWTYPE;
  supplier_company uuid;
  supplier_payee uuid;
  so_company uuid;
  so_branch uuid;
  linked_count integer;
BEGIN
  SELECT * INTO doc FROM public.invoices WHERE id = target_invoice_id FOR NO KEY UPDATE;
  IF NOT FOUND OR doc.destination = 'UNCLASSIFIED' THEN RETURN; END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Valida documentos clasificados en una transacción READ COMMITTED' USING ERRCODE = '0A000';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = doc.classified_by AND company_id = doc.company_id) THEN
    RAISE EXCEPTION 'El actor de clasificación no pertenece a la empresa' USING ERRCODE = '23514';
  END IF;
  IF doc.branch_id IS NOT NULL THEN
    PERFORM 1 FROM public.branches WHERE id = doc.branch_id AND company_id = doc.company_id FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'La sucursal de la factura no pertenece a la empresa' USING ERRCODE = '23514'; END IF;
  END IF;
  IF doc.supplier_id IS NOT NULL THEN
    SELECT company_id, payee_id INTO supplier_company, supplier_payee FROM public.suppliers WHERE id = doc.supplier_id FOR SHARE;
    IF NOT FOUND OR supplier_company IS DISTINCT FROM doc.company_id
      OR (doc.payee_id IS NOT NULL AND supplier_payee IS DISTINCT FROM doc.payee_id) THEN
      RAISE EXCEPTION 'El proveedor y la contraparte de la factura son incompatibles' USING ERRCODE = '23514';
    END IF;
  END IF;

  SELECT count(*) INTO linked_count FROM public.operating_expenses WHERE invoice_id = doc.id;
  IF doc.destination = 'INVENTORY_PURCHASE' AND linked_count > 0 THEN
    RAISE EXCEPTION 'Una compra de inventario no puede respaldar un gasto operativo' USING ERRCODE = '23514';
  END IF;
  IF doc.destination = 'SERVICE_ORDER' THEN
    IF linked_count > 0 THEN
      RAISE EXCEPTION 'Una factura de orden de servicio no puede respaldar un gasto operativo' USING ERRCODE = '23514';
    END IF;
    SELECT company_id, branch_id INTO so_company, so_branch FROM public.service_orders WHERE id = doc.service_order_id FOR SHARE;
    IF NOT FOUND OR so_company IS DISTINCT FROM doc.company_id OR so_branch IS DISTINCT FROM doc.branch_id THEN
      RAISE EXCEPTION 'La orden de servicio de la factura no coincide en empresa y sucursal' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF doc.destination = 'OPERATING_EXPENSE' THEN
    IF linked_count > 1 OR EXISTS (SELECT 1 FROM public.operating_expenses e WHERE e.invoice_id = doc.id
      AND (e.company_id IS DISTINCT FROM doc.company_id OR e.branch_id IS DISTINCT FROM doc.branch_id
        OR e.payee_id IS DISTINCT FROM doc.payee_id OR e.amount IS DISTINCT FROM doc.total)) THEN
      RAISE EXCEPTION 'La factura operativa requiere una sola relación coherente con su gasto' USING ERRCODE = '23514';
    END IF;
  END IF;
END;
$$;--> statement-breakpoint

-- 5. Ampliar invoices_destination_check para incluir SERVICE_ORDER.
ALTER TABLE "invoices" DROP CONSTRAINT IF EXISTS "invoices_destination_check";--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_destination_check"
  CHECK ("invoices"."destination" IN ('UNCLASSIFIED','INVENTORY_PURCHASE','OPERATING_EXPENSE','SERVICE_ORDER'));--> statement-breakpoint

-- 6. Reclasificar facturas históricas de Órdenes de Servicio que quedaron etiquetadas
--    como OPERATING_EXPENSE sin gasto operativo vinculado antes de endurecer el CHECK.
UPDATE "invoices" i
SET
  "destination" = 'SERVICE_ORDER',
  "classified_at" = COALESCE(i."classified_at", now()),
  "classified_by" = COALESCE(i."classified_by", (SELECT u."id" FROM "users" u WHERE u."company_id" = i."company_id" ORDER BY u."created_at" ASC LIMIT 1)),
  "classification_reason" = COALESCE(i."classification_reason", 'Migración 0184: CFDI vinculado a orden de servicio separado de gastos operativos'),
  "classification_source" = COALESCE(i."classification_source", 'BACKFILL'),
  "updated_at" = now()
WHERE i."service_order_id" IS NOT NULL
  AND i."destination" = 'OPERATING_EXPENSE'
  AND i."payee_id" IS NOT NULL
  AND i."branch_id" IS NOT NULL
  AND i."currency" = 'MXN'
  AND i."purchase_order_id" IS NULL
  AND i."receiving_report_id" IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM "operating_expenses" e
    WHERE e."company_id" = i."company_id" AND e."invoice_id" = i."id"
  );--> statement-breakpoint

-- Vaciar triggers diferidos sobre invoices antes de volver a alterar sus constraints.
SET CONSTRAINTS ALL IMMEDIATE;--> statement-breakpoint

-- 7. Endurecer los CHECK por destino para impedir cruces entre OC, GO y OS.
ALTER TABLE "invoices" DROP CONSTRAINT IF EXISTS "invoices_operating_destination_check";--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_operating_destination_check"
  CHECK ("invoices"."destination" <> 'OPERATING_EXPENSE'
    OR ("invoices"."payee_id" IS NOT NULL AND "invoices"."branch_id" IS NOT NULL AND "invoices"."currency" = 'MXN'
      AND "invoices"."purchase_order_id" IS NULL AND "invoices"."receiving_report_id" IS NULL
      AND "invoices"."service_order_id" IS NULL));--> statement-breakpoint

ALTER TABLE "invoices" DROP CONSTRAINT IF EXISTS "invoices_service_order_destination_check";--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_service_order_destination_check"
  CHECK ("invoices"."destination" <> 'SERVICE_ORDER'
    OR ("invoices"."service_order_id" IS NOT NULL AND "invoices"."payee_id" IS NOT NULL
      AND "invoices"."branch_id" IS NOT NULL AND "invoices"."currency" = 'MXN'
      AND "invoices"."purchase_order_id" IS NULL AND "invoices"."receiving_report_id" IS NULL));
