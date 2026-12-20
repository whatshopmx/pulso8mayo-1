# AF-31 — Cierre de M08 (Equipos y mantenimiento): enlace de factura en OS y RBAC en estadísticas (`08.10`, `08.11`)

- **Commit código/pruebas:** `6a1f9c92` (`chore/consolidado-reconciliacion-20261210`)
- **Build aislado (`.worktrees/af04-validation`):** `kNE5uFRQRuVcy-oOPLszd`
- **Alcance (3 archivos):**
  1. `app/api/service-orders/[id]/link-invoice/route.ts`
  2. `app/api/equipment/stats/route.ts`
  3. `tests/unit/equipment/m08-closure-link-invoice-and-stats.test.ts`

## Brechas reproducidas (RED)

Ejecución inicial `node node_modules/vitest/vitest.mjs run tests/unit/equipment/m08-closure-link-invoice-and-stats.test.ts` -> **2 fallan / 0 pasan**:
- `PATCH /api/service-orders/[id]/link-invoice` omitía `resolveBranchScope` + `getOrderDetail(tenant.id!, id, scope)`, permitiendo a un `GERENTE` enlazar facturas a órdenes de servicio de otra sucursal (`200` en vez de `403`).
- `GET /api/equipment/stats` carecía de RBAC (`EMPLEADO` recibía `200`).

## Cambios aplicados

- **`/api/service-orders/[id]/link-invoice`:** valida `resolveBranchScope` + `getOrderDetail(tenant.id!, id, scope)` antes de leer cuerpo/enlazar factura (`403`/`404`).
- **`/api/equipment/stats`:** exige `EQUIPMENT_STATS_READ_ROLES` (`403` para `EMPLEADO`).

## Verificación (GREEN)

- **Regresión unitaria completa (`tests/unit/equipment/`):** `20/20` pasan en 6 archivos.
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias.
- **TypeScript + Next.js build en candidato aislado (`.worktrees/af04-validation`):** exitoso (`BUILD_ID=kNE5uFRQRuVcy-oOPLszd`).

## Límites

- Evidencia técnica de candidato aislado; no acredita aceptación operativa ni puertas RC-18/RC-19.
- Cierra bloque M08 (`AF-28`–`AF-31`); siguiente frente: M09 People / Workforce (`AF-34`–`AF-39`).
