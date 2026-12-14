# AF-05.d4–d5 — Motivo explícito e historial de configuración

Inicio y cierre local 2026-12-13 (logs UTC hasta 2026-12-14). Base 720d0055. Responsable CF-08. Incremento técnico validado; sin aceptación operativa ni migración aplicada en operación.

## División y contrato

Antes de implementar se divide en d4a (modelo/candidata/baseline/contrato/prueba SQL; cinco archivos), d4b (cinco fixtures de empresa y fixture laboral en paso separado), d4c (PUT, dos formularios y pruebas; máximo cinco por corrección), d5a (consulta, prueba SQL, componente y página; cuatro archivos) y d5b (M01 ampliado).

La candidata **0202_config_change_log_reason.sql** añade reason nullable y constraint de 4–1000 caracteres sin espacios extremos. No actualiza registros anteriores: NULL representa motivo no registrado. Es idempotente. El contrato API/cliente recorta espacios y cuenta caracteres Unicode como PostgreSQL, sin confundir pares sustitutos con dos caracteres. Prueba SQL inicial **21/21**, con NULL histórico, reaplicación, límites, espacios e Unicode. Se agrega al baseline de TEST para compatibilidad del ORM. **Journal permanece en 0190**; no se encadenan/aplican 0191–0201 ni se ejecuta db:push/db:migrate.

Dependencia para despliegue futuro: reconciliar e incorporar la candidata al proceso de migración autorizado y disponer de la columna antes de desplegar el ORM que la selecciona. Este incremento no declara compatibilidad del código nuevo con una base operativa que todavía carezca de reason. La adición nullable sí fue probada con la aplicación anterior en el RED aislado.

PUT exige reason válido con al menos un campo de configuración; validación antes de la transacción. El motivo es metadata de cada cambio real, no una columna de tenant_operating_config ni un campo de diff. El reintento sin cambios de valores no genera registros por cambiar sólo el texto del motivo. Conserva [atomicidad, bloqueo por empresa y caché posterior al commit](AF-05-atomic.md). Los escritores legados de la tabla pueden conservar reason=NULL; este incremento no les inventa motivos ni adopta automáticamente el nuevo contrato.

Los dos formularios existentes capturan el motivo, enfocan el campo ante error y lo conservan en fallos de guardado; lo limpian tras éxito. La tarjeta laboral mantiene sus validaciones existentes, sin cambiar reglas legales. Su confirmación dice «Política laboral guardada»: un guardado sin cambios no promete un nuevo evento de auditoría. Se alinea una ayuda heredada de 11 px al paso text-xs de 12 px definido por DESIGN.md.

## Consulta autorizada

GET /api/company/operating-config/history usa requireTenantAuth y settings:read sobre el perfil persistido. La empresa siempre procede de la sesión. Sólo consulta campos del modelo operativo/cortesías; excluye otros dominios de config_change_logs, incluidas políticas de consumo de recetas. Límite 1–100 validado, default 50; orden por fecha/id descendentes. No pagina ni exporta el historial completo.

Devuelve actor registrado, nombre disponible de la empresa actual, campo, antes/después, fecha y motivo. El join de nombres también limita empresa, sin emails ni PII de autores ajenos. El ID inmutable del actor en un registro propio se conserva aunque su nombre no esté disponible; no se reconstruye una identidad histórica inexistente. La UI muestra «Usuario no disponible» y «Sin motivo registrado» cuando corresponde.

El componente consulta los últimos 50 cambios con carga, vacío, error/reintento y actualización tras guardar desde cualquiera de las dos tarjetas. Traduce campos y montos, presenta antes/después y texto plano del motivo con ajuste de línea. Se añade acceso «Historial» al índice de la página. Los textos no se interpretan como HTML.

## RED, pruebas y versión

RED unitario de motivo: config-atomicity pasó de cinco casos a quince; antes de cambiar el PUT, **9 fallan / 6 pasan**, exit 1 (ocho razones inválidas aceptadas con 200 y un motivo válido no persistido). Salida observada, no log crudo conservado.

RED integrado sobre **eL-90phhdyc33N_hXEOGc**, con candidata aditiva sólo en base efímera: el guardado sin motivo devuelve **200** frente a 400 esperado. [Log](af05-reason-red.log), [resultado](af05-reason-red-result.json), [limpieza cerrada](af05-reason-red-cleanup.json). No se interpreta una ruta inexistente de historial como aceptación. La corrida falla antes de comprobar esa ruta.

Regresión aislada completa: **17 archivos / 239 pruebas, exit 0**, comando `node node_modules/vitest/vitest.mjs run --configLoader bundle tests/unit/company/ tests/unit/labor/leg01-labor-overrides.test.ts tests/unit/rbac/misc-api-guards.test.ts --maxWorkers=1 --pool=threads`. Incluye 220 de empresa y 19 auxiliares, con SQL real PGlite para persistencia/rollback/motivo y consulta acotada/PII/límite/error-recuperación. Se actualizaron mocks laborales heredados a la frontera de autenticación y transacción actuales, sin verificar ni cambiar vigencia normativa de sus datos simulados. Las corridas parciales se solapan y no se suman; los 239 casos no son los 239 requisitos del inventario.

