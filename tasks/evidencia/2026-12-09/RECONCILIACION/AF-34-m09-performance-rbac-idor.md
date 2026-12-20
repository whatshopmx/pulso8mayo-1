# AF-34 — M09 People / Workforce: RBAC y aislamiento de tenant en desempeño (`09.01`, `09.02`, `09.03`)

- **Rama:** `chore/consolidado-reconciliacion-20261210`
- **Commit código/pruebas:** `4c584e08`
- **Build aislado (`.worktrees/af04-validation`):** `F2Ofph9TpClQo19KiV-Yw`

## Alcance (5 archivos)
1. `app/api/performance/criteria/route.ts` — Agrega `PERFORMANCE_ADMIN_ROLES` (`403` para `EMPLEADO`/`READONLY`/`SUPERVISOR`) en `POST`/`PATCH`/`DELETE` y refuerza `eq(performanceReviewCriteria.companyId, auth.tenantId)` en `PATCH` y `DELETE` (antes permitían mutaciones cross-tenant).
2. `app/api/performance/stats/route.ts` — Agrega `PERFORMANCE_STATS_MANAGER_ROLES` (`403` cuando `EMPLEADO` consulta estadísticas globales o de otro `userId`) y añade `eq(users.companyId, auth.tenantId)` al query de `employeeData` (corrige IDOR cross-tenant).
3. `app/api/performance/goals/route.ts` — Bloquea `READONLY` (`403`) en `POST`/`PATCH`/`DELETE` y acota `EMPLEADO` estrictamente a su propio `userId` en `GET`/`POST`/`PATCH`/`DELETE`.
4. `app/api/performance/reviews/route.ts` — Acota `GET` de `EMPLEADO` a evaluaciones donde participa como `userId` o `reviewerId`; bloquea `READONLY` (`403`) en `POST`/`PATCH`; restringe `EMPLEADO` a `SELF` propio en `POST` y a su propio `reviewerId` en `PATCH`; mueve actualización de `performanceReviewResponses` después de verificar el `UPDATE` acotado por `companyId`.
5. `tests/unit/labor/m09-performance-rbac-idor.test.ts` — Regresión TDD para criterios, estadísticas, objetivos y evaluaciones.

## Evidencia de verificación
- **RED:** `node node_modules/vitest/vitest.mjs run tests/unit/labor/m09-performance-rbac-idor.test.ts` -> 4 fallos / 0 pasan antes del endurecimiento.
- **GREEN:** `node node_modules/vitest/vitest.mjs run tests/unit/labor/m09-performance-rbac-idor.test.ts` -> **4/4** pasan (`1` archivo).
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 5 archivos.
- **Build + TypeScript (`.worktrees/af04-validation`):** `Compiled successfully`, TypeScript y 494 páginas generadas sin errores. `BUILD_ID`: `F2Ofph9TpClQo19KiV-Yw`.

## Límites
- Cubre únicamente los endpoints de desempeño de M09 (`09.01–09.03`). No sustituye aceptación operativa ni los frentes restantes de M09 (`employees/*`), `AF-05` o puertas `RC-10..RC-20`.
