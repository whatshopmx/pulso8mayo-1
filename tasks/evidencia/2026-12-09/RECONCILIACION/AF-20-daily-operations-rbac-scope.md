# AF-20 — Operación diaria de sucursal: RBAC de escritura y alcance de sucursal (`06.01`, `06.02`, `06.03`)

- **Commit código/pruebas:** `df7d1e4a` (`chore/consolidado-reconciliacion-20261210`)
- **Build aislado (`.worktrees/af04-validation`):** `NEtWPczloZwPf-Uz_fzO3`
- **Alcance (5 archivos):**
  1. `app/api/operations/shift-handoffs/route.ts`
  2. `app/api/operations/oil-measurements/route.ts`
  3. `app/api/operations/delivery-availability/route.ts`
  4. `app/api/breaks/route.ts`
  5. `tests/unit/operations/daily-operations-rbac-scope.test.ts`

## Brechas reproducidas (RED)

Ejecución inicial `node node_modules/vitest/vitest.mjs run tests/unit/operations/daily-operations-rbac-scope.test.ts` -> **5 fallan / 0 pasan**:
- `POST` y `PATCH` de `/api/operations/shift-handoffs` devolvían `200` para usuarios `READONLY`.
- `POST` y `PATCH` de `/api/operations/oil-measurements` devolvían `200` para usuarios `READONLY`.
- `POST` de `/api/operations/delivery-availability` devolvía `200` para usuarios `READONLY`.
- `POST` y `PUT` de `/api/breaks` devolvían `200` para usuarios `READONLY`, y `GET`/`POST`/`PUT` omitían el rechazo cuando un rol de sucursal (`GERENTE`/`SUPERVISOR`) no tenía `branchId` asignado (`effectiveBranchId` nulo).

## Cambios aplicados

- **`shift-handoffs`, `oil-measurements`, `delivery-availability`:** bloqueo `403` explícito para rol `READONLY` en todos los handlers mutadores (`POST`/`PATCH`) y chequeo fail-closed `!effectiveBranchId || effectiveBranchId !== data.branchId` tras `enforceBranchScope`.
- **`breaks`:** bloqueo `403` explícito para rol `READONLY` en `POST`/`PUT` y corrección fail-closed del chequeo de alcance de sucursal (`!effectiveBranchId || effectiveBranchId !== ...branchId`) en `GET`, `POST` y `PUT`.
- Se preserva la delegación de pertenencia de sucursal a los servicios transaccionales (`shift-handoff-service`, `oil-measurement-service`, `delivery-availability-service`), evitando regresiones en los contratos HTTP V3 existentes.

## Verificación (GREEN)

- **Regresión unitaria completa (`tests/unit/operations/`):** `30/30` pasan en 10 archivos (incluyendo los 5 casos nuevos de AF-20 y todos los contratos V1/V3 previos).
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 5 archivos.
- **TypeScript + Next.js build en candidato aislado (`.worktrees/af04-validation`):** exitoso (`BUILD_ID=NEtWPczloZwPf-Uz_fzO3`).

## Límites

- Evidencia técnica de candidato aislado; no acredita aceptación operativa ni puertas RC-18/RC-19.
- Resto de M06 (`overtime`, `propinas`, `leave`, `vacations`, `petty-cash`, etc.) queda para AF-21–AF-23.
