# RC-08 — Arnés vigente y regresión final

Fecha de cierre: 2026-12-12. Código 3a2c2ac7 + cambios previos del árbol compartido. [Resultados estructurados](rc08-final-gates.json), [hashes de fuentes modificadas](rc08-final-tree.json): cero diferencias antes/después del build y smoke. No se presenta este árbol como checkout limpio ni despliegue operativo.

## Controles completados

| Control | Resultado | Evidencia |
| --- | --- | --- |
| Suite global | 473 archivos; 4383 pasan, 0 fallan, 1 omitida y 1 todo; reporte success=true | [Resumen](rc08-final-unit-summary.json), [log](rc08-final-unit.log) |
| TypeScript | `pnpm.cmd exec tsc --noEmit --incremental false`, exit 0 | [Log sin diagnósticos](rc08-final-types.log); comprobación de tipos de Next también completada |
| Build | Next completo, exit 0, build 7fXEga4V3JHzGHdbGxyXs | [Resultado](rc08-final-build-result.json), [log](rc08-final-build-memory.log) |
| Smoke integrado | 2/2, exit 0, 55.5 s; Chromium, Next, Better Auth, API y PostgreSQL reales | [Resultado](rc08-final-smoke-result.json), [log](rc08-final-smoke.log) |
| Limpieza | PID 12784 ausente, puerto 58902 sin listener; base/rol eliminados y pools cerrados | [Registro](rc08-final-smoke-cleanup.json) |
| VDOC | 239 filas, 86 tareas, 128 hijos, 214 aceptadas documentales, 0 errores | `pnpm.cmd exec tsx scripts/validate-faltantes.ts`, exit 0; integridad documental |

La suite global se ejecutó con `pnpm.cmd run test:unit --maxWorkers=2 --pool=threads --reporter=json --outputFile=.tmp/rc08-final-unit.json`. Incluye de nuevo las dos vueltas completas del seed en PGlite. Los dos casos excluidos preexistentes (PII nuevo sin masker y propiedad futura de reparto de propinas) están identificados en el resumen; no se eliminaron ni se contaron como aprobados. Los 85 fallos de la fotografía inicial fueron comparados con ffaa05e5 y resueltos por los incrementos m2–m4d; la nueva suite global confirma cero fallos.

## Recursos del build

El comando ordinario agotó el heap de unos 2 GiB durante el worker de TypeScript. El primer intento con flags explícitos además encontró incompatibilidad de --use-system-ca con workers. Se conservan [fallo de memoria](rc08-final-build.log), [resultado](rc08-final-build-default-result.json), [flag incompatible](rc08-final-build-6g.log) y [resultado](rc08-final-build-6g-ca-result.json).

El build aprobado usa `node --max-old-space-size=6144 node_modules/next/dist/bin/next build`, sin omitir TypeScript. La implementación instalada de Next toma ese límite desde process.execArgv y conserva la memoria del worker de tipos (isolatedMemory=false). Se verificó que lee 6144. Los logs de build tienen finales de línea y espacios finales normalizados; no se eliminaron diagnósticos.

## Alcance del arnés

El fixture es 0158 + migración 0200 sólo en una base desechable del endpoint de pruebas, con seed repetible, dos empresas, sesiones independientes, consulta de sucursales y logout verificados contra SQL. El proceso y puerto se cierran antes de eliminar la base y el rol; sus nombres se generan y validan. El smoke necesita ejecución fuera del sandbox para cerrar su propio servidor en Windows. Los proveedores externos están deshabilitados.

El LOGIN dueño usado por auth conserva la limitación ya registrada; no acredita rollout de runtime restringido, otras rutas operativas, perfiles funcionales ni aceptación de las 239 filas. RC-09 sigue pendiente de sus sesiones integradas; RC-18 conserva la brecha de despliegue/runtime. Las decisiones pendientes de compras y cocinas siguen abiertas en el catálogo. RC-08 queda cerrada únicamente como preparación técnica del arnés y regresión del árbol descrito.
