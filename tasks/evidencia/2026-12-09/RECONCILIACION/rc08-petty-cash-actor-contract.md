# RC-08.m3g — Autoría y segregación de caja chica

Fecha: 2026-12-11. Base 5299522a + árbol compartido.

La aserción antigua exigía approvedBy=usuario de sesión, lo contrario de la regla vigente de no autoaprobación que petty-cash-policy.test ya comprobaba. Se exige registeredBy desde la sesión y la guarda de rechazo cuando data.approvedBy coincide con el registrador. Se mantienen las verificaciones de rol, sucursal y ausencia de fallback al propio actor.

GREEN: slice3-inventory-pettycash-scope + petty-cash-policy, **6/6, exit 0**, 3.22 s; ESLint del archivo exit 0. Son comprobaciones de código fuente, no prueba de efectos HTTP/DB ni acreditación de la identidad real del aprobador. No se cambia la ruta ni la política. Resueltos focalmente 57 de 85 fallos; 28 y la suite global pendientes.
