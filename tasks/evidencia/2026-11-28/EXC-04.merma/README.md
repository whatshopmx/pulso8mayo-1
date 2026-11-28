# Evidencia de aceptación — `EXC-04.merma` (Completar excepción de merma)

- **Fecha:** 2026-11-28
- **Base Git (`HEAD`):** `b7e0d771c922580f230ba55f29b681e122403be9` (+ cambios locales de `INV-04` y `EXC-04.merma`)
- **Ticket:** `EXC-04.merma` — *Completar excepción de merma* (`I / M`, depende de `EXC-03.b, INV-04`, verificación `V1, V2`).
- **Estado:** `aceptado` en entorno aislado (`V1, V2`).

## Cambios implementados

1. **Reglas puras (`lib/services/waste-exception-rules.ts`):**
   - Evaluación de umbral versionado (`ruleVersion`) sobre snapshots congelados `INV-04` (`evaluatePeriodWasteThreshold`: `wastePercentBps` vs umbral) y sobre eventos individuales de `inventory_waste` (`evaluateWasteEventThreshold`: pérdida `>=` umbral o `yieldFlagged`, excluyendo consumo interno `STAFF`/`COURTESY`).
   - Claves deterministas por hecho (`period:{branchId}:{start}:{end}` y `waste:{wasteId}`) para garantizar idempotencia.
   - Resolución determinista de responsable (`resolveWasteExceptionOwnerId`, rol `>= GERENTE` distinto de quien registró) y validación de cierre obligatorio con evidencia (`validateWasteExceptionClosure`).
2. **Servicio canónico y adaptador (`lib/services/waste-exception-service.ts`, `lib/services/exception-adapters/waste-threshold.ts`, `lib/services/exception-adapters/index.ts`):**
   - `raisePeriodWasteException`, `raiseEventWasteException` y `syncCompanyWasteExceptions` registran excepciones `waste_threshold` sin duplicar ante repeticiones ni reabrir excepciones ya terminales (`CLOSED`/`CANCELLED`), conservando `ownerId`, `ruleVersion` y `ruleSnapshot`.
   - `closeWasteExceptionWithEvidence` verifica existencia y pertenencia multi-tenant de la evidencia en `evidence` (rechaza con `409` sin evidencia o con evidencia ajena), cierra la excepción vinculando `evidenceId` + `resolution` y registra auditoría crítica `AUD-02` dentro de la misma transacción.
   - `wasteThresholdAdapter` registrado en `EXCEPTION_ADAPTERS` (13 adaptadores).

## Verificación ejecutada

| Tipo | Comando | Resultado |
|---|---|---|
| V1 Reglas puras y regresión adaptadores | `node node_modules/vitest/vitest.mjs run --configLoader bundle --maxWorkers=1 --pool=threads tests/unit/inventory/exc04-merma.test.ts lib/services/__tests__/exception-adapters.test.ts` | **PASS (14/14)** — umbrales versionados, exclusión `STAFF`/`COURTESY`, owner determinista, cierre con evidencia y 13 adaptadores en `runExceptionAdapters`. |
| V2 Neon PostgreSQL real (esquema efímero aislado `exc04m_<hex>`) | `node node_modules/vitest/vitest.mjs run --config vitest.integration.config.ts tests/integration/exc04-merma-db.test.ts` | **PASS (1/1)** — snapshot `INV-04` (9.09% > 3%) + merma real ($700 > $500) generan 2 excepciones (0 para `STAFF`) con `ruleVersion=1` y `ownerId`; repetición directa y por adaptador produce 0 duplicados; cierre sin evidencia o con evidencia de empresa B devuelve `409`; cierre con evidencia de empresa A marca `CLOSED` + `AUD-02`; repetición posterior conserva `CLOSED` sin duplicar. |
| ESLint | `node node_modules/eslint/bin/eslint.js lib/services/waste-exception-rules.ts lib/services/waste-exception-service.ts lib/services/exception-adapters/waste-threshold.ts lib/services/exception-adapters/index.ts tests/unit/inventory/exc04-merma.test.ts tests/integration/exc04-merma-db.test.ts` | **PASS (0 errors)** |

## Límites explícitos

- La prueba V2 corre sobre esquema efímero aislado (`exc04m_<hex>`) en Neon sin mutar `public` ni aplicar migraciones en producción (`OPS-03`).
- El cierre de filas de la matriz permanece reservado a `VAL-01` / `VAL-03`.
