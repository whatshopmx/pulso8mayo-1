# AF-53 — Tesorería y Payables recurrentes (cierre M17): perfil funcional en layout SPEI y alcance por sucursal

- **Fecha:** 2026-12-24
- **Alcance (5 archivos):**
  1. `app/api/finance/treasury/runs/[id]/layout/route.ts` — Agrega validación de perfil funcional (`treasury:read`) para `ADMIN` con `functionalProfile !== undefined`, bloqueando la descarga del CSV SPEI con CLABEs en claro a perfiles `RH` y `COMPRAS` (`403`).
  2. `app/api/finance/treasury/route.ts` — Agrega rechazo explícito cross-branch (`403`) y `assertBranchOfCompany` en `GET`, `POST` (`CREATE_PAYMENT_RUN`) y `POST` (`CREATE_RECURRING_CONTRACT`).
  3. `app/api/finance/treasury/runs/[id]/route.ts` — Aplica `resolveBranchScope` sobre `details.run.branchId` (`403` si `GERENTE`/`SUPERVISOR` consulta una corrida de otra sucursal) y elimina `any` en `catch`.
  4. `app/api/finance/recurring-payables/route.ts` — Aplica `resolveBranchScope` + `assertBranchOfCompany` en `GET` y pasa `branchId` a `listRecurringPayables` en alcance `BRANCH`.
  5. `tests/unit/finance/af53-m17-treasury-layout-scope.test.ts` — Regresión TDD para los 4 endpoints (4 casos).

## Evidencia de verificación
- **RED:** `node node_modules/vitest/vitest.mjs run tests/unit/finance/af53-m17-treasury-layout-scope.test.ts` -> 4 fallos / 0 pasan (`200` en lugar de `403`).
- **GREEN:** `node node_modules/vitest/vitest.mjs run tests/unit/finance/af53-m17-treasury-layout-scope.test.ts tests/unit/finance/payment-scheduling.test.ts tests/unit/finance/treasury-authorization.test.ts` -> **73/73** pasan (`3` archivos).
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 5 archivos.

## Límites
- No sustituye aceptación operativa ni puertas `RC-10..RC-20`.
