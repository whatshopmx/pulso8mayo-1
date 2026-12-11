# RC-08.m3c — Dobles de consultas de permisos de Compras

Fecha: 2026-12-11. Base 0c75b354 + árbol compartido.

RED heredado: tres fallos en cf05g2/cf05g3 por transaction ausente y builder sin limit. Se incorporan execute/transaction al doble, ejecutando el callback con ese mismo ejecutor, y la respuesta de sucursal usada por el caso positivo. La consulta real de SuggestedOrderService añadió groupBy; el doble conserva tanto su resultado agregado vacío como await directo para supplier items. Los ensayos intermedios detectaron esa segunda forma antes de cerrar el incremento.

No se modifican rutas, matriz, autorización ni expectativas de 200/403. Las ramas permitidas y denegadas siguen recorriendo requireTenantAuth simulado y la política real. Este lote prueba RBAC con DB simulada; no acredita tenant context/RLS, contenido SQL ni sesiones reales.

GREEN: `pnpm.cmd run test:unit tests/unit/security/cf05g2-compras-suppliers-auth.test.ts tests/unit/security/cf05g3-compras-receiving-invoices-auth.test.ts --maxWorkers=1 --pool=threads`: **6/6, exit 0**, 5.22 s. ESLint dirigido exit 0. Resueltos focalmente 43 de 85 fallos originales; los 42 restantes y la suite completa siguen pendientes.
