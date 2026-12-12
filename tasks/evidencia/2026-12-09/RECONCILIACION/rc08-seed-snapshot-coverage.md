# RC-08.m4c — Cobertura de snapshots del seed por fecha

Fecha: 2026-12-11. Base 6af16ddb + árbol compartido. Sólo una comprobación del test integrado de seed.

RED heredado: 21 snapshots frente a 42 conteos. f5fa2a27 agregó conteos de apertura y cierre; seed-14 sigue construyendo snapshots únicamente para el cierre. La igualdad contra todo el historial ya no representaba el contrato del seed. No se altera el seed ni se fabrican snapshots históricos con stock actual.

La prueba exige conteos de cierre no vacíos, el mismo número de snapshots y ninguna fila de cierre sin snapshot de su misma empresa/sucursal/artículo/fecha mediante LEFT JOIN. Mantiene producción, P&L, excepciones, contraseñas, fuentes actuales y segunda ejecución sin duplicados.

GREEN: seed-integration, **1/1, exit 0**, 69.86 s, dos vueltas de todas las fases. PostgreSQL PGlite con esquema actual y servicios reales; proveedores/PAC y eventos externos simulados. ESLint exit 0. No se ejecutó el seed contra una base remota. Resueltos focalmente 84 de los 85 fallos originales; catálogo operativo y regresión global pendientes.
