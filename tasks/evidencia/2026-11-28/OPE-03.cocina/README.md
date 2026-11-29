# Evidencia de aceptación — `OPE-03.cocina` (Aceptar rutina de cocina)

- **Fecha:** 2026-11-28
- **Base Git (`HEAD`):** `c2b862b`
- **Ticket:** `OPE-03.cocina` — *Aceptar rutina de cocina* (`A / M`, depende de `OPE-00`, verificación `V3`).
- **Estado:** `aceptado` en entorno aislado (`V3`).

## Cambios y validación implementados

1. **Evaluador estricto de cumplimiento de rutinas (`lib/services/operational-routine-compliance.ts`):**
   - `evaluateOperationalRoutineCompliance` garantiza que una plantilla sin ejecución (`instance === null`) nunca acredita cumplimiento (`NOT_EXECUTED`), exige estación, responsable, alcance de sucursal, pasos completados sin rechazos, evidencia real en pasos obligatorios y verificador independiente (`verifiedBy !== assigneeId`).
2. **Suite de aceptación V3 (`tests/unit/operations/ope03-kitchen-routine-v3.test.ts`):**
   - Acredita los 4 escenarios exigidos para la rutina de cocina (`tpl-apertura-restaurante-v1`): plantilla sola rechazada, evidencia faltante rechazada, auto-verificación rechazada y ejecución real con estación + responsable + evidencia + verificador independiente aprobada (`COMPLIANT`).

## Verificación ejecutada

| Tipo | Comando | Resultado |
|---|---|---|
| V3 Aceptación rutina cocina | `node node_modules/vitest/vitest.mjs run --configLoader bundle --maxWorkers=1 --pool=threads tests/unit/operations/ope03-kitchen-routine-v3.test.ts` | **PASS (3/3)** |
| ESLint | `node node_modules/eslint/bin/eslint.js lib/services/operational-routine-compliance.ts tests/unit/operations/ope03-kitchen-routine-v3.test.ts` | **PASS (0 errors)** |
