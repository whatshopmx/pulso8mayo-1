# TODO: Remediación Lógica del Módulo Finanzas (Perfil HORECA 3–15 Sucursales)

Plan completo: `tasks/plan-remediacion-finanzas-horeca.md`

## Phase 1: Integridad de P&L y Seguridad de Rol (P0)
- [x] **Task 1 (S):** Acotar RBAC en `lib/rbac/permissions.ts` y ocultar vistas corporativas a `GERENTE` en `components/finance/finance-subnav.tsx` + tests unitarios.
- [x] **Task 2 (M):** Incorporar carga patronal (`getLaborBurden`) al P&L Operativo en `lib/services/pnl-service.ts`, `pnl-types.ts` y `components/finance/pnl-branch-table.tsx` + tests.
- [x] **Task 3 (M):** Incluir renglón Corporativo (`branchId = null`) en el P&L consolidado (`pnl-service.ts`, `app/api/finance/pnl/route.ts`, `pnl-branch-table.tsx`) + tests.
- [x] **Checkpoint 1:** Tests de RBAC/P&L en verde, `pnpm run build` limpio y verificación manual por rol.

## Phase 2: Liquidez Real HORECA en Flujo de Efectivo (P0)
- [x] **Task 4 (S):** Eliminar doble conteo de OC `PARTIALLY_RECEIVED` con facturas recibidas en `lib/services/cash-flow-service.ts` + tests.
- [x] **Task 5 (M):** Proyectar entradas netas de comisiones y desfase TPV/Apps en `lib/services/cash-flow-service.ts` y reflejarlo en `components/finance/cash-flow-hero.tsx` + tests.
- [x] **Task 6 (M):** Soportar frecuencia de nómina (semanal/quincenal) y obligaciones fiscales estimadas (día 17) en `lib/services/cash-flow-service.ts` y calendario de flujo + tests.
- [x] **Checkpoint 2:** Tests de cash-flow en verde, `pnpm run build` limpio y validación de liquidez 30 días.

## Phase 3: Reducción de Fricción Operativa Diaria (P1)
- [x] **Task 7 (M):** Unificar `Aprobaciones` (OC, OS, Corridas de Pago) dentro de `Hoy` (`attention-service.ts`, `hoy-case-dossier.tsx`, `app/dashboard/finance/page.tsx`) y retirar pestaña duplicada en `finance-subnav.tsx`.
- [x] **Task 8 (M):** Conectar timbrado en `app/dashboard/finance/fiscal/page.tsx` con `payrollRuns`/`payrollPayslips` (captura manual 1×1 solo como modo excepcional).
- [x] **Task 9 (S):** Unificar navegación de contrapartes ("Proveedores y beneficiarios") en `finance-subnav.tsx` y `app/dashboard/finance/payees/page.tsx`.
- [x] **Checkpoint 3:** `pnpm run build` y `pnpm run lint` limpios; verificación manual de bandeja única, timbrado y contrapartes.

## Phase 4: Alineación Estratégica HORECA México (P2)
- [ ] **Task 10 (M):** Implementar `INVENTORY_DIFF` en `lib/services/food-cost-service.ts` desde `inventoryPeriodSnapshots` / conteos físicos + tests.
- [ ] **Task 11 (M):** Modo opt-in para Contabilidad de partida doble (`accountingCompanySettings.mode !== 'DISABLED'`) en `finance-subnav.tsx` + bloque "Paquete para contador externo" en `control-interno/page.tsx`.
- [ ] **Checkpoint 4:** Verificación final de build, lint, tests y cierre de todos los hallazgos P0–P2.
