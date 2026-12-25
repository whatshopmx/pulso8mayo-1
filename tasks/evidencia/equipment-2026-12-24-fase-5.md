# Equipos — T13 a T15

Continuación autorizada del plan. Implementación de cierre normativo transaccional, calendario por período visible y separación de tiempos estimados/reales. No se modificaron bases remotas ni se ejecutaron envíos externos.

## Resultado

**T13.** `signConformity` bloquea y vuelve a leer la OS dentro de una transacción. Conserva la guarda GERENTE+, devuelve el cierre ya confirmado ante reintentos y registra historial con ID estable derivado de empresa/OS. Configuración, proveedor y sucursal se validan antes de escribir. Un fallo de historial o fechas revierte todo. La siguiente fecha se calcula por frecuencia desde el día de firma en la zona de negocio, con ajuste de fin de mes; CUSTOM inválido rechaza el cierre. Una configuración inactiva no programa otra visita. La fecha de último servicio no retrocede. Las transiciones operativas comprueban el estado esperado en su escritura para que una transición calculada antes de la firma no sobrescriba un cierre posterior. No se cambió la lógica de facturación ni contabilidad; la OS sin configuración conserva su cierre ordinario.

**T14.** El calendario envía inicio/fin del mes visible, usa caché separada por empresa/usuario/sucursal/período y cancela lecturas anteriores. Una respuesta tardía no reemplaza la nueva sucursal. Los errores se muestran con reintento y no como meses vacíos. El servidor valida fechas civiles y limita a 366 días; conserva `days` para consumidores legacy. Consulta historial/equipo con un join por ID, empresa y sucursal, sin consulta por fila. El rango usa inicio de día en America/Mexico_City y límite superior exclusivo. Los períodos explícitos incluyen estados históricos; legacy conserva órdenes pendientes/vencidas.

**T15.** Se añaden `estimated_duration_minutes`, `actual_duration_minutes` y `downtime_minutes`, con restricciones no negativas y sin backfill. Los valores antiguos de `duration_minutes` se conservan sin certificar su origen. La estimación puntual se guarda desde la ruta pública y la recurrente se copia a la orden al generar. El cierre valida y registra mediciones independientes, conserva cero y null, y rechaza cambios contradictorios en reintentos. `durationMinutes` sigue como alias de entrada para intervención y columna de compatibilidad en cierres nuevos. La pantalla diferencia estimación, intervención e indisponibilidad; los legados sin procedencia muestran «Sin medición». Alta y cierre invalidan la caché del calendario.

## Incrementos

- T13: servicio, reglas de fechas, contrato unitario y pruebas SQL/configuración; commit `d78cb5af`.
- T14 funcional: rango, ruta, componente y contrato de fechas; commit `abdf5a25`. Sus verificaciones SQL/navegador amplían el soporte compartido en un incremento aparte.
- T15 esquema: tres columnas, restricciones, migración/journal, prueba de copia legada y registro de suite; commit `a2c18773`.
- T15 backend: ciclo de vida, servicio puntual, generador recurrente y dos rutas; commit `84e21055`.
- T15 interfaz: formulario de alta/cierre y listado de mantenimiento; commit `95e98708`.
- Verificación compartida: fixture SQL y recorridos de navegador; commit `77167e4e`, con documentación independiente.

## Verificación

| Comando o control | Resultado |
|---|---|
| `pnpm.cmd test:unit tests/unit/equipment lib/services/__tests__/equipment-scope.test.ts lib/services/__tests__/exception-adapters.test.ts tests/unit/finance/service-order-treasury.test.ts` | Exit 0: 148 pruebas, 19 archivos. Incluye guardas de factura/OS y tesorería. |
| `pnpm.cmd exec vitest run --configLoader bundle --config vitest.equipment.config.ts` | Exit 0: 49 casos, tres archivos. Repetición final aprobada tras comprobar la estimación por ruta pública. |
| `node node_modules/@playwright/test/cli.js test --config playwright.equipment.config.ts` | Exit 0: 13 recorridos. Incluye navegación a mes lejano, respuesta antigua de otra sucursal, errores de calendario y captura/recarga de estimación 90, intervención 30 e indisponibilidad 0. Un recorrido adicional `--grep legado` aprobó la visualización «Sin medición» de valores antiguos: 14 escenarios verificados. |
| TypeScript focalizado `.tmp/equipment-phase5-tsconfig.json`, heap 8 GB | Exit 0, incluida la comprobación final. Incluye servicios, calendario, rutas, formularios y páginas de esta fase; no certifica todo el repositorio. |
| ESLint focalizado | Exit 0. EquipmentService conserva 18 advertencias anteriores y la página de mantenimiento seis; el código nuevo no produjo errores. |
| `git diff --check` en archivos de la entrega | Exit 0. |
| Build global con heap 8 GB y red autorizada | Compilación aprobada en 6.6 minutos. Exit 1 en revisión de tipos: `app/api/labor/mental-health-leave/route.ts:58:39`, `AccessContext.userBranchId` opcional frente al parámetro obligatorio de `assertTargetEmployeeInScope`. Archivo ajeno a esta entrega, no modificado aquí. El diagnóstico actual no certifica resueltos los bloqueos anotados en fases previas. |

SQL verifica rollback al fallar historial/fechas, firma repetida e intercalada, alcance de configuración/empresa/rol, cierre sin configuración, límites de medianoche de un mes lejano, unión sin exposición de un equipo ajeno, rechazo de rangos inválidos, alta pública de estimación, cierre real con cero, reintento contradictorio, mediciones inválidas y estimaciones recurrentes. El contrato de fechas cubre las nueve frecuencias, años bisiestos y fin de mes.

## Migración y límites

`0211_equipment_time_measurements.sql` está registrada en el journal. La prueba aplica su SQL real a una tabla con filas legadas en PGlite, comprueba conservación de valores y null en nuevas columnas, y verifica restricciones y cero. No se usó `db:push` ni se aplicó la migración a una base desplegada. Debe aplicarse antes del código que lee/escribe esas columnas. El rollback de aplicación puede mantener las columnas para preservar datos; eliminarlas exigiría exportar las mediciones primero.

El repositorio ya carecía del snapshot correspondiente al último tag del journal anterior (`0190`); esta fase no regenera snapshots históricos ni certifica el script general de manifiesto de migraciones. La revisión de esquema desplegado, cadena de migraciones y RLS queda en T18.

PGlite usa una conexión embebida: pruebas intercaladas no certifican concurrencia de conexiones PostgreSQL independientes. El fixture SQL reproduce columnas/defaults y restricciones necesarias, sin todas las FKs/enum/RLS de producción. Navegador monta componentes reales con HTTP/sesión controlados, sin certificar autenticación Next completa. La configuración normativa no tiene columna de fin de vigencia; se respeta `isActive` sin inventar esa política.

T13–T15 implementadas con estos límites. El checkpoint general permanece abierto por el error de tipos de RH y la validación desplegada pendiente. T16 aún debe adaptar la analítica para consumir indisponibilidad real y mostrar cobertura; T17 aborda paginación y T18 la validación integrada/desplegada. No se declara cerrado el hallazgo H8 ni completado el plan.
