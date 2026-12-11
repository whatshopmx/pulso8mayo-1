# RC-08.m3b — Firma de filas de conteo

Fecha: 2026-12-11. Base d09451e4 + árbol compartido. Dos aserciones de pruebas.

RED en la comparación m1: dos fallos porque getCountRows recibe ahora un quinto argumento opcional storageLocationId; ambas llamadas sin ubicación enviaban undefined. Se declara ese quinto argumento en las expectativas existentes, manteniendo empresa, sucursal, categoría y filtro. No se ignoran argumentos ni se modifica el servicio.

GREEN: stock-count-rows-route + stock-count-scope, **6/6, exit 0**, 10.60 s. Continúan verificándose denegación de sucursal, categoría obligatoria, ausencia de filas y duplicación entre categorías. ESLint dirigido exit 0. No se añaden pruebas redundantes para una actualización de firma ni se acredita seguridad SQL por un spy.

Resueltos focalmente 40 de los 85 fallos originales. Los restantes 45 y la nueva suite completa siguen pendientes.
