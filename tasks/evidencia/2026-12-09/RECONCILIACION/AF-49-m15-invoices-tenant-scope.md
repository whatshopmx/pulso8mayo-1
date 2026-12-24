# AF-49 — Recepción y Facturas de compras (M15): aislamiento cross-tenant y alcance por sucursal en 3-Way Match

- **Fecha:** 2026-12-24
- **Alcance (5 archivos de producción/test + 2 fixtures alineados):**
  1. `app/api/inventory/invoices/route.ts` — Agrega `resolveBranchScope` + `assertBranchOfCompany` en `GET` (detalle por `id`, lookup por `uuid` y listado); rechaza accesos cross-branch de `GERENTE`/`SUPERVISOR` (`403`) y filtra por `invoices.branchId` en `BRANCH` scope.
  2. `app/api/inventory/invoices/[id]/route.ts` — Corrige IDOR cross-tenant: extrae `tenantId`, valida pertenencia de la factura vía `InvoiceMatchingService.getInvoiceDetail(id, tenantId)` (`404` si es ajena) e impone `resolveBranchScope` (`403` si pertenece a otra sucursal) antes de ejecutar `associateToReceiving`.
  3. `app/api/inventory/invoices/[id]/approve-exception/route.ts` — Valida pertenencia y `resolveBranchScope` sobre la factura (`404`/`403`) antes de autorizar excepciones 3-Way Match.
  4. `app/api/inventory/invoices/upload/route.ts` — Sustituye `enforceBranchScope` por `resolveBranchScope` + `assertBranchOfCompany` (`403` cross-branch, `400` sucursal ajena) y tipa `matchingPOs` eliminando `any`.
  5. `tests/unit/receiving/af49-m15-invoices-tenant-scope.test.ts` — Regresión TDD para los 4 endpoints (4 casos).
  - Fixtures alineados: `tests/unit/security/cf05g3-compras-receiving-invoices-auth.test.ts` (`resolveBranchScope` en mock) y `tests/unit/finance/inventory-invoice-upload.test.ts` (tabla `branches` en PGlite).

## Evidencia de verificación
- **RED:** `node node_modules/vitest/vitest.mjs run tests/unit/receiving/af49-m15-invoices-tenant-scope.test.ts` -> 4 fallos / 0 pasan.
- **GREEN:** `node node_modules/vitest/vitest.mjs run tests/unit/receiving/af49-m15-invoices-tenant-scope.test.ts tests/unit/finance/inventory-invoice-list.test.ts tests/unit/finance/inventory-invoice-upload.test.ts tests/unit/security/cf05g3-compras-receiving-invoices-auth.test.ts` -> **21/21** pasan (`4` archivos).
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 5 archivos.

## Límites
- No sustituye aceptación operativa ni puertas `RC-10..RC-20`.
