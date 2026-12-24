# Equipos — T04 a T06

Continuación autorizada por el usuario el 24 de diciembre de 2026. Alcance: alta atómica, programación puntual y filtros. No se aplicaron migraciones ni se modificaron bases remotas.

## Cambios

- T04: catálogo, activo y cita preventiva inicial comparten transacción. Se retiró la comprobación de garantías al crear un activo que todavía no tiene garantías; el detector periódico queda en T12. El helper existente se conserva para esa tarea.
- T05: proveedor vacío se normaliza; el proveedor seleccionado se consulta por empresa, estado activo y tipo. El historial guarda nombre/contacto como snapshot porque no tiene columna providerId. La ruta solo inserta columnas soportadas y valida fechas reales con zona.
- Se retiraron isScheduled y el campo de duración estimada que no se persistía. El alta puntual siempre programa, nunca certifica ejecución. La duración estimada y real se modelarán separadas en T15; no se reutiliza durationMinutes para estimaciones. Este ajuste reemplaza el criterio de validar duración en T05 por no capturar un dato que aún no se puede conservar.
- T06: estado y tipo se validan y se pasan al servicio junto con el alcance autorizado; ALL equivale a filtro omitido.
- Corrección de build independiente: los dos conjuntos del script cierre-carga declaran Set<string> para comparar IDs HTTP sin el estrechamiento accidental al tipo literal UUID. No cambia su comportamiento en ejecución.

## Evidencia

| Verificación | Resultado |
|---|---|
| `pnpm.cmd test:unit tests/unit/equipment lib/services/__tests__/equipment-scope.test.ts` | 82 pruebas, 11 archivos, exit 0. |
| `pnpm.cmd exec vitest run --configLoader bundle --config vitest.equipment.config.ts` | 7 pruebas de SQL/rutas, exit 0. |
| `pnpm.cmd exec playwright test --config playwright.equipment.config.ts` | 5 recorridos de navegador aprobados, exit 0. |
| ESLint de rutas, formulario, tests nuevos, script y configuración | Exit 0, sin errores. |
| Build con heap de 8 GB y red autorizada | Compiló en 5.1 min. TypeScript bloqueado, exit 1, en `tests/integration/helpers/sales-runtime-next-server.ts:40`: `address` puede ser string y no tiene propiedad port. Archivo con modificaciones previas ajenas; no se alteró. El bloqueo anterior de `scripts/cierre-carga.ts:248` quedó corregido en commit `8c1882e8`. |

La prueba de rollback se ejecutó inicialmente contra el código anterior: dejó activo/catálogo después del fallo. Tras la transacción pasa y no deja filas parciales. Otro caso preserva un catálogo reutilizado y verifica reintento exitoso. Los filtros se comprueban con SQL contra dos empresas y dos sucursales, incluyendo combinación vacía.

## Límites y estado

La integración usa PGlite (PostgreSQL embebido) con columnas/defaults derivados del esquema y FKs internas de catálogo/activo/historial. No reproduce todos los enums, FKs externos ni RLS de la base desplegada; no sustituye T18 ni verifica migraciones aplicadas. Autenticación de rutas se fija en fixtures de prueba; navegador usa componentes reales y respuestas HTTP controladas.

T04–T06 implementadas con estas verificaciones focalizadas. El checkpoint general permanece bloqueado por TypeScript en el helper ajeno y pendiente de revisión de fase. T07–T18 pendientes. No se declara build aprobado.
