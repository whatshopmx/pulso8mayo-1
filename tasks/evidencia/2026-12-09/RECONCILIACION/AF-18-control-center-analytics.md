# AF-18 y CP-AF-18 — Centro de Control del Grupo: Aislamiento Cross-Tenant y RBAC (`02.01`, `02.02`, `02.03`)

- **Commit de código y pruebas:** `19df5cca` (`chore/consolidado-reconciliacion-20261210`)
- **Build verificado (candidato aislado `.worktrees/af04-validation`):** `h1W_9xeFpOyLgVGfjcZZC`
- **Archivos tocados (5):**
  1. `app/api/analytics/realtime/route.ts`
  2. `app/api/analytics/inventory/stock-valuation/route.ts`
  3. `app/api/analytics/executive-summary/route.ts`
  4. `app/api/analytics/branch-performance/route.ts`
  5. `tests/unit/analytics/control-center-tenant-scope.test.ts`

## Hallazgo y remediación

La auditoría del Centro de Control del Grupo (`02.01–02.03`) detectó dos fugas críticas entre empresas (cross-tenant) y omisiones de RBAC:
- `GET /api/analytics/realtime`: declaraba `companyId` sin usarlo jamás; el stream SSE consultaba `workflow_instances` e `incidents` de **todas las empresas de la base**, y aceptaba cualquier `?branchId=` ajeno sin RBAC ni alcance por sucursal.
- `GET /api/analytics/inventory/stock-valuation`: la consulta de totales (`totalValue`, `itemCount`) sumaba `inventory_batches` sin filtro de empresa ni sucursal, usaba `= any(${targetBranchIds})` inválido en Drizzle (`500`), y no verificaba que `effectiveBranchId` perteneciera a `accessibleBranchIds`.
- `GET /api/analytics/executive-summary` y `GET /api/analytics/branch-performance`: carecían de guardia RBAC (permitían acceso a `EMPLEADO` a resúmenes ejecutivos y métricas de costos) y `executive-summary` no propagaba `isApiError`.

### Cambios aplicados
- `app/api/analytics/realtime/route.ts`: exige `ANALYTICS_READ_ROLES` (`403` a `EMPLEADO`), resuelve `resolveBranchScope` + `assertBranchOfCompany` (`403`/`400` ante sucursal ajena) y acota ambas consultas del stream SSE con `inArray(..., targetBranchIds)` (emitiendo `0`/`0` si no hay sucursales).
- `app/api/analytics/inventory/stock-valuation/route.ts`: exige `ANALYTICS_READ_ROLES`, valida pertenencia de `effectiveBranchId` a `accessibleBranchIds` (`403`), acota tanto totales como desglose por sucursal con `inArray(inventoryBatches.branchId, targetBranchIds)` y propaga `isApiError`.
- `app/api/analytics/executive-summary/route.ts` y `app/api/analytics/branch-performance/route.ts`: exigen `ANALYTICS_READ_ROLES` (`403` a `EMPLEADO`), propagan `isApiError` y eliminan tipos `any` y símbolos sin usar en `branch-performance`.

## Verificación

- **RED (`tests/unit/analytics/control-center-tenant-scope.test.ts`):** 2 fallan / 0 pasan (`EMPLEADO` obtenía `200` en analítica ejecutiva y `stock-valuation` fallaba con `500`/fuga global).
- **GREEN (`tests/unit/analytics/control-center-tenant-scope.test.ts`):** 2/2 pasan (incluye lectura real del stream SSE verificando `activeWorkflows: 0` y `openIncidents: 0` para Empresa B con datos activos en Empresa A).
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 5 archivos.
- **TypeScript + Next.js Build (`.worktrees/af04-validation`):** `next build` exitoso, Build ID `h1W_9xeFpOyLgVGfjcZZC`.
- **Resumen CP-AF-18 (lote `AF-16`–`AF-18`):**
  - `AF-16` (`05.C4–05.C6`, commit `a5843d63`, aprobaciones/SoD 2/2, Build `bQYWtWfOUnaO56zCYaqK9`).
  - `AF-17` (`05.C7`, commit `d857c6a4`, auditoría operativa 2/2, Build `0dl1ws8m485cbnJCHdfTJ`).
  - `AF-18` (`02.01–02.03`, commit `19df5cca`, Centro de Control 2/2, Build `h1W_9xeFpOyLgVGfjcZZC`).

## Alcance y límites

Este incremento cierra técnicamente `AF-18` (`02.01`, `02.02`, `02.03`) y el checkpoint `CP-AF-18` en candidato aislado. El resto de endpoints del Centro de Control continúa en `AF-19` (`02.04–02.06`). No certifica aceptación operativa ni puertas finales `RC-18`/`RC-19`.
