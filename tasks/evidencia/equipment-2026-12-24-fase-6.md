# Equipos — T16, T17 y validación local de T18

Continuación autorizada. El usuario eligió «Dejar esa certificación pendiente y completar la validación local disponible» al informarle que no había motor Docker/PostgreSQL independiente disponible. No se usaron bases remotas, no se aplicaron migraciones desplegadas y no se enviaron mensajes externos.

## Implementación

- **T16:** solo `downtimeMinutes` enteros no negativos cuentan como indisponibilidad. `durationMinutes`, intervención y estimaciones no se convierten en downtime. Sin datos, el total es null; cero registrado es cero. La respuesta incluye órdenes medidas/no medidas, cobertura y suma del período reciente. La tarjeta muestra desconocido y suma parcial. Se conservan umbrales económicos del 25%/50%; reemplazo por reincidencia exige cuatro fallas o tres con al menos 240 minutos medidos en el período. Fechas futuras/ inválidas se excluyen; un correctivo antiguo de bajo costo no recomienda reparación actual. Sin historial válido se conserva INSUFFICIENT_HISTORY. Commit `2a050803`, textos corregidos en `0903d09e`.
- **T17:** `paginated=true` habilita `{items,total,page,pageSize}`; tamaño por defecto 25, máximo 100. Sin esa opción se conserva el arreglo completo de selectores. Búsqueda parametrizada por nombre/código/marca/ubicación, escapando comodines literales; filtros y alcance comparten condiciones. Orden estable por código/ID. La pantalla conserva criterios en servidor y reinicia la página al cambiar búsqueda/filtros/sucursal. ALL se normaliza explícitamente en inventario/estadísticas; NONE no amplía alcance. Commit `9a2bd67e`; totales y validación local en `bd317a60`.
- **T18 local:** matriz por roles, empresas y sucursales; recorridos públicos con persistencia; trazabilidad H1–H10 en [validación consolidada](../../docs/equipment-validacion.md). El soporte de navegador adapta APIs Next y sesión sin conectarse a autenticación real. Se corrigió la codificación de mensajes operativos y se elevaron las etiquetas de la tarjeta analítica al mínimo `text-xs` de DESIGN.md.

Se separaron funcionalidad analítica (tres archivos), contrato/servicio/pantalla paginada (cuatro), totales y verificaciones compartidas (cuatro), textos operativos (tres) y documentación. No se añadieron dependencias ni migraciones en esta fase.

## Resultados finales

| Control | Resultado |
|---|---|
| `pnpm.cmd test:unit tests/unit/equipment lib/services/__tests__/equipment-scope.test.ts lib/services/__tests__/exception-adapters.test.ts tests/unit/finance/service-order-treasury.test.ts` | Exit 0: 162 pruebas, 20 archivos en la ejecución final. Incluye cuatro límites exactos de centavos para los umbrales de 25% y 50%, sin redondear el cociente antes de decidir. |
| `pnpm.cmd exec vitest run --configLoader bundle --config vitest.equipment.config.ts` | Exit 0: 58 casos SQL, tres archivos. |
| `node node_modules/@playwright/test/cli.js test --config playwright.equipment.config.ts` | Exit 0: 16 recorridos en ejecución completa. |
| TypeScript focalizado `.tmp/equipment-phase6-tsconfig.json`, heap 8 GB | Exit 0. Incluye capas funcionales de las seis fases; no certifica tipos de todo el repositorio. |
| ESLint focalizado | Exit 0 en analítica, paginación, ruta y pantalla; advertencias previas en servicios/página. |
| `git diff --check` | Exit 0 tras corregir un espacio final detectado en la nueva consulta. |
| `pnpm.cmd run lint`, heap 8 GB | Exit 1: `app/layout.tsx:90:1`, `@next/next/no-sync-scripts` (script síncrono), y 2.078 advertencias. Archivo con cambios previos ajenos, no modificado aquí. Salida preservada en `.tmp/equipment-phase6-global-lint.log`. |
| `pnpm.cmd run build`, heap 8 GB y red autorizada | Compilación aprobada en 5.2 minutos; exit 1 en revisión de tipos por `app/api/labor/mental-health-leave/route.ts:58:39`. `AccessContext.userBranchId` es opcional frente al parámetro obligatorio de `assertTargetEmployeeInScope`. Archivo ajeno a esta entrega, no modificado aquí. |

La búsqueda SQL se prueba con 27 activos, página 2, búsqueda de un activo fuera de página 1, contrato legacy completo, filtros combinados, comodines literales y otra empresa. Navegador prueba búsqueda que reinicia la página y la diferencia entre sin medición/cero/cobertura parcial. La matriz SQL incluye valores de tenant/sucursal falsificados en el cuerpo, usuarios sin sucursal y roles que solo pueden leer. Los límites exactos de costo quedaron en `887f20c1`.

## Límites que permanecen abiertos

PGlite usa una conexión embebida y reproduce las columnas/defaults y restricciones necesarias, no todo el esquema productivo ni sus FKs/enum/RLS. Los reintentos intercalados no certifican carreras entre conexiones independientes. HTTP/sesión de navegador son controlados; la validación de autenticación Next real queda pendiente según la decisión del usuario.

No se ejecutaron las suites existentes que escriben directamente en la base de desarrollo ni se usó `.env` para sembrar identidades. Las regresiones de factura y tesorería son unitarias; el piloto completo de OS normativa→factura→efectos financieros requiere entorno aislado. El detector horario está registrado y probado, sin certificar su despliegue en Inngest Cloud.

La migración 0211 y la revisión del journal/esquema desplegado siguen pendientes antes de desplegar. Alertas legadas sin vínculo de garantía necesitan conciliación propia. T01–T17 implementadas; T18 local completada, certificación externa y checkpoint global pendientes. Véanse los próximos pasos del reporte consolidado.
