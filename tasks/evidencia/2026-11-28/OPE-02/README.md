# Evidencia de aceptación — `OPE-02` (Completar historial de mantenimiento)

- **Fecha:** 2026-11-28
- **Base Git (`HEAD`):** `c2b862b`
- **Ticket:** `OPE-02` — *Completar historial de mantenimiento* (`I / M`, depende de `OPE-01.b`, verificación `V1, V3`).
- **Estado:** `aceptado` en entorno aislado (`V1, V3`).

## Cambios implementados

1. **Motor explicable de historial (`lib/services/equipment-maintenance-analytics.ts`):**
   - `analyzeEquipmentMaintenanceHistory` calcula `totalDowntimeMinutes`, `totalCostCents`, `costToPurchaseRatio`, `correctiveOrEmergencyCount` y `recentRecurrenceCount` en ventana móvil (`recurrenceWindowDays`, default 90 días).
   - Emite `INSUFFICIENT_HISTORY` cuando `completedOrders === 0` (sin historial nunca inventa recomendación), `MAINTAIN`, `REPAIR` o `REPLACE` con `reasons` auditables por equipo.
2. **Endpoint HTTP en alcance (`app/api/equipment/[id]/maintenance/analytics/route.ts`):**
   - `GET /api/equipment/[id]/maintenance/analytics` valida sesión, empresa y alcance de sucursal mediante `resolveEquipmentScope` + `equipmentService.getEquipmentInScope`.

## Verificación ejecutada

| Tipo | Comando | Resultado |
|---|---|---|
| V1 Reglas puras + V3 HTTP | `node node_modules/vitest/vitest.mjs run --configLoader bundle --maxWorkers=1 --pool=threads tests/unit/equipment/ope02-maintenance-analytics.test.ts` | **PASS (3/3)** — `INSUFFICIENT_HISTORY` sin órdenes completadas, `MAINTAIN`, `REPAIR`, `REPLACE` por costo >= 50% o reincidencia crítica + contrato HTTP. |
| ESLint | `node node_modules/eslint/bin/eslint.js lib/services/equipment-maintenance-analytics.ts app/api/equipment/[id]/maintenance/analytics/route.ts tests/unit/equipment/ope02-maintenance-analytics.test.ts` | **PASS (0 errors)** |
