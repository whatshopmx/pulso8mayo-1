# CF-03 — Diagnóstico del runtime y prueba nativa aislada

Fecha: 2026-12-01. Base: `68853c1f` + `tests/integration/cierre-runtime-db.test.ts`. **Aceptado como diagnóstico y reproducción aislada**, con brecha operativa abierta. No acepta despliegue, perfiles corporativos ni aislamiento de todas las tablas.

## Catálogo comprobado

[runtime-catalog.json](runtime-catalog.json) conserva resultados saneados de consultas de catálogo. Se leyeron URLs desde la configuración local sin imprimirlas; cada conexión ejecutó `BEGIN READ ONLY`, consultas y `ROLLBACK`. No se hizo DDL/DML en esos destinos.

El destino local de aplicación coincide con el host operativo identificado en OPS-03. Su usuario efectivo es **neondb_owner**, con **BYPASSRLS**, propiedad de las **228** tablas públicas y membresía `neon_superuser`. **No existe pulso_app** en ese endpoint. Hay **177** tablas con RLS; la última migración registrada corresponde a **0187**. RLS activo no restringe a ese LOGIN dueño con bypass. No se inspeccionaron variables del despliegue remoto: estos hechos describen la conexión local a esa base, no el proceso publicado.

El destino `.env.test` está separado, pero su journal solo acredita 0139 (197 tablas/32 RLS) y su conexión inicial también usa dueño. Allí existe `pulso_app` restringido, que no se alteró. Por tanto, ejecutar un test contra ese endpoint sin preparar el esquema adecuado no certifica 0181 ni el entorno operativo.

## Reproducción real

Se reutilizó `createSalesRuntimeDatabase({ baseline: '0158', grants: 'none' })`: crea una base nueva desde `template0` en el host aislado y restaura DDL desde el snapshot versionado. No clona ni termina clientes del origen. Se aplicó el SQL completo de **0181** en la base desechable, sustituyendo únicamente el nombre `pulso_app` por un LOGIN aleatorio privado de la prueba.

La conexión runtime usa **Neon WebSocket + Drizzle**, igual que `lib/db/index.ts`, con `max: 1` para comprobar la reutilización física. Las operaciones de alcance pasan por el `withCompanyContext` real; no se usa SET ROLE para simular el runtime ni mocks de DB. El dueño únicamente prepara fixtures y consulta oráculos tras commit.

| Caso nativo | Resultado |
|---|---|
| LOGIN independiente sin bypass/superuser/CREATEROLE/CREATEDB, sin membresías ni objetos públicos propios; elevarse a neondb_owner falla 42501 | PASS |
| Escritor especializado de ventas rechaza URI dueña, devuelve error público y no ejecuta callback ni fallback | PASS |
| Sin contexto no ve datos; empresa A ve A1/A2; A1 ve solo A1; empresa B ve solo B | PASS |
| INSERT propio durable tras commit; INSERT en sucursal hermana o empresa ajena falla 42501 y no deja filas | PASS |
| UPDATE/DELETE con IDs ajenos conocidos afecta cero filas; oráculo dueño confirma nombres y existencia | PASS |
| Mismo PID tras commit/rollback, contexto vacío, rollback no persiste y consulta siguiente de empresa no hereda la sucursal anterior | PASS |

**Comando final:**

```text
node --use-system-ca node_modules/vitest/vitest.mjs run --configLoader bundle --config vitest.integration.config.ts --maxWorkers=1 --pool=threads tests/integration/cierre-runtime-db.test.ts
```

**Resultado final ampliado:** exit 0, **6/6**, 1 archivo, 24.14 s (19.53 s de pruebas). Los incrementos previos pasaron 2/2 y luego 5/5; no sumar corridas solapadas como casos distintos. La ampliación final añade el rechazo de URI dueña exigido por el contrato del escritor especializado de ventas.

**Lint:** `pnpm.cmd exec eslint tests/integration/cierre-runtime-db.test.ts` exit 0. Los intentos con workers por defecto fallaron en certificado antes de ejecutar casos. `--use-system-ca` con `--pool=threads`, patrón ya usado por las pruebas nativas del repositorio, resolvió el fallo; TLS no se deshabilitó.

**Limpieza:** el helper verificó ausencia de la base y rol generados al terminar. Manifiesto final local: `databaseCreated: false`, `roleCreated: false`, `closed: true`; IDs saneados en el JSON versionado. El origen aislado y el destino operativo permanecieron sin cambios.

## Contexto y límites del código existente

`lib/db/index.ts` conecta directamente con DATABASE_URL. No comprueba por sí mismo que el usuario sea NOBYPASSRLS. `withCompanyContext` fija contexto dentro de una transacción con `set_config(..., true)`; la prueba demuestra limpieza entre transacciones sobre una conexión compartida. No demuestra todos los usos de `db` directo ni funciones/jobs de todos los dominios.

Se repitió el rechazo de URI dueña de `withSalesWriterTransaction`, sin ejecutar el callback; otros runtimes especializados conservan sus pruebas propias. Esto no suplanta la aceptación integral de vacaciones, ventas o POS. No se endurece globalmente el pool a ciegas, porque Better Auth y otros lectores iniciales requieren un contrato de acceso antes de disponer del contexto de empresa.

## Cambio operativo preparado para CF-40

1. Identificar versión y configuración efectiva del despliegue; contrastar el rol de aplicación con este catálogo. No asumir que una URL local sea idéntica al entorno publicado.
2. Preparar un rol LOGIN restringido, sin membresía elevada ni propiedad, y revisar **grants efectivos por dominio**. Las migraciones con `IF EXISTS pulso_app` pudieron omitir grants al no existir el rol: crear el rol por sí solo y rotar la URL no basta. No reaplicar migraciones completas ni otorgar DML indiscriminado.
3. Completar y probar en réplica aislada el contrato de autenticación/lectura inicial, contexto por petición y jobs. Incluir rechazo de configuración dueña donde corresponda, regresión de auth y recorrido de dos empresas con el build real.
4. Entregar paquete con diferencias de configuración/privilegios, smoke y reversión; aplicar al destino solamente con autorización concreta aplicable. Mantener sin cerrar la aceptación operativa hasta comprobarlo.

No se ejecutó build nuevo por este incremento: únicamente se añadieron pruebas excluidas de la compilación de aplicación y evidencia. No se atribuye al HEAD actual el build histórico de 418bde4. CF-04 debe probar el build con runtime/autenticación reales antes de aceptar integración.
