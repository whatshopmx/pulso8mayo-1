# RC-08.h — Estados reales en recordatorios

Fecha: 2026-12-10. Base cd2cd89f + árbol compartido.

La consulta usaba IN_PROGRESS, ausente del enum de asignaciones. La prueba nueva ejecuta el SQL Drizzle contra PGlite con los cinco estados reales: RED 1/1, consulta rechazada por el enum; GREEN 1/1 tras seleccionar PENDING, NOTIFIED y STARTED. Verifica tres avisos, exclusión de COMPLETED/OVERDUE, persistencia y segunda corrida sin duplicados.

Se reemplazó la antigua aserción de texto que exigía el estado inválido por cobertura de comportamiento. ESLint dirigido: exit 0. Ejecución ampliada de tres archivos: 14 pasan, 4 fallan; los cinco casos de reminders-runtime/execution-and-escalation y nueve productores pasan. Los cuatro fallos corresponden a cron-sales-cut-reminder: su doble de DB no contiene tenantOperatingConfigs.findFirst requerido por TenantConfigService. No son entrega real ni aceptación de Inngest. Se conservan como brecha de verificación global, sin modificar ese productor en este incremento.
