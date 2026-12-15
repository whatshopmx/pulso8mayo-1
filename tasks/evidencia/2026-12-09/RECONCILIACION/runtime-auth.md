# RC-12 — Acceso inicial Better Auth con runtime mínimo (Slices 1 y 2)

Fecha: 2026-12-15. Base inicial: `cfacb6a0`, Slice 1: `a73e86de`. **RC-12 completado técnicamente en réplica aislada (VDB + VE2E Next producción); no acredita jobs durables (`RC-13`), paquete operativo (`RC-17`) ni despliegue en producción (`RC-18`).** No modifica roles, grants, esquema ni datos del entorno operativo.

## Contrato mínimo verificado

En una base desechable sobre baseline `0158` en el endpoint aislado (`TEST_DATABASE_URL`), se creó un rol `LOGIN` independiente (`NOBYPASSRLS NOSUPERUSER NOCREATEROLE NOCREATEDB`) con privilegios mínimos explícitos:

- `GRANT USAGE ON SCHEMA public`
- `GRANT SELECT, INSERT, UPDATE ON public.users, public.account` (sin `DELETE`)
- `GRANT SELECT, INSERT, UPDATE, DELETE ON public.sessions, public.verifications`
- `GRANT SELECT ON public.branches` con política RLS fail-closed (`sec05_branches_tenant_isolation`, mismo predicado de `0182_sec05_resto_dominios_rls.sql`)

Sin DML global (`GRANT ALL ON ALL TABLES`) y sin concesiones sobre tablas de negocio ajenas (`companies`, `storage_locations`, etc.).

## Verificaciones ejecutadas

| Control | Comando | Resultado |
| --- | --- | --- |
| Integración PostgreSQL aislado (CF-03 + RC-12) | `node --use-system-ca node_modules/vitest/vitest.mjs run --configLoader bundle --config vitest.integration.config.ts --maxWorkers=1 --pool=threads tests/integration/cierre-runtime-db.test.ts` | **exit 0 — 8/8 pasan** (31.03 s) |
| ESLint | `node node_modules/eslint/bin/eslint.js tests/integration/cierre-runtime-db.test.ts` | **exit 0 — 0 errores/advertencias** |
| Integridad documental (VDOC) | `node node_modules/tsx/dist/cli.mjs scripts/validate-faltantes.ts` | **exit 0 — 239 filas, 0 errores** |
| Limpieza de fixture | `.tmp/sales-runtime-database-fixture.json` | `databaseCreated: false`, `roleCreated: false`, `closed: true`; rol `rc12_auth_role_*` revocado y eliminado |

## Comportamiento acreditado (8/8)

1. Los 6 casos previos de `CF-03` conservan su resultado en verde (rechazo de URI dueña en `withSalesWriterTransaction`, rol sin bypass/propiedad, fail-closed en `storage_locations`, escritura/aislamiento y limpieza tras commit/rollback en pool `max=1`).
2. **Catálogo sin DML global:** `information_schema.role_table_grants` confirma privilegios únicamente en las 5 tablas declaradas (`account`, `branches`, `sessions`, `users`, `verifications`). Consultas a `companies` y `storage_locations`, `DELETE` sobre `users`/`account` y `SET ROLE neondb_owner` fallan con SQLSTATE `42501`.
3. **Dos empresas + Better Auth + RLS + logout:** `signInEmail` y `getSession` reales para Empresa A y Empresa B contra PostgreSQL usando únicamente el LOGIN mínimo; `branches` devuelve 0 filas sin contexto, devuelve únicamente las sucursales propias bajo `withCompanyContext`, vuelve a fallar cerrado al salir de la transacción y `signOut` revoca únicamente la sesión del actor correspondiente (`sessions = 0`, `getSession = null`).

## Slice 2 — Smoke E2E Next producción bajo `NOBYPASSRLS`

Se conectó `BranchService.listBranches` (`lib/services/branch-service.ts`) a `withCompanyContext({ companyId })` para que `GET /api/branches` opere bajo RLS fail-closed sin `BYPASSRLS`, y se habilitó el modo opt-in `RC12_MINIMAL_RUNTIME=1` en `tests/support/faltantes-fixtures.ts` (con proyección `branches.legal_entity_id` en la base desechable `0158 + 0200`) para arrancar Next producción con `DATABASE_URL` apuntando al rol mínimo.

| Control | Comando | Resultado |
| --- | --- | --- |
| Unitarias sucursales | `node node_modules/vitest/vitest.mjs run tests/unit/company/branch-manager-scope.test.ts tests/unit/company/branch-audit-route.test.ts --maxWorkers=1 --pool=threads` | **exit 0 — 28/28 pasan** |
| TypeScript | `node --max-old-space-size=6144 node_modules/typescript/bin/tsc --noEmit --incremental false` | **exit 0 — 0 diagnósticos** (2m35s) |
| Build Next producción | `node --max-old-space-size=6144 node_modules/next/dist/bin/next build` | **exit 0 — `BUILD_ID`: `BeDiD0fAo2PO_7d3q9VQB`** |
| Smoke E2E Chromium + Next + Better Auth + `/api/branches` (`RC12_MINIMAL_RUNTIME=1`) | `$env:RC12_MINIMAL_RUNTIME='1'; node node_modules/@playwright/test/cli.js test tests/e2e/faltantes-smoke.spec.ts --config playwright.faltantes.config.ts` | **exit 0 — 2/2 pasan** (52.5 s) |
| Limpieza E2E | `.tmp/sales-runtime-database-fixture.json` | `databaseCreated: false`, `roleCreated: false`, `closed: true`; Next PID 18668 detenido y puerto 56056 liberado |

## Siguiente paso

- **RC-13:** Probar contexto de peticiones en pool compartido y jobs durables (Inngest) bajo runtime mínimo + inventario efectivo de grants por dominio en réplica aislada.
- **Fuera de alcance de RC-12:** paquete operativo/rollback (`RC-17`) y aplicación/verificación en producción (`RC-18`).
