# AF-05.d1–d3 — Configuración e historial atómicos

Actualización posterior 2026-12-13: [AF-05.d4–d5](AF-05-reason.md) añade motivo obligatorio y consulta reciente autorizada, con 239/239 unitarias, M01 3/3 y build/tipos/lint sin errores. Cierra d técnicamente para este PUT; padre AF-05 y 01.06 permanecen parciales por revisión residual AF-05.e. Candidata 0202 sólo en TEST, sin aceptación operativa. Los pendientes motivo/consulta de este corte histórico se resuelven en esa ficha, sin extrapolar a otros escritores.

Fecha: 2026-12-13. Base d04985bc. Responsable CF-08. AF-05.d1–d3 completados técnicamente en e14b7d25/f9b5cdd2; padre AF-05 y fila 01.06 siguen parciales por motivo/consulta pendientes.

## Defecto y división

La [revisión AF-05](AF-05.md) identificó una escritura best-effort: companies, tenant_operating_config y config_change_logs se modificaban por separado; la inserción del historial capturaba excepciones y devolvía éxito. Se divide antes de modificar aplicación en d1 (cuatro fixtures), d2 (ruta, servicio y hasta tres fixtures; cinco archivos), d3 (SQL y M01; dos archivos de pruebas). Motivo y consulta quedan en d4/d5.

Preparación d1: d04c654b y 1cb4fe11. Sólo fixtures: 168/168 de empresa y 14/14 focales de autoridad con solapamiento, ESLint sin errores; no se suman. La aplicación no cambió y conserva los gates del build YxmcDjR4U7B1mnXwUbBDk de AF-05.

RED unitario observado: config-history.test.ts cambió la expectativa de auditoría fallida a HTTP 500 y datos revertidos; **13 pasan / 1 falla**, exit 1, al recibir **200**. Es salida observada, no log crudo conservado.

RED integrado sobre **YxmcDjR4U7B1mnXwUbBDk**: trigger de rechazo de INSERT de historial, sólo en base efímera del fixture. Next/Better Auth/Neon reales devolvieron **200** y SQL mostró managerAuthLimitCents=333333, tope=123456 y **0 filas de auditoría**: [log](af05-atomic-red.log), [resultado exit 1](af05-atomic-red-result.json), [limpieza cerrada](af05-atomic-red-cleanup.json). La prueba falla por expectativa 500, no por un timeout. El trigger se retira en finally y la base/rol se eliminan. Los valores son sintéticos, no políticas recomendadas.

## Corrección acotada d2

PUT conserva el guard de perfil persistido y las validaciones previas. Abre una transacción, bloquea la fila de empresa con SELECT FOR UPDATE, lee configuración/tope anteriores dentro de esa misma transacción, valida pares efectivos, actualiza ambos datos y escribe el historial con el mismo executor. Un error de historial se propaga y provoca rollback; se elimina la captura best-effort. El bloqueo también existe cuando todavía no hay fila de configuración.

El servicio admite executor explícito para lectura/escritura dentro de la transacción. Esa vía evita caché y delega su invalidación al caller después del commit. La llamada existente sin executor conserva su comportamiento. La invalidación de Next ocurre tras commit y se omite si hay rollback; no forma parte de la transacción PostgreSQL.

performedAt usa clock_timestamp() de PostgreSQL en el INSERT: refleja la escritura tras esperar el bloqueo, no el inicio anterior de la transacción. Actor y empresa siguen saliendo de la sesión. No se añaden columnas, migraciones operativas ni reglas fiscales/laborales.

## Pruebas d3

config-atomicity.test.ts ejecuta el PUT y el servicio reales sobre PGlite, con sólo autenticación, resolución laboral y caché simuladas. Tres tablas con columnas/tipos derivados del ORM, clave primaria para el upsert y triggers/constraints sintéticos. No representa RLS ni concurrencia nativa de Neon. Cinco casos:

1. Confirmación conjunta de configuración/tope/historial, actor/valores/fecha e idempotencia.
2. Fallo del INSERT de auditoría revierte creación de configuración y tope; sin invalidación; retirada del trigger permite reintento limpio.
3. El mismo fallo conserva una configuración e historial ya existentes.
4. Fallo del upsert por CHECK revierte el tope modificado antes; sin invalidación ni historial.
5. Compatibilidad de invalidación de los callers del servicio sin executor.

Regresión aislada completa: **13 archivos / 173 pruebas, exit 0** (168 anteriores + 5 nuevas), comando `node node_modules/vitest/vitest.mjs run --configLoader bundle tests/unit/company/ --maxWorkers=1 --pool=threads`: [resultado](af05-atomic-unit-green-result.json), [log](af05-atomic-unit-green.log). Vitest carga las fuentes; no usa el build de Next presente al ejecutar, por lo que ese ID incidental se omite en el resumen de unidad. Las corridas focales se solapan y no se suman.

