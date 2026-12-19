# AF-06 — Workflows y ejecución operativa (03.01, 03.02, 03.03)

Cierre técnico aislado de **AF-06**, código y pruebas **c1249d03**, cuatro archivos. Continúa [AF-05.e5](AF-05-integrated-audit.md). Aceptación operativa, RC-18/RC-19 y puerta final siguen pendientes.

## Reproducción (RED)

Al auditar `03.01`–`03.03`:
- `app/api/workflows/templates/[id]/route.ts` ya aplicaba `requireTemplateAccess('read'|'update'|'delete')` y `app/api/workflows/assignments/route.ts` ya aplicaba `requireAssignmentQueryAccess`.
- Sin embargo, `app/api/workflows/templates/route.ts` (`GET` y `POST`) únicamente comprobaba sesión sin verificar permiso `workflows:create`/`workflows:read`, permitiendo que `EMPLEADO` y `READONLY` crearan plantillas con `200`, y aceptaba `name`/`category` en blanco con espacios (`200`).
- Adicionalmente, `tests/e2e/faltantes-m03.spec.ts` fallaba al sembrar sobre baseline `0158` por faltar la proyección actual `drizzle/0200_qsr_inv09_branch_type_cedis.sql` y `user_functional_profiles`.

RED focal en `tests/unit/workflows/template-create-access.test.ts`: **2 fallan / 0 pasan** (`EMPLEADO`/`READONLY` devolvían `200` en lugar de `403`; `name`/`category` en blanco devolvían `200` en lugar de `400`).

## Corrección (GREEN)

Cuatro archivos registrados en alcance:
- `lib/workflows/template-access.ts`: extiende `TemplateAction` con `"create"` para unificar la política `workflows:create` vía `requirePermissionApi`.
- `app/api/workflows/templates/route.ts`: aplica `requireTemplateAccess('read')` en `GET` y `requireTemplateAccess('create')` en `POST`, parsea JSON de forma segura (`400`), exige `name` y `category` no vacíos tras `trim()` (`400`), devuelve `201` en alta y propaga códigos de `ApiError` (`401`/`403`).
- `tests/unit/workflows/template-create-access.test.ts`: **2 casos** PGlite verificando rechazo `401` sin sesión, `403` para `EMPLEADO`/`READONLY` sin escrituras, `400` con `name`/`category` en blanco, y creación `201` + listado aislado por empresa para `OWNER`.
- `tests/e2e/faltantes-m03.spec.ts`: alinea el fixture `0158` con `0200_qsr_inv09_branch_type_cedis.sql` + `user_functional_profiles` y añade verificación E2E de `EMPLEADO -> 403` en `POST /api/workflows/templates`.

## Cierre verificado (candidato aislado `.worktrees/af04-validation`)

- **Unitarias focales**: `tests/unit/workflows/template-create-access.test.ts` — **2/2 pasan**, exit 0.
- **ESLint (`--max-warnings=0`)** sobre los 4 archivos: **0 errores / 0 advertencias**, exit 0.
- **Build de producción (`next build`, incluye chequeo TypeScript completo)**: **Build `OfLQkBnos5VdzdDJIdjzH`**, exit 0.
- **M03 Playwright E2E** sobre `OfLQkBnos5VdzdDJIdjzH`: **2/2 pasan** (1.3m), cubriendo `03.01`–`03.06` con oráculos SQL, permisos negativos (`EMPLEADO`, `GERENTE` ajeno) y aislamiento multi-tenant (`OWNER_B`).
- **Limpieza PostgreSQL desechable**: `inv_sales_next_fde7f9e6bc344804ac4ddae252589e03` / `inv_sales_role_66a90b087bd64f9b9a63400af7160c25` eliminados (`databaseCreated: false`, `roleCreated: false`, `closed: true`).

## Límites de alcance

Este incremento cierra el bloque técnico **AF-06** (`03.01`, `03.02`, `03.03`) en candidato aislado. Quedan pendientes **AF-07** (`03.04`, `03.05`, `03.06` revisión detallada), **AF-08** (`03.07`), **CP-AF-06**, RC-18/RC-19 y puerta final.
