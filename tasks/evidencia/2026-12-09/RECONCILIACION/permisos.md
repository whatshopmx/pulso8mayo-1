# RC-09 — Revalidación de permisos funcionales

Actualización: 2026-12-12. Base documental inicial `c6944e09`; aplicación actual `3a2c2ac7` + árbol compartido. **RC-09.a–e completados técnicamente en entorno aislado.** Ninguna aceptación operativa ni fila 19.* se promueve; su revisión individual corresponde a AF-01/02/03.

## RC-09.a — Contrato y cobertura actuales

Comando nuevo: `pnpm.cmd run test:unit tests/unit/security/functional-profiles-policy.test.ts tests/unit/security/functional-profiles-enforcement.test.ts tests/unit/security/functional-route-coverage.test.ts --maxWorkers=1 --pool=threads`.

Resultado: exit 0, **3 archivos / 17 pruebas**, 2.42 s. Política de FINANZAS/COMPRAS/RH, aplicación de perfil persistido y ratchet del inventario actual pasan sus aserciones. Este resultado es V1; no reemplaza sesiones reales, autorización de cada acción ni recorrido UI/API/DB. El total de rutas de la ficha histórica (127) conserva su fecha y no se usa como umbral universal.

Se reutilizan como antecedentes de integración las fichas CF-05.c/d/e/f/corporativos, CF-06 y CF-07, con las versiones y límites registrados en [estado-cf.md](estado-cf.md). Los cambios locales ajenos en sidebar/layout/finanzas no se incorporan en este incremento ni se dan por verificados por pruebas puras.

## Alcance integrado

RC-08 está cerrada. Las sesiones, perfiles inválido/ausente, escrituras/segregación y redacción con datos sintéticos se completaron en RC-09.b/c/d; navegación e inventario se completaron en RC-09.e. No confundir el LOGIN dueño del fixture de auth con solución del runtime operativo.

Verificación documental: `git diff --check` dirigido. Sin cambio de código de aplicación; no se repiten tipos/build por esta ficha. La evidencia integrada se detalla por incremento a continuación.

## RC-09.b — Seis sesiones corporativas reales

RED: faltantes-corporativos con max-failures=1, exit 1; branch_type faltaba en el seed de branches del baseline 0158, antes de autenticar. Base/rol eliminados, closed=true. Se aplica únicamente la migración 0200 al database desechable de este spec, como en el smoke RC-08; la tabla auxiliar de perfiles conserva su DDL explícito. [Log RED](rc09-fixture-red.log).

GREEN: `node --use-system-ca node_modules/@playwright/test/cli.js test tests/e2e/faltantes-corporativos.spec.ts --config=playwright.faltantes.config.ts --project=chromium --max-failures=1`: **2/2, exit 0, 1.6 min**, build **7fXEga4V3JHzGHdbGxyXs**, seis actores y dos empresas. [Log](rc09-corporate-green.log), [limpieza](rc09-corporate-cleanup.json).

OWNER/OPERACIONES conservan lecturas corporativas; OWNER de Empresa B no ve empleados de A ni obtiene su empleado por ID. FINANZAS tiene sus lecturas y recibe 403 en Compras/RH; COMPRAS tiene proveedores/recepción/cost-centers y recibe 403 en Finanzas/RH; RH tiene personal/leave/overtime y recibe 403 en Finanzas/Compras. Las URLs directas ajenas muestran 403. ADMIN sin fila de perfil sigue siendo OPERACIONES según el contrato existente.

Next, Better Auth, PostgreSQL y los perfiles persistidos son reales; no hay interceptores de HTTP ni usuarios operativos. Proveedores externos deshabilitados, fixture 0158 + 0200 con auth dueño y restricción de endpoint. ESLint del spec exit 0. No acredita todavía perfil inválido, acciones de escritura/segregación ni redacción salarial; se continúan en hijos de RC-09.

## RC-09.c — Perfil persistido inválido y ausencia explícita

Se añade un caso de inyección de perfil INEXISTENTE sólo en el actor/empresa desechables. La sesión real conserva id/companyId/role=ADMIN y expone ese perfil persistido; tres APIs y tres URLs de Finanzas/Compras/RH responden 403. Se restaura el perfil al finalizar y el contexto del navegador se cierra incluso si esa restauración falla. No se modifican permisos ni autenticación de la aplicación.

El caso OPERACIONES comprueba además que la identidad real es ADMIN sin propiedad functionalProfile y conserva el acceso legado previsto; no confunde ausencia con un valor inválido. El caso nuevo aislado pasó 1/1; el spec corporativo completo posterior pasó **3/3, exit 0, 2.3 min** con el mismo build, más ESLint exit 0. [Log completo](rc09-identity-green.log), [limpieza](rc09-identity-cleanup.json). Los datos corruptos se inyectan en la tabla auxiliar del fixture: no se afirma que la escritura normal de producción los acepte.

## RC-09.d — Escrituras, segregación y protección salarial

