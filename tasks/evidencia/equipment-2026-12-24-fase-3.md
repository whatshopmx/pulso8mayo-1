# Equipos — T07 a T09

Continuación autorizada por el usuario. Alcance: cierre transaccional e idempotente, recorrido operativo de cierre y baja consistente con la generación de recurrencias. No se modificaron bases remotas ni se ejecutaron migraciones.

## Cambios implementados

- `equipment-maintenance-lifecycle.ts` concentra el cierre, la baja, el bloqueo del equipo y el cálculo de la próxima visita. EquipmentService conserva sus firmas de compatibilidad delegando a esta lógica. El cierre recurrente anterior se reexporta desde la misma implementación; no hay dos escritores de cierre independientes.
- Cierre, alta puntual, alta/edición de recurrencias, generador y baja bloquean primero el equipo. Después revalidan sus registros relacionados dentro de la transacción. Una baja no depende solo del listado inicial de candidatos del cron.
- Un cierre repetido con los mismos datos conserva fecha, costos y evidencia; datos contradictorios producen conflicto. Se validan costos aportados y heredados, suma de componentes y mediciones. El actor proviene de requireAuth, incluyendo la aprobación opcional.
- La próxima visita es la mínima entre órdenes abiertas y recurrencias activas. Un cierre antiguo no retrocede el cursor. El anclaje explícito a fecha de cierre solo puede reajustar la última ocurrencia; una recurrencia que termina su vigencia se desactiva.
- Una próxima fecha explícita en una orden puntual crea seguimiento dentro de la misma transacción; un reintento idéntico no lo duplica. Las órdenes recurrentes usan su programación como autoridad.
- La duración estimada de una recurrencia ya no se copia como tiempo real de una orden. El formulario captura duración real opcional; falta de medición se conserva como null. La separación completa de estimaciones/indisponibilidad y el ajuste analítico siguen en T15/T16.
- La página de mantenimiento permite cerrar una orden abierta y refresca historial y recurrencias. Se invalida la caché del inventario al cerrar, editar o dar de baja; el expediente vuelve a consultar al navegar. Los rechazos permanecen visibles sin presentar cierre exitoso.
- Baja desactiva recurrencias, cancela órdenes SCHEDULED/OVERDUE con motivo, descarta alertas MAINTENANCE_DUE y conserva lo completado. IN_PROGRESS exige resolver el trabajo antes. Repetir la baja es estable. PUT no permite saltarse el flujo de baja ni reactivar un equipo retirado.
- Las estadísticas incluyen el conteo de bajas y suman empresa al filtro de sucursal. La UI distingue ese conteo dentro del total.

## Descomposición de la implementación

Para conservar incrementos de hasta cinco archivos se separó el trabajo compartido:

1. T07.1: módulo de ciclo de vida, EquipmentService y servicio de recurrencias (tres archivos).
2. T07.2: pruebas SQL del cierre y cursor, extendiendo el fixture existente.
3. T08: ruta por equipo, página, formulario de cierre, prueba de contrato y recorridos de navegador (cinco archivos).
4. T09.1: guardas de baja/generación en los tres servicios y las dos rutas de escritura relacionadas (cinco archivos).
5. T09.2: conteos/UI de bajas, invalidación de inventario en expediente y pruebas de integración compartidas.

## Verificación

| Comando | Resultado |
|---|---|
| `pnpm.cmd test:unit tests/unit/equipment lib/services/__tests__/equipment-scope.test.ts` | Exit 0: 91 pruebas, 12 archivos. Incluye permisos y errores del contrato de cierre. |
| `pnpm.cmd exec vitest run --configLoader bundle --config vitest.equipment.config.ts` | Exit 0: 24 casos de SQL/rutas en PostgreSQL embebido. |
| `pnpm.cmd exec playwright test --config playwright.equipment.config.ts` | Primera ejecución de siete casos aprobada. Tras ampliar invalidación de caché: seis aprobados y timeout de navegación inicial en el primero. Repetición aislada del primero con `--grep 'editar conserva'`: aprobada, exit 0. Los siete casos quedaron verificados. |
| `pnpm.cmd exec tsc --noEmit --project .tmp/equipment-phase3-tsconfig.json` con heap de 8 GB | Exit 0. Configuración temporal enfoca archivos funcionales de Equipos y dependencias; no certifica tipos de todo el repositorio. |
| ESLint focalizado en servicios nuevos, rutas, formulario, página y tests | Exit 0; seis advertencias previas en la página de mantenimiento. |
| `git diff --check` en archivos afectados | Exit 0. |
| Build completo con heap de 8 GB y red autorizada | Compilación finalizada en 11 minutos. Exit 1: TypeScript falla en `tests/integration/helpers/sales-runtime-next-server.ts:40:76` (string/AddressInfo, propiedad port). Archivo con cambios previos ajenos; no se modificó. |
| `pnpm.cmd exec tsc --noEmit --project .tmp/equipment-existing-build-blocker-tsconfig.json` | Exit 1: reproduce aisladamente TS2339 en ese mismo helper. |

## Escenarios cubiertos con SQL

Cierre público puntual/recurrente con evidencia, actor y reintento; costo incoherente; costo heredado negativo; dos recurrencias y cierre tardío; vencimiento con ancla explícita de cierre; rollback al fallar la actualización del equipo; orden vencida pendiente antes de futuras ocurrencias; duración estimada no certificada como real; seguimiento manual único; rechazo de otra empresa/sucursal; cancelación por baja y alertas; rechazo durante trabajo en curso; rollback de baja; conservación de historial completado; reintentos de generación y baja; programación activa obsoleta sobre equipo ya retirado.

## Límites y checkpoint

PGlite ejercita SQL real y transacciones, pero usa una conexión embebida. Promise.all verifica intercalado/reintentos en ese entorno, no carreras entre conexiones PostgreSQL independientes. La prueba con workers separados, RLS y esquema desplegado queda en T18. El fixture deriva columnas/defaults y contiene la unicidad de ocurrencia y FKs internas necesarias; no verifica todas las restricciones de la base desplegada.

Navegador monta componentes reales con respuestas HTTP controladas; rutas y persistencia se comprueban por separado con SQL y sesión de prueba. No se declara validación de autenticación Next completa ni de integraciones externas.

T07–T09 implementadas con estas verificaciones focalizadas, commit `fac98c31`. Checkpoint general bloqueado por el error de tipos del helper ajeno y pendiente de revisión de fase. No se declara build aprobado. T10–T18 pendientes.
