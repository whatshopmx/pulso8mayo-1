-- SEC-05.nomina + SEC-05.inventario: lote aditivo de RLS y privilegios mínimos.
--
-- 1) Nómina complementaria (complementa 0123, 0163, 0164, 0165, 0168):
--    - `propinas`, `imss_files`, `imss_movements`, `vacation_accruals` (`company_id` directo)
--    - `propina_asignaciones` (hija sin `company_id`: acotada vía `propinas`)
--
-- 2) Inventario completo (complementa 0105, 0106, 0138, 0139, 0158, 0171, 0172):
--    - Completa DML en `inventory_items` (`0138` solo habilitaba SELECT)
--    - Habilita RLS + políticas fail-closed en `inventory_alerts`, `inventory_periods`,
--      `storage_locations`, `inventory_audit_log`, `forecast_results`
--    - Otorga DML completo a `pulso_app` en tablas de inventario cuando el rol existe.
--
-- Límites declarados:
-- - Fail-closed: `NULLIF(current_setting('app.current_company_id', true), '')::uuid`.
-- - Alcance de sucursal opcional en tablas con `branch_id`: si `app.current_branch_id`
--   está definido, exige `branch_id = app.current_branch_id`.
-- - Sin `FORCE ROW LEVEL SECURITY` (el rol dueño/migración conserva bypass).
-- - No crea roles ni se aplica al entorno operativo en este ticket (OPS-03).

ALTER TABLE "propinas" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "propina_asignaciones" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "imss_files" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "imss_movements" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "vacation_accruals" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "inventory_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "inventory_alerts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "inventory_periods" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "storage_locations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "inventory_audit_log" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "forecast_results" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
DECLARE
  tbl text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_app') THEN
    GRANT USAGE ON SCHEMA "public" TO "pulso_app";
    FOREACH tbl IN ARRAY ARRAY[
      'propinas',
      'propina_asignaciones',
      'imss_files',
      'imss_movements',
      'vacation_accruals',
      'inventory_items',
      'inventory_batches',
      'inventory_movements',
      'inventory_waste',
      'inventory_alerts',
      'inventory_periods',
      'storage_locations',
      'inventory_audit_log',
      'forecast_results'
    ] LOOP
      IF to_regclass(format('%I', tbl)) IS NOT NULL THEN
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO pulso_app', tbl);
      END IF;
    END LOOP;
  END IF;
END $$;
--> statement-breakpoint
DROP POLICY IF EXISTS "sec05_propinas_tenant_isolation" ON "propinas";
CREATE POLICY "sec05_propinas_tenant_isolation" ON "propinas"
  USING (
    company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
    AND (
      NULLIF(current_setting('app.current_branch_id', true), '') IS NULL
      OR branch_id = NULLIF(current_setting('app.current_branch_id', true), '')::uuid
    )
  )
  WITH CHECK (
    company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
    AND (
      NULLIF(current_setting('app.current_branch_id', true), '') IS NULL
      OR branch_id = NULLIF(current_setting('app.current_branch_id', true), '')::uuid
    )
  );
--> statement-breakpoint
DROP POLICY IF EXISTS "sec05_propina_asignaciones_tenant_isolation" ON "propina_asignaciones";
CREATE POLICY "sec05_propina_asignaciones_tenant_isolation" ON "propina_asignaciones"
  USING (EXISTS (
    SELECT 1 FROM "propinas" p
    WHERE p.id = "propina_asignaciones"."propina_id"
      AND p.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "propinas" p
    WHERE p.id = "propina_asignaciones"."propina_id"
      AND p.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  ));
--> statement-breakpoint
DROP POLICY IF EXISTS "sec05_imss_files_tenant_isolation" ON "imss_files";
CREATE POLICY "sec05_imss_files_tenant_isolation" ON "imss_files"
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
--> statement-breakpoint
DROP POLICY IF EXISTS "sec05_imss_movements_tenant_isolation" ON "imss_movements";
CREATE POLICY "sec05_imss_movements_tenant_isolation" ON "imss_movements"
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
--> statement-breakpoint
DROP POLICY IF EXISTS "sec05_vacation_accruals_tenant_isolation" ON "vacation_accruals";
CREATE POLICY "sec05_vacation_accruals_tenant_isolation" ON "vacation_accruals"
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
--> statement-breakpoint
DROP POLICY IF EXISTS "sec05_inventory_items_tenant_isolation" ON "inventory_items";
CREATE POLICY "sec05_inventory_items_tenant_isolation" ON "inventory_items"
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
--> statement-breakpoint
DROP POLICY IF EXISTS "sec05_inventory_alerts_tenant_isolation" ON "inventory_alerts";
CREATE POLICY "sec05_inventory_alerts_tenant_isolation" ON "inventory_alerts"
  USING (
    company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
    AND (
      NULLIF(current_setting('app.current_branch_id', true), '') IS NULL
      OR branch_id IS NULL
      OR branch_id = NULLIF(current_setting('app.current_branch_id', true), '')::uuid
    )
  )
  WITH CHECK (
    company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
    AND (
      NULLIF(current_setting('app.current_branch_id', true), '') IS NULL
      OR branch_id IS NULL
      OR branch_id = NULLIF(current_setting('app.current_branch_id', true), '')::uuid
    )
  );
--> statement-breakpoint
DROP POLICY IF EXISTS "sec05_inventory_periods_tenant_isolation" ON "inventory_periods";
CREATE POLICY "sec05_inventory_periods_tenant_isolation" ON "inventory_periods"
  USING (
    company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
    AND (
      NULLIF(current_setting('app.current_branch_id', true), '') IS NULL
      OR branch_id = NULLIF(current_setting('app.current_branch_id', true), '')::uuid
    )
  )
  WITH CHECK (
    company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
    AND (
      NULLIF(current_setting('app.current_branch_id', true), '') IS NULL
      OR branch_id = NULLIF(current_setting('app.current_branch_id', true), '')::uuid
    )
  );
--> statement-breakpoint
DROP POLICY IF EXISTS "sec05_storage_locations_tenant_isolation" ON "storage_locations";
CREATE POLICY "sec05_storage_locations_tenant_isolation" ON "storage_locations"
  USING (
    company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
    AND (
      NULLIF(current_setting('app.current_branch_id', true), '') IS NULL
      OR branch_id = NULLIF(current_setting('app.current_branch_id', true), '')::uuid
    )
  )
  WITH CHECK (
    company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
    AND (
      NULLIF(current_setting('app.current_branch_id', true), '') IS NULL
      OR branch_id = NULLIF(current_setting('app.current_branch_id', true), '')::uuid
    )
  );
--> statement-breakpoint
DROP POLICY IF EXISTS "sec05_inventory_audit_log_tenant_isolation" ON "inventory_audit_log";
CREATE POLICY "sec05_inventory_audit_log_tenant_isolation" ON "inventory_audit_log"
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
--> statement-breakpoint
DROP POLICY IF EXISTS "sec05_forecast_results_tenant_isolation" ON "forecast_results";
CREATE POLICY "sec05_forecast_results_tenant_isolation" ON "forecast_results"
  USING (
    company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
    AND (
      NULLIF(current_setting('app.current_branch_id', true), '') IS NULL
      OR branch_id = NULLIF(current_setting('app.current_branch_id', true), '')::uuid
    )
  )
  WITH CHECK (
    company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
    AND (
      NULLIF(current_setting('app.current_branch_id', true), '') IS NULL
      OR branch_id = NULLIF(current_setting('app.current_branch_id', true), '')::uuid
    )
  );
