# AF-05.e2 — Auditoría de nombre y RFC de empresa

Inicio y cierre local 2026-12-13 (logs UTC 2026-12-14), base 81eafe31. Responsable CF-08. Incremento técnico validado en aislado, sin aceptación operativa ni despliegue.

## Contrato y división previa

e2a: método aditivo de servicio y prueba SQL (dos archivos). e2c: consulta, prueba SQL, componente reutilizado y página (cuatro). e2b: ruta, formulario, prueba de ruta y M01 (cuatro). e2d verifica M01 y los gates finales, sin contar su archivo dos veces. Los hijos se registran en tasks/todo.md antes de implementar; el orden de commits se precisa antes de guardar la aplicación: a→c→b/d. La consulta aditiva entra antes de exigir el motivo y M01 cambia junto con API/UI para conservar puntos intermedios funcionales.

Se reutiliza config_change_logs: companyId identifica la empresa y los campos exclusivos **company.name/company.taxId** identifican su perfil. Actor desde sesión, motivo recortado de 4–1000 caracteres Unicode, valores anteriores/nuevos y clock_timestamp() al insertar. No mezcla estos eventos con campos operativos ni crea otra tabla/migración; depende de la candidata 0202 nullable ya probada en TEST. Journal permanece 0190. No reconstruye razones ni cambios pasados.

CompanyService.updateProfileWithAudit valida motivo/autor, bloquea la empresa con SELECT FOR UPDATE y ejecuta UPDATE + auditoría en una transacción. Registra sólo nombre/RFC realmente cambiados; un reintento idéntico no duplica eventos ni cambia updatedAt. Fallo al auditar propaga y revierte el perfil. El lock comparte el orden por empresa del PUT de configuración operativa. La prueba PGlite caracteriza cadena de cambios dentro del proceso; la concurrencia HTTP con conexiones PostgreSQL corresponde a M01 final.

El método anterior updateCompany se conserva para caracterización de escritores en e4; no se declara auditado. El nuevo método permite únicamente nombre/RFC y el PUT mantiene esquema estricto: rechaza empresa/actor/plan/canEdit del body y motivo sin campos de negocio. No acredita validez fiscal normativa del RFC.

## UI y lectura

El formulario de empresa exige el motivo con etiqueta/ayuda/error asociados; enfoca el campo inválido, lo conserva ante error y lo limpia tras éxito. El historial se actualiza tras guardar. Nombre/RFC y capability de edición conservan su contrato público.

GET /api/company/history usa los mismos roles y permiso companies:read que GET de empresa. Finanzas/Compras/RH mantienen consulta de datos generales; no adquieren lectura de configuración operativa. Sólo company.name/company.taxId de la empresa de sesión, límite 1–100/default 50, fecha/id descendentes. El join de autor limita también empresa, no devuelve emails ni datos de autores ajenos. No incluye políticas de receta ni parámetros operativos. Una identidad histórica no disponible muestra el placeholder existente; reason=NULL no se inventa.

ConfigHistory se reutiliza con scope company, título y endpoint propios; sus valores por defecto conservan la pantalla operativa. Ofrece carga, vacío, error/reintento y texto plano. Los últimos 50 cambios no constituyen paginación/exportación completa ni unificación de todas las bitácoras; e5 conserva ese alcance pendiente.

## RED y gates

Prueba inicial del método nuevo: 10 fallos porque todavía no existía updateProfileWithAudit; después, 10/10 SQL. Es desarrollo de contrato, no una demostración del comportamiento HTTP anterior.

RED integrado sobre build **-iY-o3VCXVYeSpq8kYqvY**: PUT de empresa sin motivo devuelve 200 frente a 400 requerido. M01 falla en esa aserción antes de consultar la ruta nueva; no se usa un 404 como aceptación. [Log](af05-company-red.log), [resultado](af05-company-red-result.json), [limpieza cerrada](af05-company-red-cleanup.json). Sólo M01 se copió al checkout para esa corrida; aplicación anterior intacta.

Focales 68/68, cuatro archivos: 10 SQL de servicio, 25 de ruta (incluye permisos/mass assignment/motivo), 17 de lectura de empresa y 16 de lectura operativa. Las negativas existentes de datos inválidos se mantienen con motivo válido para no enmascarar sus validaciones. Autenticación se simula en unitarias; consultas y rollback se ejecutan en PGlite real. No se suman corridas solapadas.

Regresión completa aislada: **19 archivos / 275 pruebas, exit 0**, `node node_modules/vitest/vitest.mjs run --configLoader bundle tests/unit/company/ tests/unit/labor/leg01-labor-overrides.test.ts tests/unit/rbac/misc-api-guards.test.ts --maxWorkers=1 --pool=threads`. Incluye 256 de empresa y 19 auxiliares. Vitest usa fuentes; el BUILD_ID anterior del runner no acredita ejecución de build en unitarias y se elimina del artefacto normalizado.

