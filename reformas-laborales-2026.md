# Adaptación Reformas Laborales México 2026-2030 (Pulso HORECA)

> Revisión LEG-03 (2026-12-05): se separan explícitamente **ley vigente**, **disposición secundaria pendiente**, **política interna configurable** e **iniciativa legislativa**. Los conteos de pruebas provienen de ejecuciones reales; no se usan metas artificiales.

## Clasificación legal vigente (`lib/company/labor-reform-status-catalog.ts`)

| Frente | Estatus | Tratamiento en Pulso |
|---|---|---|
| Reducción de jornada 48h→40h (DOF 1-may-2026) | `LAW` | Regla por vigencia (`labor_law_calendar_rules`) de solo lectura + overrides más restrictivos en `operating-config` (`LEG-01`). |
| Ley Silla (LFT Art. 132/133) | `LAW` | Evaluación de bipedestación/pausas (`ley-silla-service.ts`) y plantilla de inspección; integración persistente/API/UI en `REF-01`. |
| Registro electrónico de jornada (Art. 132 fr. XXXIV, vigor 1-ene-2027) | `LAW_PENDING_SECONDARY` | Captura de preparación por sucursal (`OFF` / `WIRING` / `READY`) en `electronic_registry_readiness` (`LEG-02`). `OFF`/vacío no bloquea operación. |
| Eventos fuera de jornada / descanso compensatorio | `POLICY` | Política interna configurable de empresa (`off-hours-event-service.ts`), nunca presentada como ley obligatoria (`REF-02`). |
| Licencias de salud mental | `PENDING_INITIATIVE` / `POLICY` | Política/iniciativa explícita (`mental-health-leave-service.ts`), sin sobreescribir reglas legales vigentes (`REF-03`). |
| Prima de sustitución por IA (+2 meses) | `PENDING_INITIATIVE` | Cálculo separado en simulación de finiquito (`ai-severance-calculator.ts`); nunca incrementa importes legales exigibles automáticamente (`REF-04`/`REF-05`). |
| Aguinaldo 30 días | `PENDING_INITIATIVE` | La ley vigente sigue en **15 días** (LFT Art. 87). |

## Tasks base (cálculo puro y validadores)
- [x] Task 1: `lib/services/labor-calendar-rules.ts` (48h/2026, 46h/2027, 44h/2028, 42h/2029, 40h/2030) y escalonamiento de horas extra.
- [x] Task 2: `lib/labor-validation.ts` y `lib/services/lft-conflict-detector.ts` con límites dinámicos por año efectivo.
- [x] Task 3–9: Servicios puros de reformas (`ley-silla-service.ts`, `mental-health-leave-service.ts`, `salary-transparency-service.ts`, `off-hours-event-service.ts`, `ai-severance-calculator.ts`).
- [x] `LEG-01`: Lectura de ley vigente con fuente DOF y overrides laborales más restrictivos validados server-side y auditados en `operating-config`.
- [x] `LEG-02`: Captura y lectura por sucursal de `electronic_registry_readiness` (`OFF`/`WIRING`/`READY`) con auditoría y alcance multi-tenant.
- [x] `LEG-03`: Regresiones de límites Art. 66/68 y separación explícita ley/política/iniciativa.
- [x] `REF-01`: Persistencia (`0192_ref01_ley_silla.sql`), API `/api/compliance/ley-silla` y panel UI `LeySillaPanel`.
- [x] `REF-02`: Persistencia (`0193_ref02_off_hours_events.sql`) y API `/api/labor/off-hours-events` como política interna (`POLICY`).
- [x] `REF-03`: Solicitudes de salud mental reutilizando `leave_requests`/`leave_types` con candado de concurrencia y `/api/labor/mental-health-leave`.
- [x] `REF-04` / `REF-05`: Historial auditable de finiquitos (`0194_ref04_severance_simulations.sql`), separación de prima IA opcional, `/api/labor/severance` y vínculo idempotente en `PUT /api/employees/[id]`.
- [x] `REF-06`: Cron Inngest `cronLaborReformReminders` con reloj controlado y deduplicación por evento/destinatario/ventana.

## Verificación real ejecutada (2026-12-05)
- `lib/__tests__/labor-validation.test.ts` — 61 passed
- `lib/__tests__/labor-reforms-2026.test.ts` — 13 passed
- `lib/__tests__/labor-reforms-batch2.test.ts` — 5 passed
- `lib/__tests__/labor-reforms-batch3.test.ts` — 8 passed
- `lib/__tests__/labor-rules-resolver.test.ts` — 18 passed
- `tests/unit/labor/leg01-labor-overrides.test.ts` — 5 passed
- `tests/unit/compliance/leg02-electronic-registry.test.ts` — 4 passed
- `tests/unit/labor/leg03-art66-68-boundaries.test.ts` — 3 passed
- `tests/unit/compliance/ref01-ley-silla.test.ts` — 3 passed
- `tests/unit/labor/ref02-off-hours-events.test.ts` — 3 passed
- `tests/unit/labor/ref03-mental-health-leave.test.ts` — 3 passed
- `tests/unit/labor/ref04-ref05-severance.test.ts` — 2 passed
- `tests/unit/labor/ref06-reform-reminders.test.ts` — 1 passed
