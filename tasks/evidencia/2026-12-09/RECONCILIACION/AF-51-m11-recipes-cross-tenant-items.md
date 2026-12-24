# AF-51 — Recetas, Modificadores y Empaques (M11): pertenencia cross-tenant de insumos y subrecetas

- **Fecha:** 2026-12-24
- **Alcance (5 archivos):**
  1. `app/api/inventory/recipes/route.ts` — Valida en `POST` que todos los `items[].itemId` (insumos en `inventoryItems` y subrecetas en `recipes`) pertenezcan a `session.user.companyId` (`400` en caso contrario) antes de insertar.
  2. `app/api/inventory/recipes/[id]/route.ts` — Valida en `PUT` que todos los `items[].itemId` (insumos y subrecetas) pertenezcan a `session.user.companyId` (`400` en caso contrario) antes de actualizar.
  3. `app/api/inventory/recipes/modifiers/route.ts` — Valida en `POST` que `replaceItemId` (cuando `action === "REPLACE"`) pertenezca a `tenantId` (`404` si es ajeno).
  4. `app/api/inventory/recipes/packaging/route.ts` — Valida en `POST` que `recipeId` (cuando `scope === "PER_RECIPE"`) pertenezca a `tenantId` (`404` si es ajena).
  5. `tests/unit/inventory/af51-m11-recipes-cross-tenant-items.test.ts` — Regresión TDD para los 4 endpoints (4 casos).

## Evidencia de verificación
- **RED:** `node node_modules/vitest/vitest.mjs run tests/unit/inventory/af51-m11-recipes-cross-tenant-items.test.ts` -> 4 fallos / 0 pasan.
- **GREEN:** `node node_modules/vitest/vitest.mjs run tests/unit/inventory/af51-m11-recipes-cross-tenant-items.test.ts` -> **4/4** pasan (`1` archivo).
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 5 archivos.

## Límites
- No sustituye aceptación operativa ni puertas `RC-10..RC-20`.
