# Evidencia de aceptación — `INV-03` (Completar conteo → revisión → ajuste)

- **Fecha:** 2026-11-28
- **Base Git (`HEAD`):** `b7e0d771c922580f230ba55f29b681e122403be9` (+ cambios locales de `INV-03`)
- **Ticket:** `INV-03` — *Completar conteo → revisión → ajuste* (`I / M`, depende de `PROD-02, AUD-02`, verificación `V2, V3`).
- **Estado:** `aceptado` en entorno aislado (`V2, V3`).

## Cambios implementados

1. **Servicio transaccional y guardas de integridad (`lib/services/stock-count-service.ts`, `lib/services/inventory-service.ts`):**
   - `completeStockCount` calcula `countVersion`, huella determinista SHA-256 `reviewFingerprint` (`computeStockCountReviewFingerprint`), registra `completedBy` y deja `adjustmentsStatus: "PENDING"` sin mover stock.
   - `applyStockCountAdjustments` (flujo por lote `applyLotAdjustments` y flujo legado por producto) ejecuta bajo `db.transaction` con bloqueo `FOR UPDATE`:
     - **Segregación de funciones (`403`):** quien realizó o cerró el conteo (`assigneeId` / `completedBy`) no puede aprobarlo ni aplicarlo.
     - **Versión y huella revisada (`409`):** valida `expectedVersion` y `expectedFingerprint`.
     - **Ajuste único e idempotencia:** una segunda llamada o carrera simultánea devuelve `alreadyApplied: true` sin duplicar movimientos ni auditoría.
     - **Conteo obsoleto (`409`):** bloquea si hubo movimientos posteriores al inicio del conteo o si el saldo vivo difiere del capturado (nunca pisa un saldo nuevo).
     - **Lotes heredados H01 (`409`):** evalúa cada lote con `lockAndEvaluateBatchForOvercount`; si tiene anomalía H01 sin corregir, exige protocolo `REC-03B` antes de ajustar.
     - **Auditoría crítica obligatoria (`AUD-02`):** exige resolver `companyId` y registra `AuditService.logCriticalInventoryAction(..., tx)` dentro de la misma transacción.
2. **Contrato HTTP y UI de revisión (`app/api/inventory/stock-count/[id]/route.ts`, `app/dashboard/inventory/stock-count/[id]/results/page.tsx`, `approve-adjustments.tsx`):**
   - `POST /api/inventory/stock-count/[id]` (`action: "applyAdjustments"`) acepta `expectedVersion`, `expectedFingerprint` y `reason`, y exige `requireReviewAccess()`.
   - La pantalla de resultados propaga `countVersion`, `reviewFingerprint` e `isCounter`; deshabilita la autoaprobación del contador, captura motivo opcional y recarga la vista ante `409 Conflict`.

## Verificación ejecutada

| Tipo | Comando | Resultado |
|---|---|---|
| V1 / V3 HTTP y servicio | `node node_modules/vitest/vitest.mjs run --configLoader bundle --maxWorkers=1 --pool=threads tests/unit/workflows/stock-count-adjustments.test.ts tests/unit/workflows/stock-count-route.test.ts` | **PASS (16/16)** — segregación 403, versión/huella 409, conteo obsoleto (lote y legado) 409, lote H01 → REC-03B 409, auditoría `AUD-02` obligatoria y contrato HTTP. |
| V2 Neon PostgreSQL real (base desechable aislada) | `node node_modules/vitest/vitest.mjs run --config vitest.integration.config.ts tests/integration/inv03-stock-count-db.test.ts` | **PASS (1/1)** — segregación 403, versión/huella 409, aprobación concurrente (2 llamadas simultáneas → 1 aplicada + 1 `alreadyApplied: true`, saldos exactos, 2 `ADJUSTMENT`, 1 `AUD-02`), conteo obsoleto con movimiento posterior 409 sin pisar saldo y lote H01 bloqueado con `REC-03B`. |
| ESLint | `node node_modules/eslint/bin/eslint.js lib/services/stock-count-service.ts app/dashboard/inventory/stock-count/[id]/results/approve-adjustments.tsx app/dashboard/inventory/stock-count/[id]/results/page.tsx tests/unit/workflows/stock-count-adjustments.test.ts tests/integration/inv03-stock-count-db.test.ts` | **PASS (0 errors)** |

## Límites explícitos

- La prueba V2 corre en una base desechable del proyecto Neon aislado (`TEST_DATABASE_URL`), sin mutar la base operativa (`OPS-03`).
- El cierre de filas de la matriz permanece reservado a `VAL-01` / `VAL-03`.
