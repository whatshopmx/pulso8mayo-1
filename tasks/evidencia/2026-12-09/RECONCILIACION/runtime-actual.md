# RC-07 — Diagnóstico actual de configuración local y runtime aislado

Fecha: 2026-12-10. Base `e8ef42a4` + árbol compartido. **Aceptado como diagnóstico local y reproducción aislada; proceso desplegado y cambio operativo sin acreditar.** No modifica roles, grants, journal, esquema ni datos de los destinos consultados.

## Lectura nueva

Reproductor: [runtime-catalog-read.mjs](runtime-catalog-read.mjs). Salida saneada: [runtime-catalog-actual.json](runtime-catalog-actual.json). Comando: `node --use-system-ca tasks/evidencia/2026-12-09/RECONCILIACION/runtime-catalog-read.mjs`, exit 0. `node --check` sobre el mismo archivo, exit 0. Se conserva TLS; no se imprimen URI/contraseñas ni excepciones completas del driver.

El lector resuelve la configuración local de producción con las capas dotenv conocidas y prioridad del entorno del proceso; consulta por separado TEST_DATABASE_URL. **Esto no inspecciona variables ni rol de un proceso desplegado**. No hay proyecto Vercel local identificado en `.vercel/project.json` ni destino publicado confirmado por el usuario en esta ejecución.

Cada conexión usa `BEGIN READ ONLY`, consultas de catálogo con timeout de 15 s y `ROLLBACK` antes de liberar/cerrar el pool. Solo lee identidad/roles, membresías, tablas/RLS/propiedad, privilegios efectivos y última entrada del journal. No lee filas de negocio. La salida conserva hechos por tabla y permite revisar grants por dominio después.

| Hecho nuevo | Configuración local de producción | Configuración de prueba aislada |
|---|---|---|
| current_user / session_user | neondb_owner / neondb_owner | neondb_owner / neondb_owner |
| BYPASSRLS / superuser | true / false | true / false |
| CREATEROLE / CREATEDB | true / true | true / true |
| Tablas públicas / con RLS / propias | 235 / 184 / 235 | 231 / 180 / 231 |
| pulso_app | No existe en ese endpoint | Existe LOGIN sin bypass/superuser/CREATEROLE/CREATEDB |
| Última marca journal | created_at 1795881416953, coincide con entrada local 0187_inv08_transfer_allocation_receipts | created_at 1794488694351, coincide con entrada local 0139_inv01b_application_scope |
| Membresías del usuario efectivo | neon_superuser | neon_superuser, pulso_app y roles de fixtures previos; detalle íntegro en JSON |

No se eliminan roles ajenos de prueba por ver sus membresías. Los conteos cambiaron respecto a CF-03 (228/177 y 197/32), aunque las últimas marcas del journal siguen 0187/0139. Por ello **no** se deduce qué DDL adicional se aplicó ni se equipara la base a un snapshot concreto. El journal local termina en 0190; la existencia de SQL 0200 tampoco acredita su aplicación en estos destinos. Requiere manifiesto por esquema/privilegio y entorno, sin reaplicar listas históricas a ciegas.

## Reproducción nativa aislada

[RC-07.a](runtime-fixture-fix.md) conserva el fallo inicial de seed y su corrección mínima. Comando final: `node --use-system-ca node_modules/vitest/vitest.mjs run --configLoader bundle --config vitest.integration.config.ts --maxWorkers=1 --pool=threads tests/integration/cierre-runtime-db.test.ts`: **exit 0, 6/6, 26.88 s**. LOGIN aleatorio separado, pool=1, 0181 real sobre baseline 0158; acceso empresa/sucursal, escritura propia, rechazo cruzado y limpieza del contexto tras commit/rollback; base/rol generados eliminados. No se simula el runtime mediante SET ROLE.

El seed usa tres columnas históricas explícitas en branches porque el ORM actual emite branch_type, posterior a 0158. No se alteró el snapshot ni la política para hacer pasar el test. No acredita auth inicial de toda la aplicación ni todos los jobs.

## Brecha y continuación

- La conexión local de producción sigue siendo dueña con bypass, de modo que tener RLS no demuestra aislamiento de ese LOGIN. No se rota DATABASE_URL ni se crea pulso_app en esta ejecución de diagnóstico.
- Falta confirmar destino/versión/configuración **del proceso publicado**. Se solicitó ese contexto junto con los insumos externos; no se inventa un destino por un hostname histórico.
- RC-12/13 preparan en copia los contratos de auth inicial, peticiones/jobs, grants por dominio y rechazo de configuración elevada; RC-17 prepara paquete/rollback, RC-18 aplica/verifica solo con autorización concreta aplicable.
- El arnés integrado RC-08 puede continuar con frontera de auth dueña en base desechable explícitamente declarada, como CF-04. No se presenta como solución al runtime operativo.

No hay build nuevo por catálogo/documentación ni por fixture de integración excluido del build. RC-08 comprobará el candidato de aplicación por separado. La aceptación operativa permanece abierta.
