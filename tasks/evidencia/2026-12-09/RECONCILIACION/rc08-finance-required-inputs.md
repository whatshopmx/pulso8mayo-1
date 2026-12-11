# RC-08.m3d — Datos obligatorios en casos positivos financieros

Fecha: 2026-12-11. Base 8ad9a50a + árbol compartido. Dos fixtures, sin cambios a reglas de producción.

RED heredado: diez casos de programación de pagos no alcanzaban sus aserciones porque factura/gasto no tenían dueDate; un retiro de fondo preexistente omitía evidenceUrl. Se agregan fechas ISO explícitas a los dos documentos positivos y un comprobante sintético al retiro. No se eliminan las guardas de fecha/comprobante ni se cambian importes esperados.

GREEN: `pnpm.cmd run test:unit tests/unit/finance/payment-scheduling.test.ts tests/unit/finance/petty-cash-limit.test.ts --maxWorkers=1 --pool=threads`: **70/70, exit 0**, 15.32 s. Conserva segregación de contrapartes/cuentas, duplicado, cerrojos simulados, concurrencia, rollback, autoría de sesión y límites de fondo. El ejecutor de C19 es simulado: no acredita concurrencia PostgreSQL real ni pago bancario.

ESLint dirigido exit 0. Resueltos focalmente 54 de los 85 fallos originales. Quedan 31 por resolver y la ejecución completa posterior a los cambios.
