# RC-14 — Protocolo de objetivos de recuperación y carga (`CF-37` / `VAL-02`)

Fecha de redacción: 2026-12-15. Base: `f4c8f6d2` (`RC-12` y `RC-13` cerrados en réplica aislada).
Estado: **BORRADOR TÉCNICO LISTO PARA REVISIÓN — PENDIENTE DE APROBACIÓN DEL RESPONSABLE OPERATIVO.**
Ningún umbral propuesto abajo se considera aprobado ni definitivo hasta registrar confirmación humana explícita. Este documento **no** ejecuta mediciones (`RC-15`) ni restauraciones (`RC-16`).

---

## 1. Antecedente y brecha que cierra

El registro histórico [VAL-02 (2026-11-28)](../../2026-11-28/VAL-02/README.md) ejecutó consultas `SELECT` acotadas a 3/8/15 unidades (`< 5000 ms`) y un `SAVEPOINT`/`ROLLBACK TO SAVEPOINT`. Conforme al contrato `CF-37/38/39`:
- Un `SELECT` aislado no mide concurrencia HTTP/API ni integridad bajo contención.
- Un `SAVEPOINT`/`ROLLBACK` no acredita restauración real de base de datos ni mide RPO/RTO.

---

## 2. Escalas y escenarios de carga (`RC-15` / `CF-38`)

Todos los escenarios corren contra un **entorno aislado** (Next producción con `RC12_MINIMAL_RUNTIME=1` + Neon endpoint de pruebas `TEST_DATABASE_URL`, dos empresas sintéticas para validar aislamiento concurrente, proveedores externos deshabilitados).

| Escala | Sucursales activas | Usuarios concurrentes (VUs) | Duración sostenida | Propósito |
| --- | --- | --- | --- | --- |
| **E1 — Cadena inicial** | 3 | 12 (4/sucursal: gerente, supervisor, 2 operadores) | 3 min | Línea base operativa pequeña |
| **E2 — Piloto objetivo** | 8 | 32 (4/sucursal + 4 corporativos: owner, finanzas, compras, RH) | 5 min | Carga representativa del grupo piloto de 8 unidades |
| **E3 — Expansión** | 15 | 60 (4/sucursal + 6 corporativos) | 5 min | Margen de crecimiento (~2x piloto) |

### Mezcla de operaciones (sobre recorridos ya acreditados)
- **45% Lecturas operativas con RLS:** `GET /api/branches`, consulta de inventario/ubicación y listado de excepciones/workflows por sucursal.
- **25% Autenticación y sesiones:** `GET /api/auth/get-session` y ciclos controlados de `sign-in` / `sign-out` entre dos empresas.
- **20% Escrituras operativas críticas:** captura de ventas/corte POS o conteo/movimiento atómico y transición de excepciones (validando serialización e idempotencia).
- **10% Lecturas agregadas / reportes:** consultas consolidadas por empresa/sucursal.

### Métricas crudas y oráculos obligatorios (no se alteran después de medir)
1. **Latencia por tipo de operación:** `p50`, `p95`, `p99` y máximo (ms).
2. **Tasa de error:** `% 5xx` y `% 4xx` inesperados (excluyendo rechazos negativos intencionales de aislamiento).
3. **Oráculos DB post-corrida:**
   - **Cero duplicados** en ventas/consumos, excepciones y sesiones huérfanas.
   - **Integridad monetaria / de stock:** sumas de movimientos y balances exactos contra el registro de peticiones aceptadas (`200`/`201`).
   - **Aislamiento multi-tenant:** 0 filas cruzadas entre Empresa A y Empresa B bajo carga concurrente y pool compartido.

---

## 3. Umbrales propuestos (PENDIENTES DE APROBACIÓN)

> **Importante:** Los valores siguientes son **propuestas iniciales** para discusión con el responsable operativo; deben confirmarse o ajustarse explícitamente antes de ejecutar `RC-15` y `RC-16`.

| Dimensión | Métrica | Propuesta inicial | Decisión del responsable |
| --- | --- | --- | --- |
| **Carga — Lecturas API** | Latencia `p95` (E1 / E2 / E3) | `<= 500 ms` / `<= 800 ms` / `<= 1200 ms` | *Pendiente* |
| **Carga — Escrituras críticas** | Latencia `p95` (E1 / E2 / E3) | `<= 1000 ms` / `<= 1500 ms` / `<= 2500 ms` | *Pendiente* |
| **Carga — Confiabilidad** | Tasa de error `5xx` | `0%` en E1 y E2; `<= 0.5%` en E3 | *Pendiente* |
| **Carga — Integridad** | Duplicados / fugas RLS / descuadres | `0` (estricto en todas las escalas) | *Pendiente* |
| **Recuperación — RPO** | Pérdida máxima de datos aceptable | `<= 5 min` (PITR continuo de Neon) | *Pendiente* |
| **Recuperación — RTO** | Tiempo máximo hasta app operativa tras restore | `<= 30 min` (crear rama PITR + reconectar + smoke) | *Pendiente* |

**Responsable operativo designado:** *Pendiente de confirmación*
**Fecha y registro de aprobación:** *Pendiente*

---

## 4. Protocolo de restauración real (`RC-16` / `CF-39`)

- **Origen de restauración:** Rama de prueba en el proyecto Neon aislado (`TEST_DATABASE_URL`, nunca el endpoint operativo `.env`) con punto de tiempo (`timestamp` / LSN) registrado **antes** de una mutación destructiva controlada en una rama efímera.
- **Destino aislado:** Nueva rama desechable creada mediante Neon Branching / PITR (`neon branches create --parent <origen> --timestamp <t0>` o API oficial de Neon), conectada con el rol mínimo `NOBYPASSRLS`.
- **Tiempos a medir:**
  - `T_branch`: tiempo de creación y disponibilidad de la rama restaurada.
  - `T_verify`: tiempo de conexión, verificación de oráculos y smoke de login.
  - `RTO_efectivo = T_branch + T_verify`; `RPO_efectivo = t_mutacion_controlada - t_recuperado`.
- **Oráculos de integridad antes vs. después:**
  1. Conteo exacto de filas en tablas críticas (`companies`, `branches`, `users`, `sessions`, `storage_locations`, `exceptions`, `inventory_batches`, `sales_entries`).
  2. Cuadre de saldos/cantidades de inventario y snapshots previos al corte `t0`.
  3. Login real con Better Auth + lectura `GET /api/branches` bajo `NOBYPASSRLS` (aislamiento Empresa A vs. Empresa B).
- **Limpieza obligatoria:** Eliminar la rama desechable creada en Neon al finalizar y confirmar su ausencia (`neon branches list` / API).

---

## 5. Herramienta prevista para `RC-15`

- Script dedicado `scripts/cierre-carga.ts` (Node `fetch` concurrente con control de VUs, semilla determinista y exportación de métricas crudas JSON a `.tmp/` + resumen en `tasks/evidencia/2026-12-09/RECONCILIACION/carga.md`), sin dependencias externas pesadas.

## 6. Verificación de este documento

- `node node_modules/tsx/dist/cli.mjs scripts/validate-faltantes.ts` (integridad documental, 0 errores).
- **Puerta de cierre de RC-14:** confirmación explícita del responsable operativo sobre los umbrales de la Sección 3 y el origen/proyecto Neon para `RC-16`.
