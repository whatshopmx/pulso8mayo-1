# TODO: Remediación Inventario — Grupo QSR (1 Marca · 3–15 Sucursales)

Plan completo: [tasks/plan.md](./plan.md)

## Phase 1: Confiabilidad, RBAC y Desbloqueo POS (P0)
- [x] **Task 1 (S):** Remove double subtraction of outgoing transfers in variance report (`lib/services/reports-service.ts`)
- [x] **Task 2 (M):** Align variance theoretical demand with unit conversions, yield, and historical snapshots (`lib/services/reports-service.ts`, `lib/services/recipe-cost-engine.ts`)
- [x] **Task 3 (XS):** Enforce corporate RBAC and audit log on blind stock count toggle (`app/dashboard/inventory/stock-count/page.tsx`)
- [x] **Checkpoint 1:** `pnpm run test:unit tests/unit/inventory/` (48/49 passed; 1 preexistente en `production-finished-batch-db.test.ts`) + Next compile + `tsc --noEmit` (0 errores)
- [x] **Task 4 (M):** Add configurable deferred shortfall policy (`BLOCK` | `DEFER_RECONCILE`) for POS sales consumption
- [x] **Task 5 (M):** Reconcile open sale shortfalls on receiving and surface dashboard indicator
- [x] **Task 6 (M):** Persist POS mapping templates per company in DB and support native Excel (`.xlsx`/`.xls`) parsing
- [x] **Checkpoint 2 (Phase 1 Complete):** 30/30 tests focalizados + `tsc --noEmit` (0 errores) + migraciones aditivas `0195`/`0196` con RLS

## Phase 2: Precisión QSR y Velocidad Operativa en Piso (P1)
- [x] **Task 7 (M):** Support finished-recipe waste explosion via FEFO in waste API (`app/api/inventory/waste/route.ts`)
- [x] **Task 8 (S):** Add finished-recipe selector to waste capture UI (`components/inventory/waste-form.tsx`)
- [x] **Checkpoint 3:** Merma por insumo y por platillo verificada (29/29 tests unitarios + `tsc --noEmit` 0 errores)
- [x] **Task 9 (S):** Allow concurrent stock counts across disjoint branch areas (`lib/services/stock-count-service.ts`)
- [x] **Task 10 (M):** Add shelf-to-sheet sort order for storage locations (`location-manager.tsx`, `stock-count-service.ts`)
- [x] **Task 11 (M):** Enable multi-unit compound capture in stock count grid (`components/inventory/stock-count-grid.tsx`)
- [x] **Checkpoint 4:** Conteo paralelo, shelf-to-sheet y multi-unidad verificados (14/14 tests + `tsc --noEmit` 0 errores + migración aditiva `0197`)
- [x] **Task 12 (M):** Add recipe modifiers schema and theoretical demand expansion
- [x] **Task 13 (M):** Add channel packaging rules for Dine-In, Takeout, and Delivery
- [x] **Task 14a (M):** Configurable sales-cut cadence (`DAILY`/`WEEKLY`/`BIWEEKLY`/`MONTHLY`) for workflows and reminders
- [x] **Task 14b (M):** Email-to-Ingest attachment webhook (`.xlsx`/`.csv`) and `PENDING_SKU` quick-resolution queue
- [x] **Checkpoint 5 (Phase 2 Complete):** 8/8 tests focalizados + `tsc --noEmit` (0 errores) + migraciones aditivas `0198`/`0199` con RLS

## Phase 3: Escala CEDIS/Comisariato y Simplificación UX (P2)
- [x] **Task 15 (M):** Add `branchType` (`STORE` | `CEDIS` | `DARK_KITCHEN`) and exclude CEDIS from store KPI rankings
- [x] **Task 16 (M):** Consolidate branch requisitions into CEDIS production plan and batch transfers
- [x] **Task 17 (S):** Consolidate redundant inventory dashboard routes into canonical redirects
- [x] **Checkpoint 6 (Complete):** 13/13 suites de remediación QSR (42/42 tests) + `tsc --noEmit` (0 errores) + migración aditiva `0200`
