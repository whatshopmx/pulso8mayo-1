-- SEC-05.resto: lote aditivo de RLS y privilegios mínimos para los 14 dominios restantes.
--
-- Dominios cubiertos (complementando 0103, 0104, 0138, 0152, 0155, 0158-0160, 0169, 0170, 0173-0180):
--  1. recetas: recipes, recipe_items, unit_conversions (DML completo)
--  2. produccion: production_plans, production_plan_items, production_batches, production_orders, production_results
--  3. compras: suppliers, supplier_items, requisitions, requisition_items, purchase_orders, purchase_order_items, service_orders, service_order_quotes, purchase_delegation_rules
--  4. recepcion: supplier_claims (junto a 0104 receiving_reports/receiving_report_items)
--  5. facturas-gastos: invoices, invoice_lines, credit_notes, cfdi_recibidos, operating_expenses, expense_payments, expense_authorization_rules, petty_cash_funds, petty_cash_transactions, cost_centers, branch_budgets, payees, financial_periods, pnl_snapshots
--  6. canales: channel_commission_rates, pos_mapping_templates, tpv_shift_batches, sales_cut_cashiers (junto a 0155, 0169, 0180)
--  7. configuracion: tenant_operating_config, holidays, approval_matrix_rules, approval_requests, folio_counters, policy_overrides, company_subscriptions (junto a 0160)
--  8. grupo: branches, executive_decisions, morning_briefs, corporate_twins, kpi_snapshot_logs, report_templates, report_execution_history
--  9. workflows: workflow_instance_steps, workflow_schedules, playbook_publications, playbook_versions (junto a 0158)
-- 10. evidencia: data_access_logs, data_consents, privacy_notices, arco_requests (junto a 0103)
-- 11. excepciones: payment_approvals (junto a 0152, 0170)
-- 12. operacion: equipment_catalog, branch_equipments, equipment_warranties, equipment_maintenance_history, equipment_alerts, service_providers, temperature_logs (junto a 0173-0176)
-- 13. cumplimiento: psychosocial_surveys, compliance_alerts, nom035_action_plans, civil_protection_drills, extinguisher_inspections, exit_checklist_items, branch_compliance_services, compliance_service_history, remediation_actions (junto a 0177)
-- 14. equipo: employee_contracts, employee_documents, employee_onboarding, employee_offboarding, employee_benefits, employee_training_records, electronic_registry_readiness, leave_types, leave_requests, shift_templates, planned_shifts, shift_change_requests, shift_approvals, performance_reviews, performance_goals, employee_communications
--
-- Límites declarados:
-- - Fail-closed: `NULLIF(current_setting('app.current_company_id', true), '')::uuid`.
-- - Sin `FORCE ROW LEVEL SECURITY` (el dueño/migración conserva bypass).
-- - No crea roles ni se aplica al entorno operativo (OPS-03).

DO $$
DECLARE
  tbl text;
  direct_company_tables text[] := ARRAY[
    -- recetas
    'recipes',
    'unit_conversions',
    -- produccion
    'production_plans',
    'production_batches',
    'production_orders',
    'production_results',
    -- compras
    'suppliers',
    'supplier_items',
    'requisitions',
    'purchase_orders',
    'service_orders',
    'purchase_delegation_rules',
    -- recepcion
    'supplier_claims',
    -- facturas-gastos
    'invoices',
    'credit_notes',
    'cfdi_recibidos',
    'operating_expenses',
    'expense_payments',
    'expense_authorization_rules',
    'petty_cash_funds',
    'cost_centers',
    'payees',
    'financial_periods',
    'pnl_snapshots',
    -- canales
    'channel_commission_rates',
    'pos_mapping_templates',
    'tpv_shift_batches',
    -- configuracion
    'tenant_operating_config',
    'holidays',
    'approval_matrix_rules',
    'approval_requests',
    'folio_counters',
    'policy_overrides',
    'company_subscriptions',
    -- grupo
    'branches',
    'executive_decisions',
    'morning_briefs',
    'corporate_twins',
    'kpi_snapshot_logs',
    'report_templates',
    'report_execution_history',
    -- workflows
    'playbook_publications',
    'playbook_versions',
    -- evidencia
    'data_access_logs',
    'data_consents',
    'privacy_notices',
    'arco_requests',
    -- excepciones
    'payment_approvals',
    -- operacion
    'equipment_catalog',
    'branch_equipments',
    'equipment_warranties',
    'equipment_maintenance_history',
    'equipment_alerts',
    'service_providers',
    -- cumplimiento
    'psychosocial_surveys',
    'compliance_alerts',
    'nom035_action_plans',
    'civil_protection_drills',
    'extinguisher_inspections',
    'exit_checklist_items',
    'branch_compliance_services',
    'compliance_service_history',
    'remediation_actions',
    -- equipo
    'employee_contracts',
    'employee_documents',
    'employee_onboarding',
    'employee_offboarding',
    'employee_benefits',
    'employee_training_records',
    'electronic_registry_readiness',
    'leave_types',
    'leave_requests',
    'shift_templates',
    'planned_shifts',
    'shift_change_requests',
    'shift_approvals',
    'performance_reviews',
    'performance_goals',
    'employee_communications'
  ];
