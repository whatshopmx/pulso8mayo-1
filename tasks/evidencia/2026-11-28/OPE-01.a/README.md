# Evidencia de aceptación — `OPE-01.a` (Completar configuración de recurrencias)

- **Fecha:** 2026-11-28
- **Base Git (`HEAD`):** `552488c`
- **Ticket:** `OPE-01.a` — *Completar configuración de recurrencias* (`I / M`, depende de `OPE-00, SEC-00`, verificación `V1, V3`).
- **Estado:** `aceptado` en entorno aislado (`V1, V3`).

## Cambios implementados

1. **Esquema y migración candidata (`lib/db/schema/equipment.ts`, `drizzle/0173_ope01_maintenance_recurrence.sql`):**
   - Extiende `equipment_maintenance_schedules` con `zone`, `assignee_id`, `effective_from`, `effective_until`, índice de vencimiento, RLS (`ENABLE` + `FORCE` + política multi-tenant) y `GRANT` condicional a `pulso_app`.
2. **Reglas puras, servicio y API (`lib/services/maintenance-schedule-rules.ts`, `lib/services/maintenance-schedule-service.ts`, `app/api/equipment/maintenance/schedules/route.ts`):**
   - `validateMaintenanceScheduleInput` rechaza frecuencias/tipos inválidos, `CUSTOM` sin `customDays`, horas inválidas, fechas inválidas y vigencia invertida o fuera de rango.
   - `createMaintenanceSchedule` / `updateMaintenanceSchedule` / `listMaintenanceSchedules` verifican pertenencia del equipo a `(companyId, branchId)` (`404` si es de otra empresa, `403` si es de otra sucursal) y validez del responsable en la misma empresa.
   - `GET`/`POST`/`PATCH /api/equipment/maintenance/schedules` exige rol de mando (`SUPER_ADMIN`, `OWNER`, `ADMIN`, `GERENTE`, `SUPERVISOR`) y `enforceBranchScope`.

## Verificación ejecutada

| Tipo | Comando | Resultado |
|---|---|---|
| V1 Reglas puras + V3 HTTP | `node node_modules/vitest/vitest.mjs run --configLoader bundle --maxWorkers=1 --pool=threads tests/unit/equipment/ope01-maintenance-schedules.test.ts` | **PASS (3/3)** — validación de fechas/vigencia/CUSTOM/horas, creación/lectura/edición en sucursal propia, bloqueo `403` a otra sucursal y `EMPLEADO`, `400` en fechas inválidas. |
| V2 Neon PostgreSQL real | `node node_modules/vitest/vitest.mjs run --config vitest.integration.config.ts tests/integration/ope01-maintenance-schedules-db.test.ts` | **PASS (1/1)** — `403` en equipo de otra sucursal, `404` en equipo de otra empresa, persistencia de zona/responsable/vigencia. |
| ESLint | `node node_modules/eslint/bin/eslint.js lib/db/schema/equipment.ts lib/services/maintenance-schedule-rules.ts lib/services/maintenance-schedule-service.ts app/api/equipment/maintenance/schedules/route.ts tests/unit/equipment/ope01-maintenance-schedules.test.ts` | **PASS (0 errors)** |

## Límites explícitos

- La migración candidata `0173_ope01_maintenance_recurrence.sql` se probó únicamente en esquema efímero aislado; no está aplicada a operativo (`OPS-03`).
