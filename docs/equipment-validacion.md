# Equipos y Activos — resultado de implementación y validación

Actualización: 2026-12-25. Fuente: [investigación funcional](reporte-equipment-2026-12-23.md), [plan aprobado](../tasks/plan-equipment-2026-12-23.md) y [reglas operativas](equipment-reglas-operativas.md).

## Dictamen actual

T01–T17 están implementadas y verificadas localmente. Se repararon los diez hallazgos del diagnóstico en los recorridos cubiertos. T18 tiene matriz de alcance y recorridos integrados locales; la certificación con sesión Next real, PostgreSQL independiente y esquema desplegado queda pendiente por decisión expresa del usuario. No se declara el módulo certificado para producción ni el plan completamente cerrado.

La pantalla permite editar sin duplicar activos, programar y cerrar mantenimientos, dar de baja sin seguir generando órdenes, registrar garantías y gestionar alertas reales. El calendario consulta el mes visible. El inventario pagina y busca en servidor, conservando el contrato completo de los selectores. La analítica distingue desconocido de cero y usa exclusivamente indisponibilidad registrada.

La fase funcional aprobó **162 pruebas unitarias y 58 SQL**. El cierre del 25 de diciembre aprobó **TypeScript, lint y build globales**, además de **17 recorridos de navegador** y 15 regresiones específicas de los bloqueos corregidos. Lint conserva 2.082 advertencias. Los detalles, commits y cambios locales no incorporados al commit están en la [evidencia de cierre local](../tasks/evidencia/equipment-2026-12-25-cierre-local.md).

## Trazabilidad del diagnóstico

| Hallazgo | Resultado implementado | Evidencia local |
|---|---|---|
| H1 — edición crea otro activo | PUT por ID, conservación de identidad y borrado explícito de opcionales | `tests/e2e/equipment-edit.spec.ts`: edición, recarga, rechazo y precio cero; [fase 1](../tasks/evidencia/equipment-2026-12-23/fase-1.md). |
| H2 — proveedor vacío impide programar | Proveedor opcional normalizado; validación y captura de proveedor externo del tenant | `tests/integration/equipment-create-db.test.ts` y recorrido de programación interna; [fase 2](../tasks/evidencia/equipment-2026-12-24-fase-2.md). |
| H3 — alertas simuladas | Lectura, reconocimiento y resolución persistidos con actor/alcance; cron de garantías | Contratos `equipment-alerts.test.ts`, SQL y navegador; [fase 4](../tasks/evidencia/equipment-2026-12-24-fase-4.md). |
| H4 — dos escritores de cierre | Ciclo de vida compartido, transacción, reintento estable y cursor que no retrocede | SQL de cierre, baja, recurrencia y rollback; [fase 3](../tasks/evidencia/equipment-2026-12-24-fase-3.md). |
| H5 — OS cerrada sin cumplimiento | Cierre, historial y fechas en una transacción; renovación por frecuencia | `service-order-compliance-close-db.test.ts`, `compliance-date-rules.test.ts`; [fase 5](../tasks/evidencia/equipment-2026-12-24-fase-5.md). |
| H6 — filtros desconectados | Filtros y búsqueda en servidor, paginación optativa, selectores sin truncar | `equipment-pagination.test.ts`, 27 activos en SQL, búsqueda fuera de primera página y navegador; [fase 6](../tasks/evidencia/equipment-2026-12-24-fase-6.md). |
| H7 — calendario fijo de 60 días | Rango civil del mes visible, alcance y join por empresa/sucursal | `maintenance-calendar-range.test.ts`, límites de medianoche, mes lejano y respuesta tardía; [fase 5](../tasks/evidencia/equipment-2026-12-24-fase-5.md). |
| H8 — estimación presentada como inactividad | Campos separados, legado sin certificar, cobertura y reglas analíticas explícitas | Migración en copia legada, SQL de mediciones, `ope02-maintenance-analytics.test.ts`, navegador; fases [5](../tasks/evidencia/equipment-2026-12-24-fase-5.md) y [6](../tasks/evidencia/equipment-2026-12-24-fase-6.md). |
| H9 — garantía/baja incompletas | Registro idempotente, historial de vigencias, detector horario y baja consistente | Garantía→alerta→resolución y edición→programación→cierre→baja en SQL; fases 3–6. |
| H10 — centavos/alta parcial | Centavos enteros y transacción de catálogo, activo y cita inicial | Pruebas de precios, rollback y recarga; fases 1–2. |

Los nombres de pruebas se refieren a `tests/unit/equipment/`, `tests/integration/` o `tests/e2e/` según su tipo. Las fases anteriores conservan los resultados obtenidos en su momento; la fase 6 contiene el estado de los controles finales.

## Qué valida la evidencia local

La matriz SQL usa dos empresas y dos sucursales por empresa, con ADMIN, GERENTE, EMPLEADO y READONLY. Comprueba listado paginado, lectura por ID, escritura, referencias de otra empresa/sucursal, valores del cuerpo que intentan cambiar el tenant y ausencia de sucursal asignada. Las estadísticas conservan el alcance y no dependen de la página ni de la cookie cuando se pide ALL.

Los recorridos integrados comprueban edición→programación→cierre→baja y garantía→detector→alerta única→resolución persistida. Otros casos verifican rollback de alta/cierre/OS, reintentos, fin de mes, cron registrado, mediciones faltantes y cero, y conservación del historial.

Los navegadores montan componentes reales y controlan HTTP/sesión. Las rutas se ejecutan con SQL real en PGlite y una identidad de prueba. Son capas complementarias, no una sesión autenticada de extremo a extremo. Las regresiones unitarias incluyen factura/OS y tesorería; no equivalen a una certificación integral de CFDI, pagos y contabilidad.

## Próximos pasos

1. Preparar una base y servidor aislados. Revisar la cadena de migraciones y aplicar `0211_equipment_time_measurements.sql` antes del código que consulta sus columnas. Validar columnas, restricciones, índice de ocurrencias y RLS. La migración solo se ejecutó sobre una copia embebida.
2. Repetir la matriz con sesiones Next reales y conexiones PostgreSQL independientes, especialmente firma concurrente, cierre/generación/baja y detector de garantías.
3. Mantener los controles globales aprobados durante la preparación del entorno aislado. Los bloqueos anteriores se corrigieron y verificaron el 25 de diciembre; no se declara eliminada la deuda de advertencias.
4. Conciliar alertas legadas sin vínculo inequívoco a garantía mediante diagnóstico propio. No fusionar registros por su texto ni convertir duraciones antiguas en mediciones reales.
5. Ejecutar un piloto completo que incluya OS normativa con factura y sus efectos financieros, conservación de evidencia y observación del cron desplegado antes de certificar operación.

La siguiente acción requiere un entorno de pruebas, no más cambios de producción por inferencia. El usuario eligió expresamente dejar esa certificación pendiente y completar la validación local disponible.
