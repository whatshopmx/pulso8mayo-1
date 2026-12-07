# Checklist: Remediación Pantallas Contables (`/polizas`, `/settings/accounting`, `/results/accounting`)

Plan de referencia: `tasks/plan-auditoria-contabilidad-ui-api.md`

## Fase 1: Correcciones Críticas de Producción
- [x] **Task 1:** Reparar exportación CSV/PDF (`app/api/finance/accounting/export/route.ts` — quitar `format` antes de `buildCloseDossier`) + tests HTTP
- [x] **Task 2:** Desempate determinista en `resolveRuleIn` (`lib/services/accounting/mapping-service.ts`) + desactivar 6 reglas legadas/duplicadas en `scripts/seed-18-finance.ts` + tests
- [x] **Task 3:** Unificar gate `accounting_company_settings.mode` ↔ `ACCOUNTING_REVIEW_ENABLED` en `mode/route.ts`, `finance-subnav.tsx` y `journal-http.ts` + tests
- [x] **Task 4:** Bloquear reversa manual para `SERVICE_ORDER` / `SERVICE_ORDER_PAYMENT` en `journal-service.ts` y ocultar/explicar botones bloqueados en `accounting-journals.tsx` + tests

## Fase 2: `/dashboard/finance/results/accounting`
- [x] **Task 5:** Montar `AccountingCashFlow` (4ta pestaña), sincronizar `useBranch()` con `AccountingStatements` + `AccountingExport`, corregir TZ a `America/Mexico_City`, enlazar folios `#N` a `/polizas`, manejar errores en `openLedger()` y agregar `serviceOrders`/`pettyCash` a `pnl-bridge-service.ts`

## Fase 3: `/dashboard/finance/control-interno/polizas`
- [x] **Task 6:** Panel de Hechos Contables Pendientes (`/api/finance/accounting/pending`) con contador y botón Reintentar
- [x] **Task 7:** Filtros (`fromDate`, `toDate`, `sourceType`, `search`), `DELETE` de borradores manuales, nombres de actor legibles + enlace a documento origen, aviso de permisos para `ADMIN`, selector de centro de costo en editor y deep-link `?journalId=`

## Fase 4: `/dashboard/finance/settings/accounting`
- [x] **Task 8:** Exponer las 15 operaciones contables en `accounting-guided-rules.tsx`, sección de `gateway-links`, edición/desactivación de cuentas, sync de `SourceMapping` y actualización de copy obsoleto
- [x] **Task 9:** `POST /api/finance/accounting/mode` + tarjeta de control de modo (`DISABLED | COMPARISON | ACTIVE`) y tabla de renglones + link a póliza `#N` en `OpeningSummary`

## Fase 5: Verificación Integral
- [x] **Task 10:** Suite unitaria contable en verde (18/18 archivos, 103/103 tests), `tsc --noEmit` 0 errores, `next build` limpio (488/488 rutas) y `pnpm seed:18 -- --reset` en Neon (15 reglas activas, 0 duplicados, 6 legadas retiradas)
