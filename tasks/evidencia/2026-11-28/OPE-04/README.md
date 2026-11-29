# Evidencia de aceptación — `OPE-04` (Capturar disponibilidad delivery)

- **Fecha:** 2026-11-28
- **Base Git (`HEAD`):** `f293ed18904ebbaf620d01414e370e3c774432ee`
- **Ticket:** `OPE-04` — *Capturar disponibilidad delivery* (`I / M`, depende de `OPE-00`, verificación `V1, V3`).
- **Estado:** `aceptado` en entorno aislado (`V1, V3`).

## Cambios implementados

- Esquema y migración candidata: `lib/db/schema/delivery-availability.ts`, `drizzle/0176_ope04_delivery_availability.sql` (`delivery_channel_availability` con `control_mode = 'MANUAL_REPORTED'`, check de motivo para `OFFLINE` y RLS `ENABLE`/`FORCE`).
- Reglas, servicio y API: `lib/services/delivery-availability-rules.ts`, `lib/services/delivery-availability-service.ts`, `app/api/operations/delivery-availability/route.ts` (`GET`/`POST` con `enforceBranchScope`, alerta por umbral en `exceptions` y `remoteControlVerified: false`).

## Verificación ejecutada

- V1 + V3 HTTP: `tests/unit/operations/ope04-delivery-availability.test.ts` — **PASS (2/2)**.
- ESLint: **PASS (0 errors)**.
