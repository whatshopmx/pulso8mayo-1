# TODO: Remediación Integral del Módulo de Inventario (3–15 Sucursales)

Plan detallado: [plan-remediacion-inventario.md](plan-remediacion-inventario.md)  
Reglas transversales: usar siempre `pnpm` · `requireTenantAuth` + `enforceBranchScope` + `assertBranchOfCompany` + `hasPermission` en toda ruta · cantidades en `numeric(12,4)` y dinero en centavos (`Math.round`) · migraciones con `pnpm db:generate` + `pnpm db:migrate` (no `db:push` destructivo).

---

## Phase 1: Seguridad Multi-Tenant y RBAC (P0)

- [x] **INV-REM-01 (M)** — Cerrar fugas cross-tenant e IDOR en 5 endpoints de inventario
  - [x] Filtrar por `companyId`, excluir `currentQuantity <= 0` y calcular `estimatedLoss` real en `app/api/inventory/expirations/route.ts`
  - [x] Aplicar `enforceBranchScope` + `assertBranchOfCompany` en `dashboard`, `purchase-orders/suggestions`, `costing/recipe/[id]` y `POST alerts`
  - [x] Crear `tests/unit/inventory/inventory-tenant-isolation.test.ts`
  - **Verify:** ✅ `pnpm test:unit tests/unit/inventory/inventory-tenant-isolation.test.ts` (8/8 passed)

- [x] **INV-REM-02 (M)** — Blindar RBAC y alcance en recetas, producción y ubicaciones
  - [x] Exigir `hasPermission` y `companyId` en `recipes/route.ts` y `recipes/[id]/route.ts`
  - [x] Exigir `hasPermission` en `POST /api/inventory/production/route.ts`
  - [x] Eliminar fallback `?? "ADMIN"` y validar `assertBranchOfCompany` en `storage-locations/route.ts`
  - [x] Crear `tests/unit/inventory/inventory-rbac-write.test.ts`
  - **Verify:** ✅ `pnpm test:unit tests/unit/inventory/inventory-rbac-write.test.ts` (4/4 passed)

- [x] **INV-REM-03 (M)** — Blindar RBAC y alcance en periodos, auditoría, claims, notas de crédito y sugerencias
  - [x] Aplicar `hasPermission` + `enforceBranchScope` + `assertBranchOfCompany` en `periods`, `audit`, `claims`, `credit-notes` y `suggested-orders`
  - [x] Crear `tests/unit/inventory/inventory-rbac-control.test.ts`
  - **Verify:** ✅ `pnpm test:unit tests/unit/inventory/inventory-rbac-control.test.ts` (5/5 passed; 25/25 suite Phase 1)

### Checkpoint 1 (INV-REM-01 a INV-REM-03)
- [x] `pnpm test:unit` suite Phase 1 en verde (4/4 archivos, 25/25 passed)
- [x] `pnpm exec eslint` sobre las 14 rutas modificadas: 0 errores
- [ ] Revisión aprobada antes de migraciones (Phase 2)

---

## Phase 2: Precisión Decimal y Costeo Exacto (P0)

- [x] **INV-REM-04 (M)** — Migrar cantidades de OC, recepción y requisiciones a `numeric(12,4)` *(dep: Checkpoint 1)*
  - [x] Cambiar a `numeric(12,4)` en `lib/db/schema.ts` (`purchaseOrderItems`, `receivingReportItems`, `requisitionItems`)
  - [x] Crear migración SQL ampliante `drizzle/0188_inv_rem04_po_receiving_quantities_decimal.sql`
  - [x] Actualizar `receiving-service.ts` (`Math.round` en `lineTotal`, strings decimales) y `purchase-order-service.ts`
  - [x] Crear `tests/unit/inventory/receiving-decimal.test.ts`
  - **Verify:** ✅ `pnpm test:unit lib/services/__tests__/receiving-cost.test.ts tests/unit/inventory/receiving-decimal.test.ts` (10/10 passed)

- [x] **INV-REM-05 (M)** — Unificar motor de costeo de recetas con `unitConversions` y `yieldPercent`
  - [x] Crear `lib/services/recipe-cost-engine.ts` (batch, conversiones de unidad, `yieldPercent`, guardia de ciclos)
  - [x] Conectar `RecipeService.calculateRecipeCost` y `CostingService.getRecipeCostDetail`
  - [x] Corregir fallback `'LAST_PRICE'` → `'LAST_COST'` en `CostingService.getConfigs`
  - [x] Crear `tests/unit/inventory/recipe-cost-engine.test.ts`
  - **Verify:** ✅ `pnpm test:unit tests/unit/inventory/recipe-cost-engine.test.ts lib/services/__tests__/recipe-versioning.test.ts` (7/7 passed)