M01 añade fallo real de auditoría con SQL de configuración/tope/logs, consulta posterior conservada y reintento al retirar el trigger. Dos solicitudes de guardado se despachan en paralelo y el historial debe encadenar anterior→nuevo, coincidir con el valor final y conservar fechas ordenadas. No es una barrera forzada de contención ni una prueba de carga. Restaura el límite anterior para conservar la regresión GERENTE/FINANZAS/EMPLEADO y empresa B.

ESLint de ruta, servicio, cinco archivos unitarios y M01: exit 0, siete advertencias previas de variables desestructuradas sin uso; ninguna nueva. No se limpian archivos ajenos.

## Versión, gates y límites

Checkout .worktrees/af04-validation, detached 9f37edec más las fuentes seleccionadas de AF-04/05 y este incremento. Se mantienen los dos soportes preexistentes declarados en AF-05: helper Next con env y cast number[] del test de comunicaciones. Archivos de entorno ignorados y dependencias instaladas enlazadas. No acredita el resto del árbol local ni un despliegue.

Build **eL-90phhdyc33N_hXEOGc**, `node --max-old-space-size=6144 node_modules/next/dist/bin/next build`, **exit 0** nativo: [resultado](af05-atomic-build-green-result.json), [log](af05-atomic-build-green.log). Tipos independientes, `node --max-old-space-size=6144 node_modules/typescript/bin/tsc --noEmit --incremental false`, **exit 0**: [resultado](af05-atomic-types-green-result.json), [log sin diagnósticos](af05-atomic-types-green.log). Se ejecutan sin navegador simultáneo por la presión de memoria observada en el incremento anterior.

La primera corrida nueva falló por **ENOTFOUND** del endpoint de TEST y no llegó a completar M01: [log saneado](af05-atomic-runtime-failure.log), [resultado](af05-atomic-runtime-failure-result.json). La limpieza tampoco conectó y dejó [base/rol pendientes](af05-atomic-runtime-failure-state.json). No se usó esa corrida como aceptación. Recuperación posterior con `node --use-system-ca .tmp/af05-atomic-recover.cjs`: sólo los dos nombres UUID registrados, endpoint aislado distinto del operativo y propiedad comprobada antes del DROP. Un chequeo local inicialmente demasiado estricto rechazó la membresía ADMIN que PostgreSQL da al creador del rol ([diagnóstico](af05-atomic-runtime-recovery-failure.json)); se comprobó que no había privilegios elevados, roles heredados ni otros destinatarios antes de terminar la limpieza. [Recuperación final](af05-atomic-runtime-recovery.json): base/rol eliminados, closed=true. Ningún cliente del origen fue terminado ni se usó DROP OWNED.

M01 repetido sobre el mismo build, `node --use-system-ca node_modules/@playwright/test/cli.js test tests/e2e/faltantes-m01.spec.ts --config=playwright.faltantes.config.ts --project=chromium --workers=1 --max-failures=1`, **2/2, exit 0** nativo: [resultado](af05-atomic-e2e-green-result.json), [log](af05-atomic-e2e-green.log), [limpieza cerrada](af05-atomic-e2e-green-cleanup.json). El fallo inyectado devuelve **500** con configuración/tope/logs intactos, la consulta conserva el valor anterior y la retirada del trigger permite el guardado. Dos solicitudes paralelas producen una cadena anterior→nuevo con fechas ordenadas y valor final coincidente; se restaura el límite. La regresión FINANZAS sigue 403/403 y empresa B mantiene aislamiento. No se suman intentos repetidos.

[Manifest](af05-atomic-source-manifest.json): doce archivos seleccionados, incluidos seis de aplicación, idénticos entre ambas copias antes del build y al cerrar los gates. Logs normalizados sin ANSI/espacios finales; cabeceras de autenticación redactadas cuando aparecen. Metadatos conservan comandos, fechas y códigos nativos, sin URIs de conexión.

Inventario: sólo campos de revisión de **01.05/01.06**, ambas parciales; comparación con copia previa acredita **239 IDs únicos, quince columnas históricas idénticas y cero cambios operativos**. Las 214 aceptaciones históricas del mapa se conservan. VDOC: `node node_modules/tsx/dist/cli.mjs scripts/validate-faltantes.ts`, exit 0, **239 filas / 86 tareas / 128 hijos / 214 aceptados / 0 errores**; `node node_modules/vitest/vitest.mjs run --configLoader bundle tests/unit/faltantes-traceability.test.ts --maxWorkers=1 --pool=threads`, exit 0, **11/11**. `git diff --check`, exit 0. No se repiten gates de aplicación por estos cambios documentales.

La garantía cubre este PUT y sus tres escrituras. Los callers legados del servicio sin executor no adoptan automáticamente la auditoría ni el bloqueo. No audita nombre/RFC o cambios de sucursal, no añade motivo y no unifica el endpoint de workflows/incidencias con este historial. 01.06, AF-05.d4/d5, padre AF-05, RC-18/RC-19 y puerta final continúan abiertos; cero aceptaciones operativas nuevas.
