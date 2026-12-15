# RC-13 — Contexto de peticiones en pool, jobs durables e inventario efectivo de grants

Fecha: 2026-12-15. Base: `53d9c660` (`RC-12` cerrado en réplica aislada). **RC-13 completado técnicamente en réplica aislada (VDB runtime + ensayo durable sin notificaciones reales); no acredita despliegue operativo (`RC-18`).** No modifica roles, grants, esquema ni datos del entorno operativo.

## Alcance verificado

En una base desechable sobre baseline `0158` en el endpoint aislado (`TEST_DATABASE_URL`), con `0152_exc01_exceptions_rls.sql` y `0181_sec05_nomina_inventario_rls.sql` aplicados sobre un rol `LOGIN` mínimo (`NOBYPASSRLS NOSUPERUSER NOCREATEROLE NOCREATEDB`) y pool `max = 1`:

1. **Pool compartido sin fuga de contexto entre empresas:**
   - Transacciones intercaladas de Empresa A y Empresa B verifican el mismo `pg_backend_pid()`.
   - Tras un fallo con `ROLLBACK` en Empresa A, la lectura inmediata sin contexto en la misma conexión física observa `app.current_company_id = null`, `app.current_branch_id = null` y **0 filas** en `exceptions` (fail-closed), mientras Empresa B ve únicamente su fila (`excB1`) y el registro de A queda intacto.
2. **Job durable (`sweepCompanyExceptionSla`, usado por `exceptions-sla-sweep` de Inngest) sin notificaciones reales:**
   - Sin `withCompanyContext`, el job sobre el rol `NOBYPASSRLS` escanea **0 filas** (fail-closed RLS).
   - Con memoización estilo `step.run` por empresa y `withCompanyContext({ companyId })`:
     - **Intento 1 (fallo transitorio a mitad del lote con `abortOnHookError: true`):** rollback limpio; 0 filas escaladas en A y B.
     - **Intento 2 (reintento con mismo reloj `controlledNow`):** escala exactamente las 2 vencidas de Empresa A (`excA1`, `excA2`), dejando Empresa B en `OPEN`.
     - **Intento 3 (re-ejecución directa sin memo):** **0 escaladas** (idempotencia confirmada, 0 duplicados).
     - **Paso Empresa B:** escala únicamente `excB1`, sin afectar a Empresa A.
3. **Trampa `IF EXISTS` e inventario efectivo por dominio:**
   - Se demuestra directamente que aplicar `0152_exc01_exceptions_rls.sql` cuando el rol destino aún no existe (`rc13_late_role_*`) termina con exit 0 pero deja **0 grants** en `information_schema.role_table_grants` y provoca SQLSTATE `42501` al consultar `exceptions` tras crear el rol.
   - Sobre el rol runtime existente, se consulta el catálogo real (`information_schema.role_table_grants` + `pg_class.relrowsecurity`) confirmando grants efectivos y `relrowsecurity = true` en `exceptions` (dominio excepciones) y `storage_locations` (dominio inventario), con **0 tablas concedidas sin RLS** y sin DML sobre `companies`.

## Verificaciones ejecutadas

| Control | Comando | Resultado |
| --- | --- | --- |
| Integración PostgreSQL aislado (`RC-13`) | `node --use-system-ca node_modules/vitest/vitest.mjs run --configLoader bundle --config vitest.integration.config.ts --maxWorkers=1 --pool=threads tests/integration/cierre-runtime-jobs.test.ts` | **exit 0 — 3/3 pasan** (23.91 s) |
| ESLint | `node node_modules/eslint/bin/eslint.js tests/integration/cierre-runtime-jobs.test.ts` | **exit 0 — 0 errores/advertencias** |
| Integridad documental (VDOC) | `node node_modules/tsx/dist/cli.mjs scripts/validate-faltantes.ts` | **exit 0 — 239 filas, 0 errores** |
| Limpieza de fixture | `.tmp/sales-runtime-database-fixture.json` | `databaseCreated: false`, `roleCreated: false`, `closed: true`; rol `rc13_late_role_*` eliminado |

## Siguiente paso

- Con **RC-12** y **RC-13** cerrados en réplica aislada, el bloque de runtime queda listo para:
  - **RC-14:** Fijar protocolo de objetivos RPO/RTO y metas de carga (3 / 8 / 15 sucursales), o
  - **RC-17:** Preparar el paquete operativo reversible (`paquete-operativo.md` + `grants-diff.sql`) una vez confirmados el destino desplegado y las dependencias de carga/restore (`RC-15`, `RC-16`).
