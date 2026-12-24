# AF-47 — Compras y proveedores (M14): alcance por sucursal y RBAC funcional en órdenes de compra, scorecard y varianza

- **Fecha:** 2026-12-24
- **Alcance (5 archivos):**
  1. `app/api/inventory/purchase-orders/route.ts` — Agrega `resolveBranchScope` + `assertBranchOfCompany` en `GET` (POs y requisiciones) y `POST` (requisiciones y POs); rechaza accesos cross-branch de `GERENTE`/`SUPERVISOR` (`403`) y sucursales de otra empresa (`400`).
  2. `app/api/inventory/purchase-orders/[id]/route.ts` — Agrega verificación de pertenencia al tenant y `resolveBranchScope` antes de `GET` y de todas las transiciones/mutaciones `PATCH` (`submit`, `approve`, `reject`, `send`, `close`, `cancel`, `updatePOItems`, `updatePO`).
  3. `app/api/inventory/suppliers/[id]/scorecard/route.ts` — Agrega `resolveBranchScope` y `assertBranchOfCompany`, impidiendo que `GERENTE` consulte otra sucursal (`403`) o que se pase un `branchId` ajeno (`400`).
  4. `app/api/inventory/supplier-variance/route.ts` — Migra de `requireTenant`/`requireAuth` legacy a `requireTenantAuth`, aplica `hasFunctionalActorPermission(..., "suppliers", "read")` para perfiles funcionales `ADMIN`, impone `resolveBranchScope` + `assertBranchOfCompany`, filtra `receivingReports.branchId` en `BRANCH` scope y maneja `isApiError`.
  5. `tests/unit/purchasing/af47-m14-purchasing-scope-rbac.test.ts` — Regresión TDD para los 4 endpoints (4 casos).

## Evidencia de verificación
- **RED:** `node node_modules/vitest/vitest.mjs run tests/unit/purchasing/af47-m14-purchasing-scope-rbac.test.ts` -> 4 fallos / 0 pasan (`200` en lugar de `403`).
- **GREEN:** `node node_modules/vitest/vitest.mjs run tests/unit/purchasing/af47-m14-purchasing-scope-rbac.test.ts tests/unit/security/cf05g2-compras-suppliers-auth.test.ts` -> **7/7** pasan (`2` archivos).
- **ESLint (`--max-warnings=0`):** verificado en los 5 archivos.

## Límites
- No sustituye aceptación operativa ni puertas `RC-10..RC-20`.
