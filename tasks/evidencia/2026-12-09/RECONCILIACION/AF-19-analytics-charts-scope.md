# AF-19 — Centro de Control del Grupo: Cierre de Analítica de Alertas y Workflows (`02.04`, `02.05`, `02.06`)

- **Commit de código y pruebas:** `1b082bda` (`chore/consolidado-reconciliacion-20261210`)
- **Build verificado (candidato aislado `.worktrees/af04-validation`):** `beuxDlkiZyf8sF39pvC6y`
- **Archivos tocados (5):**
  1. `app/api/analytics/alert-distribution/route.ts`
  2. `app/api/analytics/alert-resolution-time/route.ts`
  3. `app/api/analytics/workflow-completion-trend/route.ts`
  4. `app/api/analytics/task-duration-by-type/route.ts`
  5. `tests/unit/analytics/analytics-charts-tenant-scope.test.ts`

## Hallazgo y remediación

La auditoría de cierre del Centro de Control (`02.04–02.06`) detectó cuatro fugas cross-tenant y omisiones de RBAC en gráficas ejecutivas:
- `GET /api/analytics/alert-distribution`: `incidentsBySeverity` consultaba incidentes globales sin filtro de empresa ni sucursal (`OWNER_B` recibía incidentes críticos de Empresa A), y carecía de guardia RBAC.
- `GET /api/analytics/alert-resolution-time`: consultaba `kpi_alerts` sin join/filtro por `companyId` ni alcance de sucursal, y carecía de guardia RBAC.
- `GET /api/analytics/workflow-completion-trend`: consultaba `workflow_instances` globales sin filtro de empresa, aceptaba cualquier `?branchId=` ajeno y carecía de guardia RBAC (además se reemplazó `toDisplayDate` por `parseCivilDate` para compatibilidad con la base aislada).
- `GET /api/analytics/task-duration-by-type`: calculaba `targetBranchIds` sin usarlo jamás (`sql\`1=1\``), permitiendo fugas globales y consultas por `?branchId=` de otra empresa, sin RBAC.

### Cambios aplicados
- Los cuatro endpoints exigen `ANALYTICS_READ_ROLES` (`SUPER_ADMIN`/`OWNER`/`ADMIN`/`GERENTE`/`SUPERVISOR`/`READONLY`, bloqueando `EMPLEADO` con `403`).
- Aplican `resolveBranchScope` / `enforceBranchScope` + `assertBranchOfCompany` / `getAccessibleBranchIds` y filtran todas las consultas por empresa y sucursales autorizadas con `inArray(...)` y `eq(..., companyId)`.

## Verificación

- **RED (`tests/unit/analytics/analytics-charts-tenant-scope.test.ts`):** 2 fallan / 0 pasan (`EMPLEADO` obtenía `200` y `OWNER_B` recibía `Incidente Crítico` de Empresa A).
- **GREEN (`tests/unit/analytics/`):** 3/3 archivos, **7/7 pruebas pasan** (`tenant-isolation`, `control-center-tenant-scope`, `analytics-charts-tenant-scope`).
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 5 archivos.
- **TypeScript + Next.js Build (`.worktrees/af04-validation`):** `next build` exitoso, Build ID `beuxDlkiZyf8sF39pvC6y`.

## Alcance y límites

Este incremento cierra técnicamente `AF-19` (`02.04`, `02.05`, `02.06`) y con ello todo el bloque del Centro de Control del Grupo (`AF-18`–`AF-19`) en candidato aislado. El siguiente módulo continúa en `AF-20` (`06.01–06.03` — Operación diaria de sucursal). No certifica aceptación operativa ni puertas finales `RC-18`/`RC-19`.
