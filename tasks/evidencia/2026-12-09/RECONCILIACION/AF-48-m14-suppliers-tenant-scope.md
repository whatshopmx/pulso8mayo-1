# AF-48 — Compras y proveedores (cierre M14): pertenencia cross-tenant de `payeeId`/`supplierId`/`itemId` y alcance de sucursal en métricas

- **Fecha:** 2026-12-24
- **Alcance (5 archivos):**
  1. `app/api/inventory/suppliers/route.ts` — Valida en `POST` que `payeeId` (si se proporciona) pertenezca a `tenantId` (`400` en caso contrario) antes de insertar; limpia import sin uso (`InventoryService`).
  2. `app/api/inventory/suppliers/[id]/route.ts` — Valida en `PATCH` que `payeeId` (si se proporciona) pertenezca a `tenantId` (`400` en caso contrario) antes de actualizar.
  3. `app/api/inventory/suppliers/[id]/items/route.ts` — Valida en `POST` que tanto `supplierId` como `itemId` pertenezcan a `tenantId` (`404` en caso contrario) antes de vincular; agrega manejo de `isApiError` en `DELETE`.
  4. `app/api/inventory/suppliers/[id]/metrics/route.ts` — Agrega `resolveBranchScope` y `assertBranchOfCompany`, rechaza cruces de sucursal (`403`) y sucursales ajenas (`400`), filtra `purchaseOrders` y `supplierClaims` por `branchId` en `BRANCH` scope y elimina import sin uso (`not`).
  5. `tests/unit/purchasing/af48-m14-suppliers-tenant-scope.test.ts` — Regresión TDD para los 4 endpoints (4 casos).

## Evidencia de verificación
- **RED:** `node node_modules/vitest/vitest.mjs run tests/unit/purchasing/af48-m14-suppliers-tenant-scope.test.ts` -> 4 fallos / 0 pasan.
- **GREEN:** `node node_modules/vitest/vitest.mjs run tests/unit/purchasing/af47-m14-purchasing-scope-rbac.test.ts tests/unit/purchasing/af48-m14-suppliers-tenant-scope.test.ts tests/unit/security/cf05g2-compras-suppliers-auth.test.ts` -> **11/11** pasan (`3` archivos).
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 5 archivos.

## Límites
- No sustituye aceptación operativa ni puertas `RC-10..RC-20`.
