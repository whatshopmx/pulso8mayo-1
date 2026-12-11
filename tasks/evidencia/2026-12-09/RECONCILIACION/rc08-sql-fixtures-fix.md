# RC-08.m2 — Dependencias SQL de fixtures vigentes

Fecha: 2026-12-11. Base 7b22cc9a + árbol compartido. Sólo fixtures de pruebas; sin cambios en servicios ni migraciones.

RED reproducido en ambos árboles de la comparación m1: 24 fallos en tres archivos. Los 16 casos de payee-finance-db consultaban channel_commission_rates, tenant_operating_config y payroll_treasury_obligations ausentes; tres de treasury-invoice-source-db necesitaban payment_requests; cinco de production-finished-batch-db fallaban al insertar storage_location_id.

Se agregan esas tablas al generador de columnas canónicas que ya usa cada fixture financiero y la columna UUID al DDL de lotes. Los ensayos intermedios revelaron las dependencias consecutivas de flujo de caja; no se simulan sus resultados ni se cambian las aserciones.

GREEN: `pnpm.cmd run test:unit tests/unit/finance/payee-finance-db.test.ts tests/unit/finance/treasury-invoice-source-db.test.ts tests/unit/inventory/production-finished-batch-db.test.ts --maxWorkers=1 --pool=threads`: **3 archivos, 109/109, exit 0**, 47.92 s. Conserva SQL real de consultas, joins, locks, transacciones, costos y rollback, dentro de PGlite. Sin red ni entregas externas.

ESLint dirigido: exit 0. No se repiten tipos/build de aplicación por DDL exclusivo de tests excluidos del tsconfig. Los 61 fallos restantes de la fotografía anterior están pendientes de sus incrementos; no es un nuevo resultado de la suite global completa.
