# Evidencia de aceptación — `CMP-01` (Cerrar planes correctivos con historial)

- **Fecha:** 2026-11-28
- **Base Git (`HEAD`):** `f293ed18904ebbaf620d01414e370e3c774432ee`
- **Ticket:** `CMP-01` — *Cerrar planes correctivos con historial* (`I / M`, depende de `OPE-00, EXC-03.a, EVI-02.b`, verificación `V2, V3`).
- **Estado:** `aceptado` en entorno aislado (`V2, V3`).

## Cambios implementados

- Esquema y migración candidata: `lib/db/schema/corrective-plans.ts`, `drizzle/0177_cmp01_corrective_plan_history.sql` (`corrective_plan_events` append-only con checks de cierre/reapertura y RLS `ENABLE`/`FORCE`).
- Servicio y API: `lib/services/corrective-plan-service.ts`, `app/api/compliance/action-plans/[id]/lifecycle/route.ts` (`GET`/`POST` `CLOSE`/`REOPEN`).
- Exige acción documentada, evidencia verificada de la misma empresa (`409`) y verificador independiente (`403`); la reapertura conserva toda la historia previa; el cierre del plan nunca cierra automáticamente excepciones canónicas asociadas.

## Verificación ejecutada

- V3 HTTP: `tests/unit/operations/ope03-handoff-cmp01-http-v3.test.ts` — **PASS**.
- V2 Neon PostgreSQL real (`f6_<hex>` con `0177`): `tests/integration/frente6-handoff-cmp01-db.test.ts` — **PASS**.
- ESLint: **PASS (0 errors)**.