Incremento `cbd65cb4`, sin cambio de aplicación. Comando: `node --use-system-ca node_modules/@playwright/test/cli.js test tests/e2e/faltantes-finanzas-profile.spec.ts tests/e2e/faltantes-compras-profile.spec.ts tests/e2e/faltantes-rh-profile.spec.ts --config=playwright.faltantes.config.ts --project=chromium --workers=1 --max-failures=1`. **9/9, exit 0, 3.7 min**; ESLint focal exit 0. [Log GREEN](rc09-writes-green.log), [última limpieza](rc09-writes-green-cleanup.json).

Los tres fixtures añaden 0200 a sus bases 0158 desechables. Compras necesitó además 0197 (shelf_sort_order) y 0188 (cantidades numeric), ambas revisadas antes de aplicarlas únicamente en su copia. Primer RED: seed de inventory_items sin shelf_sort_order; [limpieza](rc09-writes-red-cleanup.json). Segundo RED: POST de OC 500 por integer frente a 10.0000; [log real](rc09-writes-api-red.log), [limpieza](rc09-writes-api-red-cleanup.json). No se cambia el baseline global ni se afirma cobertura de todas las migraciones posteriores.

FINANZAS captura presupuesto, lo ve tras recarga y respeta empresa/sucursal; COMPRAS/RH no leen ni sobrescriben ese presupuesto con cabeceras falsificadas. COMPRAS crea una OC DRAFT visible en UI y SQL, no puede autoaprobarla ni acceder a presupuestos; FINANZAS/RH no crean ni editan esa OC. El caso verifica lectura de FINANZAS y denegación de aprobación a COMPRAS/RH, no una aprobación positiva de FINANZAS. RH ve salario y persiste puesto; FINANZAS/COMPRAS reciben 403 sin salario/CURP ajenos y conservan autoservicio propio. Los tres dominios comprueban aislamiento de Empresa B.

Next/Better Auth/API/PostgreSQL reales, datos sintéticos y proveedores externos apagados. El build compartido sigue siendo 7fXEga4V3JHzGHdbGxyXs; estas modificaciones sólo ajustan fixtures de prueba. El archivo de limpieza compartido conserva el último fixture RH (closed=true, base/rol eliminados), no tres registros independientes. Cada fixture usa finally para cerrar Next y su base. No acredita RLS con credenciales operativas ni pagos reales.

## RC-09.e — Navegación e inventario final

Comando: `node --use-system-ca node_modules/@playwright/test/cli.js test tests/e2e/faltantes-functional-navigation.spec.ts --config=playwright.faltantes.config.ts --project=chromium --workers=1 --max-failures=1`. **3/3, exit 0, 1.6 min**, más ESLint exit 0. [Log final](rc09-navigation-green.log), [limpieza](rc09-navigation-cleanup.json). FINANZAS/COMPRAS/RH ven enlaces propios y no ajenos, en escritorio 1280×800 y móvil 390×844; sus URLs directas permitidas dan 200 y las prohibidas 403. El fixture usa 0158 + 0200 + 0197. Una corrida anterior 3/3 mostró consultas auxiliares de productos con columna ausente y timeouts transitorios; no se usa como resultado final. Tras añadir 0197 y repetir, el log final no presenta esos errores de columna ni INTERNAL_SERVER_ERROR.

El test de cobertura mantiene sus aserciones y emite el inventario actual por stdout: **FINANZAS 84 (29 explícitas, 55 ABAC), COMPRAS 14 (14 explícitas), RH 34 (25 explícitas, 9 ABAC)**. Total **132 = 68 explícitas + 64 ABAC**, legacy=0. [Datos](rc09-route-counts.json), incremento `e19ae203`. La clasificación es textual sobre DOMAIN_ROOTS y no demuestra la autorización de cada método HTTP ni rutas fuera de esos directorios. Se comprobaron 17/17 unitarias de política/enforcement/cobertura; la ejecución posterior del mismo archivo de cobertura (2/2) sólo expone la salida y no se suma como casos distintos.

## Cierre RC-09 y checkpoint CP-3

Conjunto actual: **15 casos E2E distintos** (corporativos 3, escrituras 9, navegación 3), todos con sesiones/API/DB reales; **17 pruebas unitarias** focales. No se suman corridas repetidas. No hay cambio de aplicación desde RC-08: las 11 huellas registradas en rc08-final-tree.json coinciden y el BUILD_ID sigue siendo 7fXEga4V3JHzGHdbGxyXs. Se reutilizan suite global, tipos y build aprobados en [RC-08](rc08-final.md); no se repiten por cambios de tests/documentación.

CP-3 revisa RC-07–09 y sus límites: diagnóstico operativo local sigue encontrando dueño/BYPASSRLS, el proceso desplegado no está identificado y su corrección sigue en RC-18. `pnpm.cmd exec tsx scripts/validate-faltantes.ts`: exit 0, 239 filas, 86 tareas, 128 hijos, 214 registros documentales aceptados, 0 errores. `pnpm.cmd run test:unit tests/unit/faltantes-traceability.test.ts --maxWorkers=1 --pool=threads`: exit 0, 11/11. La revisión por fila comienza en AF-01; no se cambia inventario ni se acepta operación por este cierre.
