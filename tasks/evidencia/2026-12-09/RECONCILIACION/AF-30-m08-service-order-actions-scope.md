# AF-30 / CP-AF-30 — Órdenes de servicio (M08): alcance de sucursal en conformidad, evidencias, cotizaciones y envío a aprobación (`08.07`, `08.08`, `08.09`)

- **Commit código/pruebas:** `ad978f8f` (`chore/consolidado-reconciliacion-20261210`)
- **Build aislado (`.worktrees/af04-validation`):** `343WhpR7vZ1P8fbAwaCzz`
- **Alcance (5 archivos):**
  1. `app/api/service-orders/[id]/conformity/route.ts`
  2. `app/api/service-orders/[id]/evidence/route.ts`
  3. `app/api/service-orders/[id]/quotes/route.ts`
  4. `app/api/service-orders/[id]/submit/route.ts`
  5. `tests/unit/equipment/m08-service-order-actions-scope.test.ts`

## Brechas reproducidas (RED)

Ejecución inicial `node node_modules/vitest/vitest.mjs run tests/unit/equipment/m08-service-order-actions-scope.test.ts` -> **4 fallan / 0 pasan**:
- `POST /api/service-orders/[id]/conformity`, `evidence`, `quotes` y `submit` omitían `resolveBranchScope` + `getOrderDetail(tenant.id!, id, scope)`, permitiendo que un `GERENTE` o `SUPERVISOR` mutara órdenes de servicio de otra sucursal (`200`/`201` en vez de `403`).

## Cambios aplicados

- En las 4 rutas de acciones sobre OS por ID, se resuelve `resolveBranchScope(user.role, user.branchId ?? null, tenant.branchId ?? null)` y se valida `getOrderDetail(tenant.id!, id, scope)` antes de leer cuerpo/mutar (responde `403` fuera de sucursal o `404` fuera de empresa/inexistente).

## Verificación (GREEN)

- **Regresión unitaria completa (`tests/unit/equipment/`):** `18/18` pasan en 5 archivos.
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias.
- **TypeScript + Next.js build en candidato aislado (`.worktrees/af04-validation`):** exitoso (`BUILD_ID=343WhpR7vZ1P8fbAwaCzz`).

## Checkpoint CP-AF-30 (AF-28, AF-29, AF-30)

- **AF-28 (`da575d64`):** RBAC de escritura en equipos, mantenimiento y garantías, 10/10 en `tests/unit/equipment/`, build `Ssd0MznquuNLE9wWi2X7Y`.
- **AF-29 (`88941065`):** proveedores, catálogo, próximos mantenimientos y listado/alta de OS, 14/14, build `FGhCrhwqXlJ2DW4S7lW63`.
- **AF-30 (`ad978f8f`):** alcance de sucursal en sub-acciones de OS, 18/18, build `343WhpR7vZ1P8fbAwaCzz`.
- **Límites:** evidencia técnica de candidato aislado; no acredita aceptación operativa ni puertas RC-18/RC-19.
