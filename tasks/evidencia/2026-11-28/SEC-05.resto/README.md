# SEC-05.resto — Completar aislamiento por dominio (14 dominios)

Fecha: 2026-11-28. Base: `abfa78e` + árbol local.

## Alcance y migración candidata

La migración candidata `drizzle/0182_sec05_resto_dominios_rls.sql` habilita RLS fail-closed (`NULLIF(current_setting('app.current_company_id', true), '')::uuid`) y `GRANT SELECT, INSERT, UPDATE, DELETE` condicional a `pulso_app` (sin `FORCE ROW LEVEL SECURITY`) en las tablas pendientes de los **14 dominios**:

1. `SEC-05.resto.recetas`: `recipes`, `recipe_items`, `unit_conversions` (DML completo junto a `0138`, `0159`, `0160`)
2. `SEC-05.resto.produccion`: `production_plans`, `production_plan_items`, `production_batches`, `production_orders`, `production_results`
3. `SEC-05.resto.compras`: `suppliers`, `supplier_items`, `requisitions`, `requisition_items`, `purchase_orders`, `purchase_order_items`, `service_orders`, `service_order_quotes`, `purchase_delegation_rules`
4. `SEC-05.resto.recepcion`: `supplier_claims` (junto a `0104` `receiving_reports`/`receiving_report_items`)
5. `SEC-05.resto.facturas-gastos`: `invoices`, `invoice_lines`, `credit_notes`, `cfdi_recibidos`, `operating_expenses`, `expense_payments`, `expense_authorization_rules`, `petty_cash_funds`, `petty_cash_transactions`, `cost_centers`, `branch_budgets`, `payees`, `financial_periods`, `pnl_snapshots`
6. `SEC-05.resto.canales`: `channel_commission_rates`, `pos_mapping_templates`, `tpv_shift_batches`, `sales_cut_cashiers` (junto a `0155`, `0169`, `0180`)
7. `SEC-05.resto.configuracion`: `tenant_operating_config`, `holidays`, `approval_matrix_rules`, `approval_requests`, `folio_counters`, `policy_overrides`, `company_subscriptions` (junto a `0160`)
8. `SEC-05.resto.grupo`: `branches`, `executive_decisions`, `morning_briefs`, `corporate_twins`, `kpi_snapshot_logs`, `report_templates`, `report_execution_history`
9. `SEC-05.resto.workflows`: `workflow_instance_steps`, `workflow_schedules`, `playbook_publications`, `playbook_versions` (junto a `0158`)
10. `SEC-05.resto.evidencia`: `data_access_logs`, `data_consents`, `privacy_notices`, `arco_requests` (junto a `0103`)
11. `SEC-05.resto.excepciones`: `payment_approvals` (junto a `0152`, `0170`)
12. `SEC-05.resto.operacion`: `equipment_catalog`, `branch_equipments`, `equipment_warranties`, `equipment_maintenance_history`, `equipment_alerts`, `service_providers`, `temperature_logs` (junto a `0173`–`0176`)
13. `SEC-05.resto.cumplimiento`: `psychosocial_surveys`, `compliance_alerts`, `nom035_action_plans`, `civil_protection_drills`, `extinguisher_inspections`, `exit_checklist_items`, `branch_compliance_services`, `compliance_service_history`, `remediation_actions` (junto a `0177`)
14. `SEC-05.resto.equipo`: `employee_contracts`, `employee_documents`, `employee_onboarding`, `employee_offboarding`, `employee_benefits`, `employee_training_records`, `electronic_registry_readiness`, `leave_types`, `leave_requests`, `shift_templates`, `planned_shifts`, `shift_change_requests`, `shift_approvals`, `performance_reviews`, `performance_goals`, `employee_communications`

## Verificación V2 y V3

- **V2 (Neon aislado `pulso_app` NOBYPASSRLS):** `tests/integration/sec05-rls-runtime-db.test.ts` — **3/3**, exit 0 (verificación en `pg_class` de `relrowsecurity = true` en los 14 dominios, fail-closed sin contexto, aislamiento de 2 empresas en tablas directas e hijas como `branch_budgets`, rechazo `42501` en escrituras cruzadas).
- **V3 (HTTP y alcance de sesión):** `tests/unit/security/sec05-http-scope-v3.test.ts` — **2/2**, exit 0 (rutas HTTP de inventario, P&L por centro de costo, solicitudes de pago, importaciones de canales, mantenimiento y operación rechazan sin sesión e ignoran `companyId` ajeno).
- **ESLint:** exit 0, 0 errores.

## Límites

- Migración candidata `0182_sec05_resto_dominios_rls.sql` verificada en entorno aislado; sin aplicación al entorno operativo (`OPS-03`).
