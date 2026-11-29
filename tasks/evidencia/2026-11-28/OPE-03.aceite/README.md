# Evidencia de aceptación — `OPE-03.aceite` (Completar medición de aceite)

- **Fecha:** 2026-11-28
- **Base Git (`HEAD`):** `c2b862b`
- **Ticket:** `OPE-03.aceite` — *Completar medición de aceite* (`I / M`, depende de `OPE-00`, verificación `V1, V3`).
- **Estado:** `aceptado` en entorno aislado (`V1, V3`).

## Cambios implementados

1. **Esquema y migración candidata (`lib/db/schema/oil-measurements.ts`, `drizzle/0174_ope03_oil_measurements.sql`):**
   - Tabla `fryer_oil_measurements` con lectura, unidad (`TPM_PERCENT`, `TEST_STRIP_LEVEL`, `COLOR_SCALE`), límite vigente congelado (`max_allowed_value`), `out_of_range`, `action_required`, `action_exception_id`, recambio con responsable obligatorio (`oil_replaced`, `replaced_by`, `replaced_at`), evidencia (`evidence_id`, `evidence_url`), RLS (`ENABLE` + `FORCE`) y `GRANT` condicional a `pulso_app`.
2. **Reglas puras, servicio y API (`lib/services/oil-measurement-rules.ts`, `lib/services/oil-measurement-service.ts`, `app/api/operations/oil-measurements/route.ts`):**
   - Evalúa fuera de rango contra límite vigente, genera acción canónica en `exceptions` (`subjectType: "oil_quality"`) cuando está fuera de rango sin recambio inmediato, exige responsable en recambio y conserva historial con evidencia.
   - `GET`/`POST`/`PATCH /api/operations/oil-measurements` aplica `resolveBranchScope` y `enforceBranchScope` (`403` en sucursal ajena).

## Verificación ejecutada

| Tipo | Comando | Resultado |
|---|---|---|
| V1 Reglas puras + V3 HTTP | `node node_modules/vitest/vitest.mjs run --configLoader bundle --maxWorkers=1 --pool=threads tests/unit/operations/ope03-oil-measurements.test.ts` | **PASS (2/2)** — evaluación TPM/límites/severidades, validación de responsable en recambio, POST/PATCH/GET con evidencia y bloqueo `403` a otra sucursal. |
| ESLint | `node node_modules/eslint/bin/eslint.js lib/db/schema/oil-measurements.ts lib/services/oil-measurement-rules.ts lib/services/oil-measurement-service.ts app/api/operations/oil-measurements/route.ts tests/unit/operations/ope03-oil-measurements.test.ts` | **PASS (0 errors)** |

## Límites explícitos

- La migración candidata `0174_ope03_oil_measurements.sql` no está aplicada a operativo (`OPS-03`).
