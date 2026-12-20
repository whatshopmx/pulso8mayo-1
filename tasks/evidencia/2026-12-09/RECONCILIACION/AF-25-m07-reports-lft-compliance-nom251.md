# AF-25 — Reportes de cumplimiento (M07): violaciones LFT, reportes de cumplimiento y NOM-251 (`07.04`, `07.05`, `07.06`)

- **Commit código/pruebas:** `654513c8` (`chore/consolidado-reconciliacion-20261210`)
- **Build aislado (`.worktrees/af04-validation`):** `FxL3z8--GPtzHx1PaPjzC`
- **Alcance (5 archivos):**
  1. `lib/reports/lft-violation-reporter.ts`
  2. `app/api/reports/lft-violations/route.ts`
  3. `app/api/reports/compliance/route.ts`
  4. `app/api/reports/nom-251/route.ts`
  5. `tests/unit/compliance/m07-reports-lft-compliance-nom251.test.ts`

## Brechas reproducidas (RED)

Ejecución inicial `node node_modules/vitest/vitest.mjs run tests/unit/compliance/m07-reports-lft-compliance-nom251.test.ts` -> **3 fallan / 0 pasan**:
- `GET /api/reports/lft-violations` y `LFTViolationDetector.detectViolations` no filtraban por `companyId` (fuga global cross-tenant), carecían de RBAC (`EMPLEADO` recibía `200`) y no validaban alcance ni pertenencia de sucursal.
- `GET` y `POST /api/reports/compliance` carecían de RBAC (`EMPLEADO` leía y `READONLY` ejecutaba `POST`) y de `enforceBranchScope` (`GERENTE` consultaba otras sucursales).
- `POST` y `GET /api/reports/nom-251` omitían `assertBranchOfCompany`, permitiendo a un `ADMIN` solicitar reportes de una sucursal ajena.

## Cambios aplicados

- **`LFTViolationDetector`:** añade parámetro `companyId?: string` en `detectViolations` y `getShiftSessions` filtrando `eq(branches.companyId, companyId)`; además se corrigió el bug de propiedades `scheduledStart`/`scheduledEnd` -> `scheduledStartTime`/`scheduledEndTime` detectado al eliminar `any`.
- **`/api/reports/lft-violations`:** exige `companyId`, `LFT_REPORT_READ_ROLES`, `resolveBranchScope`, `assertBranchOfCompany` y transmite `session.user.companyId`.
- **`/api/reports/compliance`:** exige `COMPLIANCE_REPORT_READ_ROLES` en `GET`, `COMPLIANCE_REPORT_WRITE_ROLES` en `POST`, y `enforceBranchScope` fail-closed en ambos.
- **`/api/reports/nom-251`:** añade `assertBranchOfCompany(session.user.companyId, effectiveBranchId)` en `POST` y `GET` y elimina `as any`.

## Verificación (GREEN)

- **Vitest:** `3/3` pasan en `tests/unit/compliance/m07-reports-lft-compliance-nom251.test.ts`.
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 5 archivos.
- **TypeScript + Next.js build en candidato aislado (`.worktrees/af04-validation`):** exitoso (`BUILD_ID=FxL3z8--GPtzHx1PaPjzC`).

## Límites

- Evidencia técnica de candidato aislado; no acredita aceptación operativa ni puertas RC-18/RC-19.