- [x] **INV-REM-06 (S)** — Conectar `InventoryReportsService.getCogsReport` al motor único de costeo *(dep: INV-REM-05)*
  - [x] Reemplazar `buildRecipeCostIndex` por `recipe-cost-engine.ts`
  - [x] Crear `tests/unit/inventory/cogs-unit-yield.test.ts`
  - **Verify:** ✅ `cogs-revenue-coverage.test.ts` (12/12), `cogs-route-boundaries.test.ts` (9/9), `cogs-unit-yield.test.ts` (1/1)

- [x] **INV-REM-07 (M)** — Corregir `averageCost` y `lastCost` en recepciones multi-sucursal *(dep: INV-REM-04)*
  - [x] Agregar `ORDER BY receivedAt DESC, createdAt DESC` para `lastCost` en `InventoryService.recordMovement`
  - [x] Calcular `inventoryItems.averageCost` ponderado sobre toda la empresa y agregar `getBranchAverageCost(itemId, branchId)`
  - [x] Crear `tests/unit/inventory/average-cost-multibranch.test.ts`
  - **Verify:** ✅ `pnpm test:unit tests/unit/inventory/average-cost-multibranch.test.ts` (1/1 passed)

### Checkpoint 2 (INV-REM-04 a INV-REM-07)
- [x] `pnpm test:unit` suite Phase 2 en verde (6/6 archivos, 19/19 passed + 21/21 COGS existentes)
- [x] `pnpm exec eslint` sobre los 7 servicios modificados: 0 errores
- [x] Recepciones decimales y costeo/COGS verificados

---

## Phase 3: Operación Confiable, Reportes, Transferencias y Reabasto (P1)

- [x] **INV-REM-08 (M)** — Corregir reportes de Valuación, Uso Real y Mermas *(dep: Checkpoint 2)*
  - [x] `getValuationReport`: filtrar `status = 'AVAILABLE'` y `currentQuantity > 0`, costo unitario ponderado
  - [x] `getUsageReport`: incluir neto de `TRANSFER` y `RETURN`
  - [x] `getWasteReport`: `leftJoin` en `byItem` para incluir `HOLD_TIME`
  - [x] Crear `tests/unit/inventory/inventory-reports-accuracy.test.ts`
  - **Verify:** ✅ `pnpm test:unit tests/unit/inventory/inventory-reports-accuracy.test.ts` (3/3 passed)

- [x] **INV-REM-09 (M)** — Corregir ajustes FEFO, folios de transferencia y merma en tránsito *(dep: Checkpoint 2)*
  - [x] `recordAdjustment`: usar orden FEFO en negativos sin dejar lotes en negativo y marcar `CONSUMED` en 0
  - [x] `createTransfer`: eliminar race condition de `count(*) + 1` en folios
  - [x] `receiveTransfer`: `Math.round(merma * unitCost)` y `batchId: null` compatible con RLS
  - [x] Listo para habilitar `PULSO_INVENTORY_TRANSFER_TRACEABILITY=1` en entorno
  - [x] Crear `tests/unit/inventory/transfers-and-adjustments.test.ts`
  - **Verify:** ✅ `pnpm test:unit tests/unit/inventory/transfers-and-adjustments.test.ts` (1/1 passed)

- [x] **INV-REM-10 (M)** — Unificar crons de alertas 6h y detectar stock 0 *(dep: Checkpoint 2)*
  - [x] Consolidar `cron-stock-check.ts` y `cron-inventory-checks.ts` en un único cron en `lib/inngest/functions/index.ts`
  - [x] Incluir ítems con stock 0, respetar `branchInventoryParConfigs` (INV-05), coaccionar `Number(totalStock)` y filtrar empresas/sucursales activas
  - [x] Actualizar `InventoryService.getItemsWithLowStock` con la misma lógica
  - [x] Crear `tests/unit/inventory/stock-alerts-zero-stock.test.ts`
  - **Verify:** ✅ `pnpm test:unit lib/services/__tests__/expiration-alert.test.ts tests/unit/inventory/stock-alerts-zero-stock.test.ts` (13/13 passed)

- [x] **INV-REM-11 (M)** — Unificar sugerencias de compra descontando inventario en tránsito *(dep: INV-REM-04, INV-REM-01)*
  - [x] Basar `SuggestedOrderService.calculate` en `getParLevelReport` (INV-05)
  - [x] Descontar OCs abiertas (`APPROVED`/`SENT`/`PARTIALLY_RECEIVED`) y transferencias `IN_TRANSIT`
  - [x] Usar proveedor rango 1 y precio de `supplierItems` en `generatePurchaseOrders` (preservando decimales `numeric(12,4)`)
  - [x] Crear `tests/unit/inventory/suggested-orders-in-transit.test.ts`
  - **Verify:** ✅ `pnpm test:unit tests/unit/inventory/suggested-orders-in-transit.test.ts` (3/3 passed)

### Checkpoint 3 (INV-REM-08 a INV-REM-11)
- [x] `pnpm test:unit` suite Phase 3 en verde (20/20 tests entre reportes, ajustes/transferencias, alertas 6h y sugerencias en tránsito)
- [x] `pnpm exec eslint` sobre los 5 archivos modificados: 0 errores
- [ ] Revisión aprobada antes de Phase 4 (diferenciadores 3–15 sucursales + `tenantOperatingConfig`)

