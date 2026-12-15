# AF-05.e4b2c — Motivo explícito en configuración IMSS

Incremento técnico aislado verificado, fecha local 2026-12-15; aplicación/pruebas **cfacb6a0**. No representa cierre de AF-05/01.06. Base: [fixtures](AF-05-imss-fixtures.md), f27a1d46. Cinco archivos registrados antes de modificar: servicio IMSS, ruta config, formulario, prueba SQL y M01. Otros escritores y lector IMSS permanecen abiertos.

## Contrato

Se reutiliza configChangeReasonSchema, usado por la edición de sucursales: string con trim, entre 4 y 1000 caracteres Unicode. El servicio valida antes de abrir la transacción, incluso para no-op; cada evento nuevo guarda el motivo normalizado junto con actor y antes/después. No se rellenan motivos de eventos antiguos. La misma transacción conserva locks y rollback de sucursales/historial de e4b1.

PATCH valida el motivo y rechaza claves desconocidas tanto en body como en cada branchUpdate; la identidad procede de la guardia existente. La denegación de roles/perfiles sigue siendo anterior al parseo, por lo que una solicitud de FINANZAS sin motivo continúa siendo 403, sin escritura.

El formulario captura motivo por sucursal, con etiqueta, ayuda y validación compartida, y permite guardar sólo con cambio de registro y motivo válido. Conserva ambos valores ante error; al guardar limpia el motivo, actualiza los datos y anuncia el resultado. Textarea y botón permiten recorrido con teclado. No se introduce una política normativa ni un motivo predeterminado para el usuario.

## Reproducción

SQL RED: **14 fallan / 6 pasan (20), exit 1**; el servicio acepta motivos ausentes, nulos, no string, blancos, cortos y demasiado largos, y sus eventos carecen de motivo, incluidas fronteras Unicode. [Log](af05-imss-reason-unit-red.log), [resultado](af05-imss-reason-unit-red-result.json).

M01 RED sobre build **aOCFD2wLwbwmMWC8OewvA**: petición sin motivo recibe **200** en lugar de 400. [Log](af05-imss-reason-e2e-red.log), [resultado con limpieza cerrada](af05-imss-reason-e2e-red-result.json), [snapshot RED](af05-imss-reason-red-source-manifest.json). La reproducción se detiene en ese primer rechazo esperado; no acredita UI ni los restantes cuerpos inválidos. La ruta de navegación del test se corrige a /configuracion antes del GREEN y se registra como revisión de prueba excluida; no altera el RED, que ocurre antes de navegar.

## Aislamiento y estado

El candidato mantiene 66 fuentes congeladas. Se preserva el esquema monolítico del candidato anterior, con comparación AST de tablas protegidas y declaraciones que no son tablas. Una importación contable adicional, legalEntities desde schema/core, se revisa y permite explícitamente. schema/core.ts también cambió de forma concurrente: añade legalEntities y branches.legalEntityId nullable con FK/índice. El candidato conserva su proyección previa; ambos hashes (raíz revisada y candidato) quedan fijados. Esta excepción no afirma equivalencia de ese campo/FK ni certifica su integración contable; cambios posteriores exigen nueva revisión. No se copian esos cambios ni se instalan sus migraciones en el fixture IMSS.

Checkout .worktrees/af04-validation, detached 9f37edec más overlays seleccionados de los incrementos previos y este cambio. Permanecen los dos soportes de prueba declarados en [atomicidad](AF-05-imss-atomicity.md): helper Next/entorno y cast de comunicaciones, fuera de commits de aplicación propios. El commit f27a1d46 identifica el punto de continuación del trabajo seleccionado, no una copia íntegra del árbol compartido.

