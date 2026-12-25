# G-REC-TEMP y G-REC-VAL — Temperatura exigible, excepciones autorizadas y conservación de valor en conversión de recepción

- **Fecha:** 2026-12-24
- **Alcance (2 archivos de código/prueba):**
  1. `lib/services/receiving-service.ts`:
     - **`G-REC-TEMP`:** Convierte errores de pre-flight a `ApiError` tipados (`400` lectura faltante en refrigerado/congelado, `403` excepción sin permiso `inventory:update`, `404` ítem o factura de otra empresa); valida pertenencia al tenant (`item.companyId === companyId` e `invoices.companyId === companyId`) antes de escribir; registra `temperatureExceptionAuthorizedBy` junto a `temperatureExceptionReason` y `temperatureReadingMissing` en `supplierBatchInfo`.
     - **`G-REC-VAL`:** Convierte falta de conversión de unidad a `ApiError.badRequest` (`400`); persiste `originalQuantity`, `originalUnit`, `originalUnitCostCents` y `conversionFactor` en `supplierBatchInfo`; usa `converted.totalCents` en `receivingReportItems.lineTotal` evitando deriva de redondeo en conversiones con cociente no entero (ej. 3 cajas × 3 kg @ $10.00/caja = 3000 centavos exactos, no 2997).
  2. `tests/unit/receiving/g-rec-temp-val-acceptance.test.ts` — Regresión TDD para `G-REC-TEMP` y `G-REC-VAL` (4 casos).

## Evidencia de verificación
- **RED:** `node node_modules/vitest/vitest.mjs run tests/unit/receiving/g-rec-temp-val-acceptance.test.ts` -> 4 fallos / 0 pasan.
- **GREEN:** `node node_modules/vitest/vitest.mjs run tests/unit/receiving/g-rec-temp-val-acceptance.test.ts lib/services/__tests__/receiving-cost.test.ts lib/services/__tests__/receiving-temperature.test.ts tests/unit/inventory/receiving-atomicity.test.ts tests/unit/inventory/receiving-idempotency.test.ts` -> **38/38** pasan (`5` archivos).
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en `tests/unit/receiving/g-rec-temp-val-acceptance.test.ts`.

## Límites
- Cierre técnico aislado (V1); no sustituye aceptación operativa en entorno desplegado ni piloto (`RC-18`/`RC-19`).
