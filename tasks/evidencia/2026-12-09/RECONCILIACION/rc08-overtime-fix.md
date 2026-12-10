# RC-08.d — Sincronización de horas extra con tenant real

Fecha: 2026-12-10. Base `c20d6870` + árbol compartido. Se corrige una condición de tenant de la ruta de aprobación; no hay migración ni nuevas capacidades.

`shiftSessions.companyId` no existe. Se sustituye por sucursal perteneciente a la empresa del actor mediante subconsulta de branches dentro de la misma transacción. Se conservan solicitud PENDING, permiso funcional, sucursal, empleado, ventana y orden temporal.

- RED: `pnpm.cmd run test:unit tests/unit/labor/overtime-approval-runtime.test.ts --maxWorkers=1 --pool=threads`: exit 1, 1 fallo/2 pasan; aprobación propia devolvía 500 por SQL inválido.
- La nueva prueba ejecuta SQL/rollback PGlite con el esquema real. Caso normal agrega 30 a 10 minutos una sola vez; reintento 404 no suma de nuevo; sesión de otra empresa queda en 20; request ajeno queda PENDING. Un CHECK sintético que rechaza el update demuestra rollback de solicitud y minutos.
- La regresión CF-05.g8 tenía un doble anterior sin query.shiftApprovals ni transaction y devolvió 500 antes del SQL nuevo; se completa únicamente ese límite del doble de autorización. Efectos transaccionales no se simulan en la prueba nueva.
- GREEN: `pnpm.cmd run test:unit tests/unit/labor/overtime-approval-runtime.test.ts tests/unit/security/cf05g8-rh-labor-payroll-auth.test.ts --maxWorkers=1 --pool=threads`: exit 0, **2 archivos/5 casos**, 13.51 s. Los tres nuevos usan SQL real; los dos de permisos usan las guardas reales y DB simulada.
- ESLint de ruta y prueba SQL exit 0; ESLint del doble CF-05.g8 y diff dirigidos se revisan antes de guardar. Build/tipos globales siguen pendientes de los demás RC-08.

No se escribe en Postgres remoto ni se confirma pago por aprobar horas. Los errores 500 del caso de rollback se esperan y comprueban como recuperación, no como una falla omitida.
