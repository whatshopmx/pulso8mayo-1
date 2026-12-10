# RC-08.e — Horas y empresa de propinas desde sesiones reales

Fecha: 2026-12-10. Base `7045a4e6` + árbol compartido. Se corrige la condición inexistente shiftSessions.companyId en el servicio, usando sucursales de la empresa por subconsulta. Se mantienen filtro de sucursal/fecha, personal operativo, minutos de descanso, fórmula y reparto de centavos.

- RED: `pnpm.cmd run test:unit tests/unit/labor/propinas-runtime.test.ts --maxWorkers=1 --pool=threads`: exit 1, **2/2 fallan** por SQL `where ( = $1 ...)`.
- GREEN: `pnpm.cmd run test:unit tests/unit/labor/propinas-runtime.test.ts tests/unit/labor/propinas-service.test.ts --maxWorkers=1 --pool=threads`: exit 0, **2 archivos/5 casos**, 6.41 s. Los dos nuevos ejecutan SQL real PGlite con esquema real del servicio; los otros dos cálculos puros y un control histórico de texto son regresión, no integración adicional.
- Oráculo durable: bolsa 10001 centavos; jornadas netas 8h/4h producen 6667/3334, dos asignaciones, sin gerente ni personal de empresa ajena. Segunda distribución del mismo turno se rechaza, sin cabecera duplicada.
- ESLint de servicio/prueba y diff dirigidos revisados antes del commit. Sin cambios a la aplicación de migraciones ni conexión remota. El build global sigue pendiente por los restantes RC-08.

No se acepta por estos tests concurrencia, pago confirmado ni operación del grupo. El comportamiento previo ante ausencia de checadas no se cambia en este incremento de compatibilidad/alcance.