ESLint seleccionado exit 0, una advertencia preexistente _c sin uso en la ruta. La advertencia nueva del cleanup de un ref se resolvió con invalidación explícita de solicitudes pendientes; no se suprimieron reglas.

Checkout **.worktrees/af04-validation** (base 9f37edec más incrementos seleccionados), dependencias enlazadas y env ignorados. Se mantienen los dos soportes preexistentes documentados en AF-05-atomic: helper Next con env y cast number[] de comunicaciones, sin incorporarlos a commits propios. Manifest de veinte archivos congelado antes del build; sólo se revisa después un selector de M01, sin cambios de aplicación. No acredita el resto del árbol local ni un despliegue.

Build **-iY-o3VCXVYeSpq8kYqvY**, `node --max-old-space-size=6144 node_modules/next/dist/bin/next build`, exit 0 nativo, incluida comprobación de tipos: [resultado](af05-reason-build-green-result.json), [log](af05-reason-build-green.log). Tipos independientes `node --max-old-space-size=6144 node_modules/typescript/bin/tsc --noEmit --incremental false`, exit 0: [resultado](af05-reason-types-green-result.json), [log sin diagnósticos](af05-reason-types-green.log). Navegador y tipos se ejecutan secuencialmente. Regresión unitaria: [resultado](af05-reason-unit-green-result.json), [log](af05-reason-unit-green.log); Vitest usa fuentes, sin atribuirle un BUILD_ID.

El primer M01 nuevo obtiene 2/3 y exit 1: el selector exacto busca «Sin motivo registrado», pero el párrafo visible contiene «Motivo: Sin motivo registrado». El snapshot confirma el registro NULL presente. [Log](af05-reason-selector-failure.log), [resultado](af05-reason-selector-failure-result.json) y [limpieza cerrada](af05-reason-selector-failure-cleanup.json). Se corrige sólo el selector, conservando la misma aplicación compilada; no se acepta ni se suma esta corrida.

M01 final **3/3, exit 0**, sobre el mismo build, con `node --use-system-ca node_modules/@playwright/test/cli.js test tests/e2e/faltantes-m01.spec.ts --config=playwright.faltantes.config.ts --project=chromium --workers=1 --max-failures=1`. Conserva rollback/reintento/solicitudes paralelas y añade motivo persistido desde ambos formularios, histórico NULL, permisos/empresa ajena, texto seguro y recuperación del historial. El fallo 503 de la UI se simula y se identifica como tal; sus lecturas positivas y el resto de la integración usan sesión/API/PostgreSQL reales. Fixture final closed=true, databaseCreated=false y roleCreated=false.

M01: [resultado](af05-reason-e2e-green-result.json), [log](af05-reason-e2e-green.log), [limpieza](af05-reason-e2e-green-cleanup.json). [Manifest final](af05-reason-source-manifest.json): veinte archivos idénticos entre workspace y checkout; revisión posterior al build limitada al selector de prueba descrito. Logs normalizados sin ANSI/espacios finales; cabeceras de autenticación redactadas cuando aparecen. Metadatos conservan comandos, fechas y códigos nativos, sin URIs de conexión.

Cuatro anchos probados: 320, 768, 1024 y 1440 px, sin desbordamiento interno del historial. Inspección visual de capturas [320 px](af05-history-320.png) y [1440 px](af05-history-1440.png): tarjetas legibles, valores y motivos ajustados en móvil; columnas antes/después en escritorio. El texto con etiquetas script permanece visible como texto plano, sin ejecutar el marcador. No es una auditoría visual de toda la aplicación.

Commits de aplicación/pruebas: c5bccec3 (contrato/SQL), 2b038bb9 y be8fff8e (fixtures), 713162d4 (motivo API/formularios), 94929e6b (consulta/UI) y c1558c54 (M01).

Inventario: sólo los cuatro campos de revisión de 01.05/01.06, ambas parciales; comparación con copia previa acredita 239 IDs únicos, quince columnas históricas idénticas y cero cambios operativos. Las 214 aceptaciones históricas del mapa se conservan.

VDOC final `node node_modules/tsx/dist/cli.mjs scripts/validate-faltantes.ts`, exit 0: 239 filas / 86 tareas / 128 hijos / 214 aceptados / 0 errores. Trazabilidad `node node_modules/vitest/vitest.mjs run --configLoader bundle tests/unit/faltantes-traceability.test.ts --maxWorkers=1 --pool=threads`, exit 0, 11/11. `git diff --check`, exit 0. Escaneo de artefactos nuevos sin coincidencias de URIs de conexión ni credenciales. Estos gates documentales no añaden aceptación operativa y no requieren repetir las pruebas de aplicación ya aprobadas.

Alcance: motivo y consulta reciente de este PUT. AF-05.d4/d5 y el incremento d se cierran técnicamente. No unifica los logs de todos los módulos ni audita automáticamente nombre/RFC, sucursales o callers legados. 01.06 y padre AF-05 requieren revisión residual AF-05.e antes de aceptarse globalmente. RC-18/RC-19 y puerta final siguen abiertos; cero aceptaciones operativas nuevas.
