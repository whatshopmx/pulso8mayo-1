# AF-27 / CP-AF-27 — Cierre de M07 (Food Safety, calidad y cumplimiento): analítica de empleados, reportes programados, plantillas e incidentes (`07.10`, `07.11`)

- **Commit código/pruebas:** `d748b7cc` (`chore/consolidado-reconciliacion-20261210`)
- **Build aislado (`.worktrees/af04-validation`):** `UFKxuMCHlnBGqM8nf9WqL`
- **Alcance (5 archivos):**
  1. `app/api/reports/employee-analytics/route.ts`
  2. `app/api/reports/scheduled/route.ts`
  3. `app/api/reports/templates/route.ts`
  4. `app/api/reports/incidents/route.ts`
  5. `tests/unit/compliance/m07-reports-closure-access.test.ts`

## Brechas reproducidas (RED)

Ejecución inicial `node node_modules/vitest/vitest.mjs run tests/unit/compliance/m07-reports-closure-access.test.ts` -> **4 fallan / 0 pasan**:
- `GET`/`POST /api/reports/employee-analytics` carecían de RBAC (`EMPLEADO` accedía a `compensation-report` y consultas de nómina) y de `resolveBranchScope`/`assertBranchOfCompany`.
- `GET`/`POST /api/reports/scheduled` carecían de RBAC (`EMPLEADO` leía y `READONLY` creaba reportes programados) y no validaban `enforceBranchScope`/`assertBranchOfCompany` en `branchId`.
- `GET`/`POST /api/reports/templates` carecían de RBAC (`EMPLEADO` leía y `READONLY` creaba plantillas).
- `GET /api/reports/incidents` carecía de RBAC (`EMPLEADO` descargaba el CSV completo de incidentes).

## Cambios aplicados

- **`/api/reports/employee-analytics`:** exige `EMPLOYEE_ANALYTICS_READ_ROLES` en `GET`/`POST`, aplica `resolveBranchScope` + `assertBranchOfCompany` y elimina imports sin usar y `any`.
- **`/api/reports/scheduled`:** exige `REPORT_READ_ROLES` en `GET`, `REPORT_WRITE_ROLES` en `POST`, y valida `enforceBranchScope` + `assertBranchOfCompany` cuando se provee `branchId`.
- **`/api/reports/templates`:** exige `REPORT_READ_ROLES` en `GET` y `REPORT_WRITE_ROLES` en `POST`.
- **`/api/reports/incidents`:** exige `INCIDENT_REPORT_READ_ROLES` en `GET` y elimina `as any`.

## Verificación (GREEN)

- **Vitest:** `4/4` pasan en `tests/unit/compliance/m07-reports-closure-access.test.ts`.
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 5 archivos.
- **TypeScript + Next.js build en candidato aislado (`.worktrees/af04-validation`):** exitoso (`BUILD_ID=UFKxuMCHlnBGqM8nf9WqL`).

## Checkpoint CP-AF-27 (AF-25, AF-26, AF-27 — Cierre M07)

- **AF-25 (`654513c8`):** reportes LFT, compliance y NOM-251, 3/3 unitarias, build `FxL3z8--GPtzHx1PaPjzC`.
- **AF-26 (`c1c621d6`):** reportes laborales, asistencia, horas extra y NOM-035, 4/4 unitarias, build `JBSxaMsYaRx64HecTRcF-`.
- **AF-27 (`d748b7cc`):** cierre M07 (`employee-analytics`, `scheduled`, `templates`, `incidents`), 4/4 unitarias, build `UFKxuMCHlnBGqM8nf9WqL`.
- **Límites:** evidencia técnica de candidato aislado; no acredita aceptación operativa ni puertas RC-18/RC-19. Siguiente frente: M08 Equipos y mantenimiento (`AF-28`–`AF-32`).