Regresión focal de empresa más LEG-01 y dos archivos RBAC: **399/399 en 26 archivos, exit 0**, 14:37:20–14:40:20 UTC. Tipos independientes: **exit 0, sin diagnósticos**, 15:02:54–15:08:54 UTC. Build **exit 0**, 15:18:31–15:26:12 UTC, **rVr9xtcCnwZfsAbxfR9-u**. Integración PostgreSQL repetida sobre el contrato final: **13/13, exit 0**, 15:30:01–15:30:46 UTC, base/rol generados eliminados. ESLint de los cinco archivos después de la revisión de captura: **exit 0, sin advertencias**, 15:31:01–15:31:19 UTC. No se afirma suite global del repositorio.

M01 final: **6/6, exit 0**, 15:31:26–15:34:23 UTC, mismo build, base/rol generados eliminados. Diez cuerpos inválidos (incluido JSON roto) producen 400 y conservan fila/eventos; FINANZAS sigue en 403 sin cambios. El formulario mantiene registro y motivo tras fallo real del historial, permite reintento con teclado y guarda actor/antes/después/motivo; repetir el valor no añade eventos. Las pruebas de rollback multirama y concurrencia entre canales siguen pasando. Sin desbordamiento de formulario/main a 320, 768, 1024 y 1440 px. Se inspeccionan las [capturas del formulario a 320 px](af05-imss-reason-320.png) y [1440 px](af05-imss-reason-1440.png): campos, etiqueta, ayuda y botón completos.

Evidencia: [399 unitarias](af05-imss-reason-unit-green.log), [13 integraciones](af05-imss-reason-integration-green.log), [lint](af05-imss-reason-lint-green.log), [tipos](af05-imss-reason-types-green.log), [build](af05-imss-reason-build-green.log), [M01](af05-imss-reason-e2e-green.log), [resultados/tiempos/limpieza](af05-imss-reason-green-results.json) y [manifest/revisiones de prueba](af05-imss-reason-source-manifest.json). Collector exige códigos/conteos, build nuevo común, snapshot de aplicación idéntico al chequeado por tipos, revisiones de tests excluidos declaradas, 66 hashes y ambas limpiezas cerradas.

M01 previo a corregir capturas pasó **6/6, exit 0**, 15:26:37–15:29:48 UTC, mismo build y limpieza cerrada. Sin embargo, la imagen móvil mostraba el encabezado/KPIs sin el formulario. Se corrige exclusivamente la captura del test (form.screenshot), se conserva el resultado previo ignorado y se repite M01. La revisión se registra en el manifest; tests/**/* está excluido de TypeScript y no cambia fuente de aplicación. Los 399 casos unitarios y trece integraciones no dependen de ese archivo de navegador, por lo que no se repiten; sí se ejecuta de nuevo lint y M01.

El primer intento de build falla por el entorno del ejecutor: el worker de Next rechaza --use-system-ca dentro de NODE_OPTIONS. No genera BUILD_ID; la primera versión del ejecutor también falla al intentar leerlo, por lo que ese intento no tiene un resultado estructurado válido. Se conserva el log ignorado como af05-imss-reason-build-env-failure.log, se limita esa opción a los procesos de prueba que la requieren y se hace tolerante la captura de BUILD_ID cuando un build falla. No cambia la aplicación ni se repiten tipos/unitarias por corregir el ejecutor; el build efectivo debe volver a pasar.

El intento siguiente, 15:10:04–15:13:50 UTC, termina con exit 1 al conectar con Google Fonts para Geist/Geist Mono; BUILD_ID es null. Su log se conserva como af05-imss-reason-build-font-failure.log. Se solicita y ejecuta la repetición fuera del sandbox para esa descarga necesaria. Ese fallo de conectividad no se contabiliza como build aprobado ni justifica cambiar la tipografía del producto.

Inventario: sólo cuatro campos de revisión de 01.06 actualizados; 239 IDs únicos, quince columnas históricas y otras 238 filas conservadas, cero cambios operativos. VDOC **exit 0, cero errores** (239/86/128/214); trazabilidad **11/11, exit 0**. Se conserva 01.06 parcial: quedan e4b2d, e4c–f, e5 y puertas operativas/RC-18/RC-19.
