# Checklist: Unificación del Circuito Financiero y Contable

Plan de referencia: `tasks/plan-unificacion-circuito-financiero.md`

## Fase 1: Órdenes de Servicio en Flujo de Efectivo y P&L
- [x] **Task 1:** Incluir Órdenes de Servicio (comprometidas y facturadas) en `lib/services/cash-flow-service.ts` y `components/finance/cash-flow-calendar.tsx` + tests
- [x] **Task 2:** Incluir Órdenes de Servicio en `lib/services/pnl-service.ts`, `lib/services/pnl-cost-center-service.ts`, `lib/services/pnl-detail-service.ts`, `lib/services/pnl-derived-detail-service.ts`, `components/finance/pnl-branch-table.tsx` y `components/finance/pnl-cost-center-panel.tsx` + tests
- [x] **Task 3:** Respetar días de crédito / `dueDate` explícito en `lib/services/service-order-cfdi-service.ts` y `app/api/service-orders/[id]/invoice/route.ts` + tests
- [x] **Checkpoint 1:** Tests de Flujo y P&L en verde

## Fase 2: Coherencia CxP ↔ Solicitudes ↔ Corridas ↔ Flujo
- [x] **Task 4:** Incluir facturas de compra y OS vencidas en `overdueItems` de `lib/services/cash-flow-service.ts` (paridad con CxP) + UI
- [x] **Task 5:** Sincronizar `payment_requests` (`SP-*`) al agendar y liquidar (`CONFIRMED`/`FAILED`) en `lib/services/treasury-service.ts` y `lib/services/payment-request-service.ts` + acción `"Programar en corrida"` en `PaymentRequestsPanel` + tests
- [x] **Task 6:** Usar `payroll_treasury_obligations` reales en Flujo de Efectivo (sin duplicar contratos) y mostrar bloque informativo de nómina pendiente en `/dashboard/finance/payables` + tests
- [x] **Checkpoint 2:** Paridad verificada entre CxP, Solicitudes, Corridas y Flujo

## Fase 3: Transparencia de Saldo Bancario y Conciliación
- [x] **Task 7:** Agregar `inTransitOutflowsCents` / `inTransitCount` en `lib/services/company-bank-account-service.ts` y mostrar ecuación completa de 3 saldos en `OpeningBalanceCard` y `/dashboard/finance/bank-reconciliation` + tests
- [x] **Checkpoint 3:** Tests FIN-01 y saldos en verde

## Fase 4: Contabilidad Integrada Completa y Seed Demo Reconciliado
- [x] **Task 8:** Migración aditiva `drizzle/0201_service_order_accounting_events.sql` + `lib/services/accounting/service-order-adapter.ts` + registro en `event-service.ts` y `treasury-service.ts` + tests
- [x] **Task 9:** Corregir `eventType` y roles de `DEMO_RULES`, activar `accounting_company_settings` en modo `COMPARISON` y completar pólizas/conciliación demo en `scripts/seed-18-finance.ts`
- [x] **Task 10:** Suite de verificación E2E del circuito financiero completo (`lib/services/__tests__/finance-circuit-e2e.test.ts`)
- [x] **Checkpoint 4:** Suite completa en verde (13 archivos / 109 tests), `tsc --noEmit` con 0 errores y build de producción limpio (`next build` 488/488 rutas)
