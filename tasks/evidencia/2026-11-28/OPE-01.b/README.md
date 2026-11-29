# Evidencia de aceptación — `OPE-01.b` (Generar órdenes de forma durable)

- **Fecha:** 2026-11-28
- **Base Git (`HEAD`):** `552488c`
- **Ticket:** `OPE-01.b` — *Generar órdenes de forma durable* (`I / M`, depende de `OPE-01.a`, verificación `V1, V2`).
- **Estado:** `aceptado` en entorno aislado (`V1, V2`).

## Cambios implementados

1. **Clave única por programación/ocurrencia (`drizzle/0173_ope01_maintenance_recurrence.sql`, `lib/db/schema/equipment.ts`):**
   - Añade `schedule_id`, `occurrence_key`, `assignee_id` y `zone` a `equipment_maintenance_history` con índice único parcial `(company_id, schedule_id, occurrence_key)`.
2. **Generación durable e idempotente (`lib/services/maintenance-schedule-service.ts`, `lib/inngest/functions/cron-maintenance-schedules.ts`, `lib/inngest/functions/index.ts`):**
   - `generateDueMaintenanceOrders` bloquea cada programación vencida `FOR UPDATE`, inserta la orden con `ON CONFLICT DO NOTHING` por `(company_id, schedule_id, occurrence_key)` y avanza `lastExecutedDate` / `nextScheduledDate` en la misma transacción.
   - `completeScheduledMaintenanceOrder` aplica la regla explícita de siguiente ocurrencia (`SCHEDULED_DATE` o `COMPLETED_DATE`) y desactiva la programación si la siguiente fecha excede `effectiveUntil`.
   - Función Inngest `cronMaintenanceSchedules` (cron horario, `retries: 3`) expuesta vía `app/api/inngest/route.ts`.

## Verificación ejecutada

| Tipo | Comando | Resultado |
|---|---|---|
| V1 Reglas puras | `node node_modules/vitest/vitest.mjs run --configLoader bundle --maxWorkers=1 --pool=threads tests/unit/equipment/ope01-maintenance-schedules.test.ts` | **PASS (3/3)** — clave determinista `scheduleId:YYYY-MM-DD`, avance por frecuencia, anclaje `SCHEDULED_DATE`/`COMPLETED_DATE` y desactivación al vencer `effectiveUntil`. |
| V2 Neon PostgreSQL real (esquema efímero `ope01_<hex>` con `0173`) | `node node_modules/vitest/vitest.mjs run --config vitest.integration.config.ts tests/integration/ope01-maintenance-schedules-db.test.ts` | **PASS (1/1)** — generación concurrente (2 workers → exactamente 1 orden), simulación de caída y reintento (`created: 0, skippedDuplicate: 1`, 0 duplicados) y cierre explícito con desactivación al vencer `effectiveUntil`. |
| ESLint | `node node_modules/eslint/bin/eslint.js lib/services/maintenance-schedule-rules.ts lib/services/maintenance-schedule-service.ts lib/inngest/functions/cron-maintenance-schedules.ts lib/inngest/functions/index.ts tests/integration/ope01-maintenance-schedules-db.test.ts` | **PASS (0 errors)** |

## Límites explícitos

- La migración candidata `0173_ope01_maintenance_recurrence.sql` se probó únicamente en esquema efímero aislado; no está aplicada a operativo (`OPS-03`).
