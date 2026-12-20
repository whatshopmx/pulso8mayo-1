# AF-21 / CP-AF-21 — Horas extra y propinas: RBAC, SoD y alcance de sucursal (`06.04`, `06.05`, `06.06`)

- **Commit código/pruebas:** `77516145` (`chore/consolidado-reconciliacion-20261210`)
- **Build aislado (`.worktrees/af04-validation`):** `1Tq3QK5g3vXMoxW2c9bBR`
- **Alcance (5 archivos):**
  1. `app/api/overtime/requests/route.ts`
  2. `app/api/overtime/requests/[id]/approve/route.ts`
  3. `app/api/overtime/requests/[id]/reject/route.ts`
  4. `app/api/propinas/route.ts`
  5. `tests/unit/labor/overtime-and-propinas-access.test.ts`

## Brechas reproducidas (RED)

Ejecución inicial `node node_modules/vitest/vitest.mjs run tests/unit/labor/overtime-and-propinas-access.test.ts` -> **4 fallan / 0 pasan**:
- `POST /api/overtime/requests` devolvía `200` para usuarios `READONLY`.
- `POST /api/overtime/requests/[id]/approve` devolvía `200` ante auto-aprobación del solicitante (sin SoD).
- `POST /api/overtime/requests/[id]/reject` devolvía `200` para un `GERENTE` rechazando solicitudes de otra sucursal y para auto-rechazo (sin alcance de sucursal ni SoD).
- `GET` y `POST /api/propinas` carecían de RBAC y alcance por sucursal (`EMPLEADO` y `READONLY` podían consultar/registrar distribuciones de propinas de cualquier sucursal).

## Cambios aplicados

- **`/api/overtime/requests`:** `GET` usa `resolveBranchScope` fail-closed (`NONE` -> `[]`, `BRANCH` -> `assertBranchOfCompany`) y tipado estricto en `status`; `POST` bloquea `READONLY` con `403` y valida `!effectiveBranchId || effectiveBranchId !== branchId`.
- **`/api/overtime/requests/[id]/approve`:** bloquea tipos distintos a `OVERTIME` cuando `approvalType` está informado, exige SoD (`requestedFor !== actor && requestedBy !== actor` -> `403`), y aplica alcance de sucursal fail-closed.
- **`/api/overtime/requests/[id]/reject`:** consulta previa por `id` + `companyId` + `PENDING`, valida `approvalType`, exige SoD (`403`) y aplica `enforceBranchScope` fail-closed (`403`) antes del `UPDATE`.
- **`/api/propinas`:** exige `PROPINAS_READ_ROLES` en `GET` y `PROPINAS_WRITE_ROLES` en `POST` (bloquea `EMPLEADO` en ambos y `READONLY` en `POST`), más `resolveBranchScope`/`enforceBranchScope` y `assertBranchOfCompany`.

## Verificación (GREEN)

- **Vitest (unitarias + runtimes PGlite reales):** `12/12` pasan en 4 archivos (`overtime-and-propinas-access.test.ts`, `overtime-approval-runtime.test.ts`, `propinas-runtime.test.ts`, `propinas-service.test.ts`).
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias (incluyendo reemplazo del `as any` preexistente en `overtime/requests/route.ts`).
- **TypeScript + Next.js build en candidato aislado (`.worktrees/af04-validation`):** exitoso (`BUILD_ID=1Tq3QK5g3vXMoxW2c9bBR`).

## Checkpoint CP-AF-21 (AF-19, AF-20, AF-21)

- **AF-19 (`1b082bda`):** cierre de analítica (`alert-distribution`, `alert-resolution-time`, `workflow-completion-trend`, `task-duration-by-type`), 7/7 unitarias, build `beuxDlkiZyf8sF39pvC6y`.
- **AF-20 (`df7d1e4a`):** operación diaria (`shift-handoffs`, `oil-measurements`, `delivery-availability`, `breaks`), 30/30 en `tests/unit/operations/`, build `NEtWPczloZwPf-Uz_fzO3`.
- **AF-21 (`77516145`):** horas extra y propinas, 12/12 unitarias + PGlite, build `1Tq3QK5g3vXMoxW2c9bBR`.
- **Límites:** evidencia técnica de candidato aislado; no acredita aceptación operativa ni puertas RC-18/RC-19.
