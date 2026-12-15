# AF-05.e4b2b — Fixtures IMSS con identidad y motivo explícitos

Fecha local 2026-12-15. Continuación de [autorización funcional](AF-05-imss-access.md); pruebas en **57d80352**, sin modificar la aplicación. Separa b1 (un archivo de integración) y b2 (dos archivos unitarios) antes del contrato de motivo de e4b2c. AF-05/01.06 conservan estado parcial; motivo obligatorio y lector siguen pendientes.

## Reproducción y corrección

El fixture de integración tenía una sesión sin companyId y actor `imss-config-tester` ajeno a la semilla. El guard canónico devuelve 403 antes de ejecutar sus comprobaciones de negocio: RED **11 fallan / 2 pasan**, trece casos efectivos, exit 1. [Salida RED](af05-imss-fixtures-red.log). La sesión corregida usa empresa y administrador sembrados; employeeProfiles.createdBy e historial esperan ese actor existente. No se relaja el guard ni se simula el servicio o la persistencia.

Los PATCH IMSS de negocio incluyen un motivo de prueba. Las escrituras de sucursal incluyen motivo y, al crear, requestId UUID nuevo. Esos campos satisfacen los contratos vigentes de sucursal; IMSS todavía descarta reason hasta e4b2c. No se presenta este cambio de fixture como exigencia o persistencia del motivo IMSS.

La prueba SQL conserva sus siete casos de atomicidad, rollback de historial/segunda sucursal, reintento, no-op, concurrencia, ámbito y validación. Un helper local añade un motivo explícito a los casos de negocio; la validación de motivo faltante/inválido se añadirá sin ese helper en c. Las veinte pruebas de autorización conservan perfiles persistidos, rechazos, actor/empresa/alcance exactos y cabeceras/query de otra empresa. El caso corporativo positivo envía un body válido y compara los campos de negocio pertinentes; ya no exige que una API futura acepte metadata de identidad desconocida. El rechazo de metadata mediante contrato estricto se comprobará en c.

## Evidencia y límites de validación

Integración sobre PostgreSQL real con base nueva desde baseline 0158, sin clonar datos de la fuente TEST. Sólo se instala compatibilidad de la proyección de sucursales 0200, columnas de configuración operativa y tabla de perfiles funcionales en esa base generada. Se reutiliza el helper seguro de M01; el proceso hijo recibe la URI por entorno, nunca por argumento o evidencia. Ambos intentos de red previos a las pruebas fallaron al verificar certificados y no se cuentan como RED funcional; su limpieza quedó cerrada. La ejecución efectiva propaga el almacén de certificados del sistema a los hijos sin desactivar su verificación.

Las pruebas se ejecutan en .worktrees/af04-validation con overlays seleccionados. [Manifest](af05-imss-fixtures-source-manifest.json): 64 hashes, tres archivos de prueba modificados, fuentes de aplicación idénticas al candidato aceptado de e4b2a. Se conserva la excepción de esquema contable concurrente revisada por AST; no se atribuye validación al árbol compartido completo. tsconfig.json excluye tests/**/*, por lo que se heredan los resultados independientes de tipos/build de a, build **aOCFD2wLwbwmMWC8OewvA**, sin repetir compilación por cambios de fixture.

El [resultado consolidado](af05-imss-fixtures-results.json) registra tiempos, códigos y limpieza de ambas bases/roles generados. [Integración GREEN](af05-imss-fixtures-green.log): **13/13, exit 0**, 14:19:36–14:20:29 UTC. [Regresión unitaria](af05-imss-fixtures-unit.log): **386/386 en 26 archivos, exit 0**, 14:20:47–14:23:49 UTC. [ESLint](af05-imss-fixtures-lint.log) de los tres archivos: **exit 0, sin advertencias**, 14:24:05–14:24:37 UTC. Collector verifica conteos, códigos de salida, limpieza y 64 hashes antes de incorporar evidencia. No se declara certificación operativa ni cierre del consolidado.
