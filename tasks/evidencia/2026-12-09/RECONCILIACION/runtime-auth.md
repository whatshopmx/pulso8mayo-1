# RC-12 — Acceso inicial Better Auth con runtime mínimo (Slice 1: contrato DB/Auth aislado)

Fecha: 2026-12-15. Base: `cfacb6a0` + árbol compartido. **Aceptado únicamente como contrato de acceso inicial Better Auth en réplica aislada; no acredita Next E2E ni despliegue operativo (`RC-18`).** No modifica roles, grants, esquema ni datos del entorno operativo.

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

## Alcance pendiente para completar RC-12

- **Slice 2 (próximo incremento):** conectar `BranchService.listBranches` (y lecturas previas al contexto tenant en `requireTenantAuth`) al contrato transaccional `withCompanyContext` y habilitar el smoke E2E de Next (`tests/support/faltantes-fixtures.ts` / `tests/e2e/faltantes-smoke.spec.ts`) bajo `DATABASE_URL = runtimeUrl` sin `BYPASSRLS`.
- **Fuera de alcance de RC-12:** jobs durables (`RC-13`), paquete operativo/rollback (`RC-17`) y aplicación/verificación en producción (`RC-18`).
