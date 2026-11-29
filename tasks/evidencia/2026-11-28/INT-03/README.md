# Evidencia de aceptación — `INT-03` (Aceptar corte → mix → settlement → depósito)

- **Fecha:** 2026-11-28
- **Base Git (`HEAD`):** `2d4a20a2eb02a26e963f554026b7bd22b2a5fd69`
- **Ticket:** `INT-03` (`A / M`, verificación `V2, V3`).
- **Estado:** `aceptado` en entorno aislado (`V2, V3`).

## Verificación ejecutada

- `evaluateCutToDepositChain` (`lib/services/channel-import-service.ts`) + V3 (`tests/unit/finance/puerta7-fin07-int-v1-v3.test.ts`) + V2 Neon (`tests/integration/puerta7-int-db.test.ts`) — **PASS**: cada etapa conserva identidad/fecha/importe, repetición no duplica, y depósitos discrepantes o ambiguos quedan gestionables (`DISCREPANT`, `AMBIGUOUS_DEPOSIT`).
- ESLint: **PASS (0 errors)**.
