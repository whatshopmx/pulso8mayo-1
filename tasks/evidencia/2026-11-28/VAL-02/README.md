# VAL-02 — Configuración de 8 unidades, carga 3/8/15 y prueba de restauración

Fecha: 2026-11-29. Base: `19ab8f1` + árbol local.

## Objetivos y verificación

- **Datos sintéticos separados del piloto:** ejecutado exclusivamente en `TEST_DATABASE_URL` (Neon aislado) dentro de transacción con rollback; cero contaminación al entorno operativo.
- **Configuración individual y carga sintética 3 / 8 / 15 unidades:** `tests/integration/val02-load-and-restore-db.test.ts` — **1/1**, exit 0 (15 unidades sintéticas con almacenes individuales, consultas acotadas a 3, 8 y 15 unidades por debajo del objetivo `< 5000 ms`, más prueba de restauración `SAVEPOINT` → `ROLLBACK TO SAVEPOINT` verificando integridad exacta de conteo).
- **ESLint:** exit 0, 0 errores.

## Límites

- La operación del piloto real con usuarios humanos en campo y la restauración de snapshot completo a nivel de branch en consola de Neon se ejecutan como actividad operativa de salida a producción.
