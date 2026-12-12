# RC-08.m3i — Fronteras HTTP financieras vigentes

Fecha: 2026-12-11. Base 325764ec + árbol compartido.

RED heredado: cuatro fallos. Los mocks de with-auth ocultaban assertFunctionalPermission; se conservan sus exports reales y sólo se simula withTenantAuth como antes. El test de P&L simulaba getPnLByBranch, aunque la ruta usa getPnLReport; se proporciona ese reporte con branches y corporate, conservando las líneas y expectativas del caso sin datos.

GREEN: fin06b-commissions-channel-http + puerta7-fin07-int-v1-v3, **5/5, exit 0**, 15.03 s; ESLint dirigido exit 0. Conserva oráculos económicos, origen estimado/reportado/conciliado, etiquetas NO_DATA, alcance NONE, denegación EMPLEADO y cinco fuentes de canal. La función de permiso funcional es real; sesión, datos financieros y servicios de importación permanecen simulados. No acredita aceptación operativa.

Resueltos focalmente 69 de los 85 fallos originales. Quedan 16 y la nueva suite global.
