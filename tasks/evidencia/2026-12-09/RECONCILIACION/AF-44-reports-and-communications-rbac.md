# AF-44 — Reportes y Comunicaciones: RBAC y alcance de sucursal

- **Rama:** `chore/consolidado-reconciliacion-20261210`
- **Commit código/pruebas:** `a38e21b5`
- **Build aislado (`.worktrees/af04-validation`):** `bYTMPT0kRgQgymV8Zic5J`

## Alcance (5 archivos)
1. `app/api/reports/scheduled/[id]/route.ts` — Agrega `SCHEDULED_REPORT_WRITE_ROLES` (`SUPER_ADMIN | OWNER | ADMIN | GERENTE`, `403` para `EMPLEADO`/`SUPERVISOR`/`READONLY`) en `PUT`/`DELETE`, aplica `resolveBranchScope` + `assertBranchOfCompany` y añade `companyId` en `UPDATE`/`DELETE`.
2. `app/api/reports/templates/[id]/route.ts` — Agrega `REPORT_TEMPLATE_READ_ROLES` (`403` para `EMPLEADO`) en `GET`, `REPORT_TEMPLATE_WRITE_ROLES` (`403` para `EMPLEADO`/`SUPERVISOR`/`READONLY`) en `PUT`/`DELETE`, y añade `companyId` en `UPDATE`/`DELETE`.
3. `app/api/reports/generate/route.ts` — Agrega `REPORT_GENERATE_ROLES` (`403` para `EMPLEADO`), añade `assertBranchOfCompany` cuando `branchId` está acotado y propaga `isApiError` con su status HTTP real.
4. `app/api/communications/recipients/count/route.ts` — Agrega `requireAuth` + `RECIPIENT_COUNT_ROLES` (`403` para `EMPLEADO`/`READONLY`) y `resolveBranchScope` (bloquea conteo de otras sucursales por `GERENTE`/`SUPERVISOR`), eliminando `@ts-ignore`.
5. `tests/unit/security/af44-reports-and-communications-rbac.test.ts` — Regresión TDD para los 4 endpoints (4 casos).

## Evidencia de verificación
- **RED:** `node node_modules/vitest/vitest.mjs run tests/unit/security/af44-reports-and-communications-rbac.test.ts` -> 4 fallos / 0 pasan antes del endurecimiento.
- **GREEN:** `node node_modules/vitest/vitest.mjs run tests/unit/security/af44-reports-and-communications-rbac.test.ts` -> **4/4** pasan (`1` archivo).
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en `reports/scheduled/[id]`, `reports/templates/[id]`, `communications/recipients/count` y la suite de prueba; 0 errores y 0 advertencias nuevas en `reports/generate`.
- **Build + TypeScript (`.worktrees/af04-validation`):** `Compiled successfully`, TypeScript y 494 páginas generadas sin errores. `BUILD_ID`: `bYTMPT0kRgQgymV8Zic5J`.

## Límites
- No sustituye `AF-05 / 01.06` (aceptación operativa) ni las puertas `RC-10..RC-20`.