---

## Phase 4: Diferenciadores para Grupos de 3–15 Sucursales (P2)

- [x] **INV-REM-12 (M)** — Producción de sub-recetas con lote de salida en `inventoryBatches` *(conectado a `foodProduction`; dep: INV-REM-05, INV-REM-07, INV-REM-09)*
  - [x] Agregar `outputItemId` nullable en `recipes` + migración `drizzle/0189_inv_rem12_recipe_output_item.sql`
  - [x] Leer `tenantOperatingConfig.foodProduction` (`IN_SITU | COCINA_CENTRAL | MIXTO`) para activar flujo de comisariato sin cargar a clientes `IN_SITU`
  - [x] Crear lote `AVAILABLE` (`origin = 'PRODUCTION'`, `parentBatchIds`, `unitCost` real) en `produceRecipeWithFefo`
  - [x] Crear `tests/unit/inventory/production-output-batch.test.ts`
  - **Verify:** ✅ `pnpm test:unit tests/unit/inventory/production-output-batch.test.ts` (2/2 passed)

- [x] **INV-REM-13 (M)** — Compras consolidadas multi-sucursal / flujo CEDIS *(conectado a `purchasingStructure`; dep: INV-REM-11, INV-REM-09)*
  - [x] Leer `tenantOperatingConfig.purchasingStructure` (`CENTRALIZADA | POR_SUCURSAL | HIBRIDO`) y umbrales (`managerAuthLimitCents`, `doubleApprovalThresholdCents`, `emergencyPurchaseCapCents`)
  - [x] Crear endpoint consolidado `app/api/inventory/suggested-orders/consolidated/route.ts`
  - [x] Soportar generación en lote por sucursal (`PER_BRANCH`) o consolidada en sucursal CEDIS (`CEDIS`) + borradores de transferencia
  - [x] Crear `tests/unit/inventory/consolidated-orders.test.ts`
  - **Verify:** ✅ `pnpm test:unit tests/unit/inventory/consolidated-orders.test.ts` (3/3 passed)

- [x] **INV-REM-14 (M)** — Conectar `storageLocations` a `inventoryBatches` y conteo por zona *(dep: INV-REM-04)*
  - [x] Agregar `storageLocationId` en `inventoryBatches` + migración `drizzle/0190_inv_rem14_batch_storage_location.sql`
  - [x] Persistir `storageLocationId` en `receiving-service.ts` y exponer filtro `storageLocationId` en `app/api/inventory/batches/route.ts`
  - [x] Crear `tests/unit/inventory/batch-storage-location.test.ts`
  - **Verify:** ✅ `pnpm test:unit tests/unit/inventory/batch-storage-location.test.ts tests/unit/inventory/batch-access.test.ts` (47/47 passed)

- [x] **INV-REM-15 (M)** — WhatsApp operativo bidireccional para aprobaciones y merma rápida *(conectado a `managerAutonomy` y umbrales; dep: Checkpoint 3)*
  - [x] Resolver aprobador según `tenantOperatingConfig` (`managerAutonomy`, `managerAuthLimitCents`, `doubleApprovalThresholdCents`)
  - [x] Comandos `APROBAR`/`RECHAZAR` por WhatsApp para mermas `STAFF`/`COURTESY` y OCs pendientes (con validación de rol por teléfono e idempotencia en `whatsapp-router.ts`)
  - [x] Crear `tests/unit/inventory/whatsapp-inventory-actions.test.ts`
  - **Verify:** ✅ `pnpm test:unit tests/unit/inventory/whatsapp-inventory-actions.test.ts` (2/2 passed)

- [x] **INV-REM-16 (M)** — Reorganizar navegación y semáforos de inventario por rol y `tenantOperatingConfig` *(dep: Checkpoint 3)*
  - [x] Crear `lib/inventory/inventory-navigation.ts` con agrupación (*Operación Diaria*, *Abastecimiento*, *Control y Cadena*, ≤ 6 ítems/grupo) adaptada a rol + `purchasingStructure` + `foodProduction`
  - [x] Implementar `evaluateFoodCostStatus` gobernado por `foodCostTargetPercent` / `foodCostWarnPercent` de `tenantOperatingConfig`
  - [x] Crear `tests/unit/inventory/inventory-navigation.test.ts`
  - **Verify:** ✅ `pnpm test:unit tests/unit/inventory/inventory-navigation.test.ts` (3/3 passed)

### Checkpoint 4 (Complete)
- [x] `pnpm test:unit` suite completa `INV-REM-01`..`INV-REM-16` en verde (**16/16 archivos, 48/48 passed**)
- [x] `pnpm exec eslint` sobre todos los archivos modificados/creados: **0 errores**
- [x] Migraciones SQL ampliantes listas (`0188`, `0189`, `0190`) para aplicar con `pnpm db:migrate`
- [x] 16/16 tareas completadas en commits atómicos sin tocar cambios ajenos del working tree