ESLint seleccionado exit 0: dos advertencias preexistentes branches/desc sin uso en CompanyService; ninguna regla suprimida. Página revisada otra vez tras su último cambio, exit 0 sin diagnósticos. M01 revisado de nuevo tras ampliar únicamente sus aserciones, exit 0 sin diagnósticos.

Build **HTWmii4QJVCY0qPDvg-NA**, `node --max-old-space-size=6144 node_modules/next/dist/bin/next build`, exit 0 nativo, incluida comprobación de tipos: [resultado](af05-company-build-green-result.json), [log](af05-company-build-green.log). Tipos independientes `node --max-old-space-size=6144 node_modules/typescript/bin/tsc --noEmit --incremental false`, exit 0: [resultado](af05-company-types-green-result.json), [log vacío sin diagnósticos](af05-company-types-green.log). Navegador y tipos se ejecutan secuencialmente. Después del build sólo se amplía M01 para probar denegación de lectura a Gerente/Empleado y escritura/consulta de empresa B con query que intenta apuntar a A; hashes de aplicación intactos. Se conserva el manifest previo a esa revisión de prueba en el directorio temporal y la revisión se identifica en el manifest final.

M01 final **3/3, exit 0**, `node --use-system-ca node_modules/@playwright/test/cli.js test tests/e2e/faltantes-m01.spec.ts --config=playwright.faltantes.config.ts --project=chromium --workers=1 --max-failures=1`. Prueba 400 sin motivo, foco/error de formulario vacío, preservación del motivo ante 500 por trigger de auditoría y perfil/logs intactos, reintento exitoso, actor/antes/después/motivo en SQL, repetición sin duplicados, dos guardados HTTP paralelos con cadena consistente y restauración del nombre. Conserva los escenarios operativos anteriores.

Lectura integrada: vacío inicial, propietario y Finanzas autorizados por API, Gerente/Empleado 403, body con empresa ajena y motivo válido 400, query ajena sólo cambia/consulta B y deja A intacta. La pantalla de Finanzas continúa 403 según su política preexistente; no se confunde ese bloqueo de página con la capacidad de lectura de la API de datos generales. El 503 de historial es sintético; reintento, lecturas positivas y persistencia usan sesiones/API/PostgreSQL reales.

Cuatro anchos 320/768/1024/1440 sin desbordamiento interno de formulario/historial; capturas de historial [320](af05-company-history-320.png) y [1440](af05-company-history-1440.png) inspeccionadas visualmente: tarjetas y motivos legibles en móvil, antes/después en dos columnas en escritorio. No acredita una auditoría visual de toda la aplicación.

Regresión unitaria: [resultado](af05-company-unit-green-result.json), [log](af05-company-unit-green.log). M01: [resultado](af05-company-e2e-green-result.json), [log](af05-company-e2e-green.log), [limpieza](af05-company-e2e-green-cleanup.json) con closed=true, databaseCreated=false y roleCreated=false. [Manifest final](af05-company-source-manifest.json) acredita 27 fuentes idénticas entre workspace y checkout. Artefactos normalizados sin ANSI/espacios finales y con cabeceras de autenticación redactadas cuando aparecen; resultados conservan fechas/comandos/códigos nativos, sin URIs de conexión.

Commits de aplicación: **ccbffefb** (método/SQL), **8b3934bc** (consulta aditiva/UI) y **d2485cf5** (motivo en API/formulario y pruebas). La página se prepara parcialmente en el índice para separar consulta y captura; las fuentes del workspace y checkout no cambian por ese proceso.

Se reutiliza .worktrees/af04-validation, base detached 9f37edec más fuentes seleccionadas y los dos soportes preexistentes declarados en AF-05.d (helper Next con env y cast number[] de comunicaciones), sin incorporarlos a commits propios. Dependencias enlazadas, env ignorados. Manifest de 27 fuentes congelado antes de los gates. No acredita los cambios ajenos del workspace ni una versión desplegada.

Inventario: cambian sólo los cuatro campos de revisión de 01.06; comparación con snapshot previo confirma 239 IDs únicos, quince columnas históricas idénticas, otros 238 requisitos intactos y cero cambios operativos. Las 214 aceptaciones históricas del mapa se conservan.

VDOC `node node_modules/tsx/dist/cli.mjs scripts/validate-faltantes.ts`, exit 0: 239 filas / 86 tareas / 128 hijos / 214 aceptados / 0 errores. Trazabilidad `node node_modules/vitest/vitest.mjs run --configLoader bundle tests/unit/faltantes-traceability.test.ts --maxWorkers=1 --pool=threads`, exit 0, 11/11. `git diff --check`, exit 0. Escaneo de artefactos nuevos sin coincidencias de URIs de conexión ni credenciales. Son gates documentales, sin aceptación operativa ni repetición de los gates de aplicación por Markdown.

01.06 y padre AF-05 siguen parciales: e3 sucursales, e4 escritores directos y e5 consulta integrada pendientes. RC-18/RC-19 y puerta final abiertos; cero aceptaciones operativas nuevas. La incorporación de candidata 0202 al proceso autorizado de migraciones sigue siendo dependencia de despliegue del ORM; este incremento no cambia el journal ni aplica SQL en operación.
