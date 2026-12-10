# RC-07.a — Preparación del fixture histórico de runtime

Fecha: 2026-12-10. Base `e46c2374` + árbol compartido. Incremento limitado a la prueba `tests/integration/cierre-runtime-db.test.ts`; no cambia aplicación, snapshot ni base operativa.

## Reproducción y causa

Comando: `node --use-system-ca node_modules/vitest/vitest.mjs run --configLoader bundle --config vitest.integration.config.ts --maxWorkers=1 --pool=threads tests/integration/cierre-runtime-db.test.ts`.

RED: exit 1, una suite fallida y **6 casos sin ejecutar**; `beforeAll` falla en `INSERT branches` con SQLSTATE `42703`: `column "branch_type" of relation "branches" does not exist`. Duración 16.87 s. El snapshot explícito 0158 no tiene esa columna, añadida por el SQL 0200; Drizzle usa el esquema de aplicación actual y emite todas las columnas de insert incluso al indicar solo id/company/name. No es un fallo de aislamiento RLS ni de conexión.

La prueba de runtime evalúa contexto transaccional y storage_locations sobre 0158 + 0181; no evalúa tipología de sucursales. Se cambia únicamente el seed de sucursales a SQL parametrizado con los tres campos del contrato histórico. Las demás consultas, seis casos y aserciones siguen usando implementación/DB reales; no se añade branch_type ficticio al snapshot ni se reduce una política.

## Verificación

- GREEN con el mismo comando tras el cambio: exit 0, **6/6**, 1 archivo, 26.88 s (24.36 s de pruebas).
- Casos: URI dueña rechazada sin callback; LOGIN mínimo sin bypass/membresías/propiedad; acceso empresa/sucursal sin contexto fail-closed; commit propio durable y 42501 cruzado; UPDATE/DELETE ajenos sin efectos; mismo PID y contexto limpio tras commit/rollback.
- `pnpm.cmd exec eslint tests/integration/cierre-runtime-db.test.ts`: exit 0, sin errores ni warnings.
- `git diff --check -- tests/integration/cierre-runtime-db.test.ts`: exit 0.
- Limpieza final del helper: base `inv_sales_next_c3642da36cbd487eb3347a5fe14c9d7b`, rol `inv_sales_role_6426a2f885904828aaf9fe17cd4260ae`, `databaseCreated=false`, `roleCreated=false`, `closed=true`. La ejecución fallida también eliminó sus objetos.

El caso existente que fallaba en preparación y ahora ejecuta sus seis aserciones es la regresión de esta incompatibilidad; no se agrega una prueba que replique la construcción del INSERT. Tests están excluidos del build de aplicación; no se repite build ni se afirma suite global verde por un cambio de fixture. RC-07 conserva la lectura actual del destino como diagnóstico distinto, y CF-40 conserva rollout/runtime publicado.