BEGIN
  FOREACH tbl IN ARRAY direct_company_tables LOOP
    IF to_regclass(format('%I', tbl)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
      EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'sec05_' || tbl || '_tenant_isolation', tbl);
      EXECUTE format(
        'CREATE POLICY %I ON %I USING (company_id = NULLIF(current_setting(''app.current_company_id'', true), '''')::uuid) WITH CHECK (company_id = NULLIF(current_setting(''app.current_company_id'', true), '''')::uuid)',
        'sec05_' || tbl || '_tenant_isolation',
        tbl
      );
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_app') THEN
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO pulso_app', tbl);
      END IF;
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint
-- Tablas hijas o acotadas por sucursal (sin company_id directo)
DO $$
DECLARE
  tbl text;
  child_tables text[] := ARRAY[
    'recipe_items',
    'production_plan_items',
    'requisition_items',
    'purchase_order_items',
    'service_order_quotes',
    'invoice_lines',
    'petty_cash_transactions',
    'branch_budgets',
    'sales_cut_cashiers',
    'workflow_instance_steps',
    'workflow_schedules',
    'temperature_logs'
  ];
BEGIN
  FOREACH tbl IN ARRAY child_tables LOOP
    IF to_regclass(format('%I', tbl)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_app') THEN
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO pulso_app', tbl);
      END IF;
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint
DROP POLICY IF EXISTS "sec05_recipe_items_tenant_isolation" ON "recipe_items";
CREATE POLICY "sec05_recipe_items_tenant_isolation" ON "recipe_items"
  USING (EXISTS (
    SELECT 1 FROM "recipes" r
    WHERE r.id = "recipe_items"."recipe_id"
      AND r.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "recipes" r
    WHERE r.id = "recipe_items"."recipe_id"
      AND r.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  ));
--> statement-breakpoint
DROP POLICY IF EXISTS "sec05_production_plan_items_tenant_isolation" ON "production_plan_items";
CREATE POLICY "sec05_production_plan_items_tenant_isolation" ON "production_plan_items"
  USING (EXISTS (
    SELECT 1 FROM "production_plans" p
    WHERE p.id = "production_plan_items"."plan_id"
      AND p.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "production_plans" p
    WHERE p.id = "production_plan_items"."plan_id"
      AND p.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  ));
--> statement-breakpoint
DROP POLICY IF EXISTS "sec05_requisition_items_tenant_isolation" ON "requisition_items";
CREATE POLICY "sec05_requisition_items_tenant_isolation" ON "requisition_items"
  USING (EXISTS (
    SELECT 1 FROM "requisitions" r
    WHERE r.id = "requisition_items"."requisition_id"
      AND r.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "requisitions" r
    WHERE r.id = "requisition_items"."requisition_id"
      AND r.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  ));
--> statement-breakpoint
DROP POLICY IF EXISTS "sec05_purchase_order_items_tenant_isolation" ON "purchase_order_items";
CREATE POLICY "sec05_purchase_order_items_tenant_isolation" ON "purchase_order_items"
  USING (EXISTS (
    SELECT 1 FROM "purchase_orders" po
    WHERE po.id = "purchase_order_items"."po_id"
      AND po.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "purchase_orders" po
    WHERE po.id = "purchase_order_items"."po_id"
      AND po.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  ));
--> statement-breakpoint
DROP POLICY IF EXISTS "sec05_service_order_quotes_tenant_isolation" ON "service_order_quotes";
CREATE POLICY "sec05_service_order_quotes_tenant_isolation" ON "service_order_quotes"
  USING (EXISTS (
    SELECT 1 FROM "service_orders" so
    WHERE so.id = "service_order_quotes"."service_order_id"
      AND so.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "service_orders" so
    WHERE so.id = "service_order_quotes"."service_order_id"
      AND so.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  ));
--> statement-breakpoint
DROP POLICY IF EXISTS "sec05_invoice_lines_tenant_isolation" ON "invoice_lines";
CREATE POLICY "sec05_invoice_lines_tenant_isolation" ON "invoice_lines"
  USING (EXISTS (
    SELECT 1 FROM "invoices" inv
    WHERE inv.id = "invoice_lines"."invoice_id"
      AND inv.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "invoices" inv
    WHERE inv.id = "invoice_lines"."invoice_id"
      AND inv.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  ));
--> statement-breakpoint
DROP POLICY IF EXISTS "sec05_petty_cash_transactions_tenant_isolation" ON "petty_cash_transactions";
CREATE POLICY "sec05_petty_cash_transactions_tenant_isolation" ON "petty_cash_transactions"
  USING (EXISTS (
    SELECT 1 FROM "petty_cash_funds" f
    WHERE f.id = "petty_cash_transactions"."fund_id"
      AND f.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "petty_cash_funds" f
    WHERE f.id = "petty_cash_transactions"."fund_id"
      AND f.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  ));
--> statement-breakpoint
DROP POLICY IF EXISTS "sec05_branch_budgets_tenant_isolation" ON "branch_budgets";
CREATE POLICY "sec05_branch_budgets_tenant_isolation" ON "branch_budgets"
  USING (EXISTS (
    SELECT 1 FROM "branches" b
    WHERE b.id = "branch_budgets"."branch_id"
      AND b.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "branches" b
    WHERE b.id = "branch_budgets"."branch_id"
      AND b.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  ));
--> statement-breakpoint
DROP POLICY IF EXISTS "sec05_sales_cut_cashiers_tenant_isolation" ON "sales_cut_cashiers";
CREATE POLICY "sec05_sales_cut_cashiers_tenant_isolation" ON "sales_cut_cashiers"
  USING (EXISTS (
    SELECT 1 FROM "daily_sales_cuts" c
    WHERE c.id = "sales_cut_cashiers"."sales_cut_id"
      AND c.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "daily_sales_cuts" c
    WHERE c.id = "sales_cut_cashiers"."sales_cut_id"
      AND c.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  ));
--> statement-breakpoint
DROP POLICY IF EXISTS "sec05_workflow_instance_steps_tenant_isolation" ON "workflow_instance_steps";
CREATE POLICY "sec05_workflow_instance_steps_tenant_isolation" ON "workflow_instance_steps"
  USING (EXISTS (
    SELECT 1 FROM "workflow_instances" wi
    JOIN "branches" b ON b.id = wi.branch_id
    WHERE wi.id = "workflow_instance_steps"."instance_id"
      AND b.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "workflow_instances" wi
    JOIN "branches" b ON b.id = wi.branch_id
    WHERE wi.id = "workflow_instance_steps"."instance_id"
      AND b.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  ));
--> statement-breakpoint
DROP POLICY IF EXISTS "sec05_workflow_schedules_tenant_isolation" ON "workflow_schedules";
CREATE POLICY "sec05_workflow_schedules_tenant_isolation" ON "workflow_schedules"
  USING (EXISTS (
    SELECT 1 FROM "branches" b
    WHERE b.id = "workflow_schedules"."branch_id"
      AND b.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "branches" b
    WHERE b.id = "workflow_schedules"."branch_id"
      AND b.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  ));
--> statement-breakpoint
DROP POLICY IF EXISTS "sec05_temperature_logs_tenant_isolation" ON "temperature_logs";
CREATE POLICY "sec05_temperature_logs_tenant_isolation" ON "temperature_logs"
  USING (EXISTS (
    SELECT 1 FROM "branches" b
    WHERE b.id = "temperature_logs"."branch_id"
      AND b.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "branches" b
    WHERE b.id = "temperature_logs"."branch_id"
      AND b.company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  ));
