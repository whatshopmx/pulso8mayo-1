# AF-26 — Reportes laborales y NOM-035 (M07): cumplimiento laboral, asistencia, horas extra y NOM-035 (`07.07`, `07.08`, `07.09`)

- **Commit código/pruebas:** `c1c621d6` (`chore/consolidado-reconciliacion-20261210`)
- **Build aislado (`.worktrees/af04-validation`):** `JBSxaMsYaRx64HecTRcF-`
- **Alcance (5 archivos):**
  1. `app/api/reports/labor-compliance/route.ts`
  2. `app/api/reports/attendance/route.ts`
  3. `app/api/reports/overtime/route.ts`
  4. `app/api/reports/nom-035/route.ts`
  5. `tests/unit/compliance/m07-reports-labor-attendance-overtime-nom035.test.ts`

## Brechas reproducidas (RED)

Ejecución inicial `node node_modules/vitest/vitest.mjs run tests/unit/compliance/m07-reports-labor-attendance-overtime-nom035.test.ts` -> **4 fallan / 0 pasan**:
- `GET /api/reports/labor-compliance` consultaba `shiftSessions` sin filtrar por `branches.companyId` ni RBAC ni alcance de sucursal (`EMPLEADO` y `branchId` ajeno recibían `200`).
- `GET /api/reports/attendance` consultaba `shiftSessions` globales (con emails y geolocalización) sin filtrar por empresa ni bloquear consulta de otros empleados por `EMPLEADO`.
- `GET /api/reports/overtime` permitía IDOR cross-tenant cuando se pasaba `?userId=...` (sin validar rol, empresa ni sucursal) y omitía `OWNER`/`READONLY` y `resolveBranchScope`.
- `POST` y `GET /api/reports/nom-035` omitían `assertBranchOfCompany`.

## Cambios aplicados

- **`/api/reports/labor-compliance`:** exige `companyId`, `REPORT_READ_ROLES`, `resolveBranchScope`, `assertBranchOfCompany` y `eq(branches.companyId, session.user.companyId)` en SQL.
- **`/api/reports/attendance`:** exige `companyId`, restringe `EMPLEADO` a su propio `userId`, aplica `resolveBranchScope` + `assertBranchOfCompany` para roles gerenciales y `eq(branches.companyId, session.user.companyId)`.
- **`/api/reports/overtime`:** bloquea IDOR en `?userId` verificando RBAC, pertenencia del usuario a `session.user.companyId` (`404` si es ajeno) y alcance de sucursal (`403` si es otra sucursal); incluye `OWNER`/`READONLY` y `resolveBranchScope` + `assertBranchOfCompany` en listado.
- **`/api/reports/nom-035`:** añade `assertBranchOfCompany` en `POST` y `GET` y elimina `as any`.
- Se limpiaron 10 advertencias preexistentes de ESLint (`no-explicit-any` / `no-unused-vars`).

## Verificación (GREEN)

- **Vitest:** `4/4` pasan en `tests/unit/compliance/m07-reports-labor-attendance-overtime-nom035.test.ts`.
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 5 archivos.
- **TypeScript + Next.js build en candidato aislado (`.worktrees/af04-validation`):** exitoso (`BUILD_ID=JBSxaMsYaRx64HecTRcF-`).

## Límites

- Evidencia técnica de candidato aislado; no acredita aceptación operativa ni puertas RC-18/RC-19.
