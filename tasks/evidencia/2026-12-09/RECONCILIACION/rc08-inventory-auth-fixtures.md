# RC-08.m3a — Auth y transacción de fixtures de CFDI

Fecha: 2026-12-11. Base 5884f15d + árbol compartido. Sólo dos archivos de pruebas; sin cambios de autenticación ni permisos en producción.

RED: los catorce casos de listado/carga de facturas fallaban también en ffaa05e5. Las rutas ya usan requireTenantAuth y auth.api.getSession; los dobles sólo exponían getSession. Se conecta la misma función simulada a ambas interfaces y se proporciona el contexto headers del request. La función real requireTenantAuth y las decisiones de permisos siguen ejecutándose.

Después de corregir esa frontera, diez casos pasaron y cuatro de listado revelaron otra omisión: db.transaction no estaba conectado a la conexión PGlite, y la ruta devolvía resultado vacío sin ejecutar el callback. Se enlaza a la transacción real, como ya hacía el fixture de carga.

GREEN: `pnpm.cmd run test:unit tests/unit/finance/inventory-invoice-list.test.ts tests/unit/finance/inventory-invoice-upload.test.ts --maxWorkers=1 --pool=threads`: **14/14, exit 0**, 32.18 s. Se mantienen las comprobaciones de destino, aislamiento, duplicado CFDI, clasificación auditada y asociación inequívoca de OC/recepción. No se cambian sus expectativas ni se sustituyen consultas por resultados prefabricados.

ESLint dirigido exit 0. No acredita la sesión Better Auth real (cubierta por el smoke RC-08.l) ni sustituye la regresión global pendiente. Tras m2 y m3a se han resuelto focalmente 38 de los 85 fallos originales; los 47 restantes siguen pendientes de revisión, sin nueva ejecución completa todavía.
