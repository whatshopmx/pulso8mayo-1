# AF-05.e4b2c3 — Contexto SQL del servicio IMSS

Cierre técnico aislado de C3, código y pruebas **85b448dc**, cinco archivos. Continúa [UUID IMSS](AF-05-imss-uuid.md). AF-05 y 01.06 permanecen parciales.

## Reproducción

La lectura anterior ejecutaba empresa, sucursales y conteo de empleados fuera de un contexto SQL transaccional. La escritura abría una transacción sin establecer empresa/actor. En PostgreSQL real, un rol generado NOBYPASSRLS, no superusuario y no propietario no puede ver su propia empresa: getConfig devuelve sucursales vacías y updateConfig responde 404. RED: dos fallan y un control del rol pasa. La prueba de autoridad/callers registra seis fallos y catorce aprobaciones porque la ruta no transmitía el actor a getConfig.

Las políticas se instalan sólo en la base TEST generada: empresas, sucursales, usuarios, perfiles por pertenencia del usuario y auditoría. La inserción de auditoría exige que user_id coincida con el actor del contexto. Las URL se mantienen en variables de entorno privadas; los artefactos guardan únicamente hashes e identificadores de recuperación. El primer intento SQL falló en la semilla (timestamps/limpieza), antes del servicio; no se cuenta como RED de comportamiento. Base y rol de cada intento se eliminaron.

## Corrección

Cinco archivos: servicio IMSS, ruta config, prueba de autoridad, nueva integración RLS y su fixture reproducible. getConfig y updateConfig usan withCompanyContext. La lectura comparte executor con el conteo; la resolución de captura abreviada exige el executor recibido, sin fallback al pool global. La ruta transmite empresa y actor canónicos; la lectura directa conserva actor opcional para callers explícitos sin sesión HTTP. La escritura conserva motivo, UUID canónico, bloqueos, lote e historial atómicos.

Siete casos PostgreSQL focales pasan: rol sin bypass y lecturas sin contexto vacías; A/B con conteos de perfiles y conexión reutilizada; captura A/B, abreviada y no-op con actor de auditoría; lectura que exige actor/sucursal en la política del fixture; destino ajeno/alcance rechazados; rollback/reintento de lote ante fallo de auditoría; y recuperación tras error SQL de conteo. Verifica ajustes locales vacíos después de commit y rollback y el mismo pg_backend_pid con un pool de una conexión. El pool/executor son reales; no se simulan resultados SQL ni transacciones.

## Alcance de la evidencia

El tsconfig del proyecto excluye tests: tipos/build verifican la aplicación y sus dependencias; Vitest y ESLint verifican los archivos de prueba/fixture. Los hashes incluyen ambos conjuntos para identificar el candidato completo, sin ampliar el alcance del comprobador de tipos.

La integración final crea/cierra su propia base y rol mediante el helper de bases desechables ya existente, con rechazo de endpoints operativos y políticas sólo del fixture. No exige variables de credenciales adicionales ni un ejecutor ignorado: usa TEST_DATABASE_URL y la configuración de integración del repositorio. El comando reproducible es `pnpm exec vitest run --config vitest.integration.config.ts --configLoader bundle tests/integration/imss-config-rls.test.ts --maxWorkers=1 --pool=threads` con el almacén de CA requerido por el entorno. La preparación y el cierre tienen plazos propios; los siete casos terminan con exit 0 y recuperación cerrada. El helper existente verifica pertenencia y ausencia final de base/rol en el catálogo.

La primera regresión unitaria después del fix quedó en 438 pasan/1 falla: una expectativa del caso de perfil ajeno todavía omitía el actor añadido a la firma de lectura. Se actualizó la expectativa para exigirlo, sin eliminar el aislamiento. Sólo pruebas/fixture cambian después del primer GREEN SQL; aplicación congelada. El candidato final tiene 74 fuentes y conserva las excepciones de esquema y soportes compartidos declarados en [e4b2d](AF-05-imss-history.md); no certifica el árbol raíz completo. Las pruebas RLS del servicio no acreditan las consultas previas de autenticación/perfil ni todas las políticas del runtime operativo. No se modificaron políticas, migraciones o datos operativos. Los resultados finales siguientes acreditan este incremento técnico; conservan las limitaciones de alcance anteriores.


## Cierre verificado

**439/439 unitarias en 27 archivos**, **13/13 integraciones PostgreSQL previas**, **7/7 RLS autocontenidas** y **M01 8/8**; todos con exit 0. Tipos independientes y build sin errores; lint sin errores ni advertencias. Build **X-ghBJmki1PncAucdApxM**, igual al usado por M01. Los tres fixtures PostgreSQL terminaron con base/rol eliminados. Tipos/build y prueba RLS cotejados contra las mismas 74 fuentes; las revisiones posteriores al primer GREEN SQL afectan sólo pruebas/fixture. M01 conserva las aserciones de UUID/historial y el margen CLI de 600 s por caso heredado de C2.

Evidencia: [unitarias](af05-imss-context-unit-green.log), [integraciones](af05-imss-context-integration-green.log), [RLS](af05-imss-context-postgres-green.log), [M01](af05-imss-context-e2e-green.log), [tipos](af05-imss-context-types-green.log), [build](af05-imss-context-build-green.log), [lint](af05-imss-context-lint-green.log), [resultados/limpieza](af05-imss-context-green-results.json), [74 fuentes](af05-imss-context-source-manifest.json). El collector exige códigos/conteos, marcadores de M01, build nuevo común, hashes y cierre de los tres fixtures.

Inventario: sólo cuatro campos de revisión de 01.06, con otras 238 filas y quince columnas históricas preservadas. VDOC exit 0/cero errores (239/86/128/214); trazabilidad 11/11, exit 0. Se cierra e4b2 técnicamente; AF-05/01.06 conservan otros writers e4c-f, consulta integrada/paginación general e5 y puertas operativas pendientes. Sin despliegue.
