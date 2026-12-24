# AF-50 — Productos (M13) y Evidencia de Gastos (M16): RBAC y pertenencia cross-tenant de proveedor

- **Fecha:** 2026-12-24
- **Alcance (5 archivos):**
  1. `app/api/expenses/evidence/route.ts` — Cambia `withTenantAuth` a `withRoleAuth([...ROLES_FINANZAS])` bloqueando subidas a R2 por `EMPLEADO` y `READONLY` (`403`).
  2. `app/api/inventory/products/route.ts` — Valida en `POST` que `supplierId` (si se proporciona) pertenezca a `user.companyId` (`400` si es de otra empresa) y maneja `isApiError` y `z.ZodError`.
  3. `app/api/inventory/products/[id]/route.ts` — Valida en `PATCH` que `supplierId` (si se proporciona) pertenezca a `user.companyId` (`400` si es ajeno) y maneja `isApiError`.
  4. `app/api/inventory/products/[id]/suppliers/route.ts` — Agrega guardia RBAC + perfil funcional (`suppliers:read` / `suppliers:update`) en `GET` y `PATCH`, bloqueando `EMPLEADO`, `READONLY` y perfil `RH` (`403`), y elimina `any` en `params`.
  5. `tests/unit/inventory/af50-products-expenses-evidence-rbac.test.ts` — Regresión TDD para los 4 endpoints (4 casos).

## Evidencia de verificación
- **RED:** `node node_modules/vitest/vitest.mjs run tests/unit/inventory/af50-products-expenses-evidence-rbac.test.ts` -> 4 fallos / 0 pasan (`200` en lugar de `403`/`400`).
- **GREEN:** `node node_modules/vitest/vitest.mjs run tests/unit/inventory/af50-products-expenses-evidence-rbac.test.ts` -> **4/4** pasan (`1` archivo).
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 5 archivos.

## Límites
- No sustituye aceptación operativa ni puertas `RC-10..RC-20`.
