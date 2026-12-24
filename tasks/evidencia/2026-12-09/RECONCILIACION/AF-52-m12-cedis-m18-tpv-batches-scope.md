# AF-52 — Producción CEDIS (M12) y Lotes TPV de Cortes de Venta (M18): alcance por sucursal y pertenencia al tenant

- **Fecha:** 2026-12-24
- **Alcance (4 archivos):**
  1. `app/api/inventory/production/cedis-consolidate/route.ts` — Agrega `resolveBranchScope` + `assertBranchOfCompany(tenantId, body.cedisBranchId)`, bloqueando consolidación cross-branch a `GERENTE` (`403`) y sucursales ajenas (`400`).
  2. `app/api/sales/cuts/[id]/batches/route.ts` — Valida pertenencia al tenant (`404`) y `resolveBranchScope` (`403`) sobre `dailySalesCuts` antes de `GET` y `POST` de lotes TPV.
  3. `app/api/sales/cuts/[id]/batches/upload/route.ts` — Valida formato UUID del `id` (`400`, previene path traversal en llave R2 `tpv-vouchers/${id}`), pertenencia al tenant (`404`) y `resolveBranchScope` (`403`) sobre `dailySalesCuts` antes de subir vouchers.
  4. `tests/unit/sales/af52-m12-cedis-m18-tpv-batches-scope.test.ts` — Regresión TDD para los 3 endpoints (3 casos).

## Evidencia de verificación
- **RED:** `node node_modules/vitest/vitest.mjs run tests/unit/sales/af52-m12-cedis-m18-tpv-batches-scope.test.ts` -> 3 fallos / 0 pasan (`200` en lugar de `403`/`404`).
- **GREEN:** `node node_modules/vitest/vitest.mjs run tests/unit/inventory/af51-m11-recipes-cross-tenant-items.test.ts tests/unit/sales/af52-m12-cedis-m18-tpv-batches-scope.test.ts` -> **7/7** pasan (`2` archivos).
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en todos los archivos de `AF-51` y `AF-52`.

## Límites
- No sustituye aceptación operativa ni puertas `RC-10..RC-20`.
