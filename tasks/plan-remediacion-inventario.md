# Implementation Plan: Remediación Integral del Módulo de Inventario (Cadenas 3–15 Sucursales)

**Fecha:** 2026-12-05  
**Fuente:** Auditoría exhaustiva del módulo de inventario para grupos restauranteros mexicanos de 1 marca con 3 a 15 sucursales.  
**Checklist operativo:** [todo-remediacion-inventario.md](todo-remediacion-inventario.md)

---

## Overview

Remediatizar de forma incremental y verificable las brechas críticas de seguridad multi-tenant/RBAC, precisión decimal, costeo de recetas/COGS, duplicidad de crons y sugerencias de compra, reportes operativos y capacidades multi-sucursal (comisariato, producción con lote de salida, compras consolidadas y WhatsApp operativo) detectadas en el módulo de inventario de Pulso HORECA. Cada tarea es una rebanada vertical pequeña (`S`/`M`, ≤ 5 archivos) con criterios de aceptación verificables vía `pnpm test:unit`, `pnpm test:integration` y `pnpm run build`.

---

## Architecture Decisions

1. **Una sola frontera de autorización y alcance (`requireTenantAuth` + `enforceBranchScope` + `assertBranchOfCompany` + `hasPermission`):** Todas las rutas bajo `app/api/inventory/**` deben validar sesión, tenant, permiso por rol y pertenencia de `branchId` antes de ejecutar consultas. Ninguna ruta hace fallback a `"ADMIN"`.
2. **Precisión `numeric(12,4)` uniforme en todo el ciclo de mercancía:** Alinear `purchaseOrderItems`, `receivingReportItems` y `requisitionItems` con la convención `numeric(12,4)` ya adoptada en `inventoryBatches`, `inventoryMovements`, `inventoryWaste`, `stockCounts` e `inventoryTransferItems`. El dinero permanece siempre en centavos (`integer` / `bigint`) redondeado explícitamente con `Math.round`.
3. **Un único motor de costeo de recetas (`lib/services/recipe-cost-engine.ts`):** `RecipeService`, `CostingService` e `InventoryReportsService.getCogsReport` consumen la misma expansión en batch con conversión de unidades (`unitConversions`), ajuste de rendimiento (`yieldPercent`) y protección contra ciclos.
4. **Costo por sucursal + rollup ponderado de cadena:** Evitar que una recepción en una sucursal sobrescriba el `averageCost` global de las demás sucursales. Mantener costo por lote (`inventoryBatches.unitCost`) y promedio ponderado scoped por sucursal, reservando `inventoryItems.averageCost` para el promedio ponderado de toda la empresa.
5. **Una sola fuente de verdad para alertas y reabasto:** Consolidar los dos crons de `0 */6 * * *` en un único flujo sobre empresas/sucursales activas que respete `branchInventoryParConfigs` (INV-05) e incluya stock `0`. Consolidar las sugerencias de compra sobre `getParLevelReport` descontando inventario en tránsito (OCs abiertas + transferencias `IN_TRANSIT`).
6. **Seguridad de base de datos:** Generar migraciones con `pnpm db:generate` y aplicarlas con `pnpm db:migrate` (nunca `pnpm db:push` destructivo sin verificación previa).
7. **Integración nativa con `tenantOperatingConfig` (`getTenantOperatingConfig`):** El módulo de inventario debe leer el modelo operativo ya configurado por cada cliente en `tenant_operating_config` (`purchasingStructure`: `CENTRALIZADA | POR_SUCURSAL | HIBRIDO`, `foodProduction`: `IN_SITU | COCINA_CENTRAL | MIXTO`, `managerAutonomy`: `ALTA | MEDIA | BAJA`, umbrales `managerAuthLimitCents` / `doubleApprovalThresholdCents` / `emergencyPurchaseCapCents`, y objetivos `foodCostTargetPercent` / `foodCostWarnPercent`). Así el sistema se adapta automáticamente a cómo opera cada cadena de 3–15 sucursales sin hardcodear suposiciones ni agregar pantallas innecesarias.

---

## Dependency Graph

```text
Phase 1 — Seguridad Multi-Tenant y RBAC (P0 — Sin migraciones, ejecutable de inmediato)
  INV-REM-01 (M): Cerrar fugas cross-tenant / IDOR en 5 endpoints críticos
  INV-REM-02 (M): RBAC + scope en recetas, producción y ubicaciones
  INV-REM-03 (M): RBAC + scope en periodos, auditoría, claims, notas de crédito y sugerencias
  [Checkpoint 1: Cero fugas cross-tenant y matriz RBAC cerrada en inventario]

Phase 2 — Precisión Decimal y Costeo Exacto (P0)
  INV-REM-04 (M): Migración numeric(12,4) en OC/Recepción/Requisiciones + fix receiving-service
  INV-REM-05 (M): Motor único de costeo (unitConversions + yieldPercent) -> RecipeService & CostingService
    └── INV-REM-06 (S): Conectar InventoryReportsService.getCogsReport al motor único de costeo
  INV-REM-07 (M): Fix averageCost/lastCost (ORDER BY + cálculo por sucursal / rollup empresa)
  [Checkpoint 2: Decimales sin crash 500 y cifras de costo/COGS exactas]

Phase 3 — Operación Confiable, Reportes, Transferencias y Reabasto (P1)
  INV-REM-08 (M): Fix reportes (Valuation AVAILABLE/>0, Usage +TRANSFER/RETURN, Waste +HOLD_TIME)
  INV-REM-09 (M): Fix recordAdjustment FEFO, folio de transferencia sin race condition y receiveTransfer -> habilitar flag
  INV-REM-10 (M): Unificar crons de alertas 6h (stock 0 + INV-05 + Number coercion + empresas activas)
  INV-REM-11 (M): Unificar sugerencias de compra sobre INV-05 descontando OCs/transferencias en tránsito
  [Checkpoint 3: Operación diaria limpia, reportes cuadrados y transferencias habilitadas]

Phase 4 — Capacidades Diferenciadoras para Cadenas de 3–15 Sucursales (P2)
  INV-REM-12 (M): Producción de sub-recetas con lote de salida en inventoryBatches (dep: INV-REM-05, INV-REM-07)
  INV-REM-13 (M): Compras consolidadas multi-sucursal / flujo CEDIS-Comisariato (dep: INV-REM-04, INV-REM-11)
  INV-REM-14 (M): Vincular storageLocations a inventoryBatches + filtro de conteo por zona
  INV-REM-15 (M): WhatsApp operativo bidireccional (aprobación mermas/OCs y merma rápida con foto)
  INV-REM-16 (M): Reorganización de navegación de inventario por rol operativo
  [Checkpoint 4: Validación E2E y listo para despliegue multi-sucursal]
```

---

## Task List

### Phase 1: Seguridad Multi-Tenant y RBAC (P0)

#### Task INV-REM-01: Cerrar fugas cross-tenant e IDOR en 5 endpoints de inventario

**Description:** Cerrar las fugas de aislamiento de tenant en `GET /api/inventory/expirations`, `GET /api/inventory/dashboard`, `GET /api/inventory/purchase-orders/suggestions`, `GET /api/inventory/costing/recipe/[id]` y `POST /api/inventory/alerts`. En todos se debe aplicar `requireTenantAuth`, `enforceBranchScope` y `assertBranchOfCompany`, además de filtrar por `companyId` en todas las queries (corrigiendo también `currentQuantity > 0` y cálculo real de `estimatedLoss` en `expirations`).

**Acceptance criteria:**
- [ ] `GET /api/inventory/expirations` filtra por `branches.companyId === tenantId`, excluye lotes con `currentQuantity <= 0`, aplica `enforceBranchScope` y calcula `estimatedLoss` con costo de lote/catálogo.
- [ ] `GET /api/inventory/dashboard`, `GET /api/inventory/purchase-orders/suggestions`, `GET /api/inventory/costing/recipe/[id]` y `POST /api/inventory/alerts` rechazan (403/404) cualquier `branchId` o `recipeId` perteneciente a otra empresa.
- [ ] Un `GERENTE` no puede consultar datos de otra sucursal distinta a la suya pasando `?branchId=otra`.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/inventory/inventory-tenant-isolation.test.ts`
- [ ] Lint clean: `pnpm run lint`
- [ ] Manual check: probar `GET /api/inventory/expirations` y `GET /api/inventory/dashboard?branchId=<otra-empresa>` esperando 403/404.

**Dependencies:** None

**Files likely touched:**
- `app/api/inventory/expirations/route.ts`
- `app/api/inventory/dashboard/route.ts`
- `app/api/inventory/purchase-orders/suggestions/route.ts`
- `app/api/inventory/costing/recipe/[id]/route.ts`
- `app/api/inventory/alerts/route.ts`
- `tests/unit/inventory/inventory-tenant-isolation.test.ts`

**Estimated scope:** Medium (5–6 files)

---

#### Task INV-REM-02: Blindar RBAC y alcance en rutas de recetas, producción y ubicaciones

**Description:** Agregar validación explícita de permisos (`hasPermission` / `hasFunctionalActorPermission`) y `assertBranchOfCompany` en `recipes`, `recipes/[id]`, `production` y `storage-locations`, eliminando el fallback peligroso `?? "ADMIN"` en `storage-locations/route.ts`.

**Acceptance criteria:**
- [ ] `POST /api/inventory/recipes`, `PUT/DELETE /api/inventory/recipes/[id]` y `POST /api/inventory/production` devuelven `403` para usuarios con rol `EMPLEADO` o `READONLY`.
- [ ] `GET/POST /api/inventory/storage-locations` usa fallback seguro (`"EMPLEADO"`), valida `hasPermission` y `assertBranchOfCompany`.
- [ ] `GET /api/inventory/recipes/[id]` y `versions` validan `companyId === tenantId`.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/inventory/inventory-rbac-write.test.ts`
- [ ] Lint clean: `pnpm run lint`
- [ ] Manual check: intentar crear receta y registrar producción con sesión de `EMPLEADO` y confirmar `403`.

**Dependencies:** None (paralelizable con INV-REM-01)

**Files likely touched:**
- `app/api/inventory/recipes/route.ts`
- `app/api/inventory/recipes/[id]/route.ts`
- `app/api/inventory/production/route.ts`
- `app/api/inventory/storage-locations/route.ts`
- `tests/unit/inventory/inventory-rbac-write.test.ts`

**Estimated scope:** Medium (5 files)

---

#### Task INV-REM-03: Blindar RBAC y alcance en periodos, auditoría, reclamos, notas de crédito y sugerencias

**Description:** Agregar validación de permisos (`hasPermission`) y alcance de sucursal (`enforceBranchScope` + `assertBranchOfCompany`) en las rutas de control financiero/auditoría que hoy solo validan sesión (`periods`, `audit`, `claims`, `credit-notes`, `suggested-orders`).

**Acceptance criteria:**
- [ ] `POST /api/inventory/periods` y `GET /api/inventory/audit` exigen rol autorizado (`ADMIN`/`OWNER`/`GERENTE` acotado a su sucursal) y devuelven `403` a `EMPLEADO`.
- [ ] `claims`, `credit-notes` y `suggested-orders` verifican `hasPermission` antes de leer o mutar.
- [ ] Ningún `GERENTE` puede consultar auditoría o periodos de otra sucursal de la misma empresa.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/inventory/inventory-rbac-control.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: validar matriz `EMPLEADO` / `GERENTE` / `ADMIN` sobre `/api/inventory/audit` y `/api/inventory/periods`.

**Dependencies:** None (paralelizable con INV-REM-01 e INV-REM-02)

**Files likely touched:**
- `app/api/inventory/periods/route.ts`
- `app/api/inventory/audit/route.ts`
- `app/api/inventory/claims/route.ts`
- `app/api/inventory/credit-notes/route.ts`
- `app/api/inventory/suggested-orders/route.ts`
- `tests/unit/inventory/inventory-rbac-control.test.ts`

**Estimated scope:** Medium (5–6 files)

---

### Checkpoint 1: After INV-REM-01 to INV-REM-03
- [ ] `pnpm test:unit tests/unit/inventory/` pasa en verde
- [ ] `pnpm run build` compila sin errores
- [ ] Cero fugas cross-tenant ni escrituras sin permiso en el módulo de inventario
- [ ] Revisión con el equipo antes de pasar a migraciones de esquema

---

### Phase 2: Precisión Decimal y Costeo Exacto (P0)

#### Task INV-REM-04: Migrar cantidades de OC, recepción y requisiciones a `numeric(12,4)`

**Description:** Alinear el esquema Drizzle de `purchaseOrderItems` (`orderedQuantity`, `receivedQuantity`), `receivingReportItems` (`orderedQuantity`, `receivedQuantity`, `discrepancyQty`) y `requisitionItems` (`requestedQuantity`) a `numeric(12,4)`, generar la migración SQL y actualizar `receiving-service.ts` y `purchase-order-service.ts` para serializar strings numéricos, coaccionar con `Number()` y redondear `lineTotal` en centavos con `Math.round`.

**Acceptance criteria:**
- [ ] Se genera migración Drizzle (`ALTER TABLE ... TYPE numeric(12,4)`) sin pérdida de datos existentes.
- [ ] Recibir `2.5 kg` o `12.45 kg` en `processReceiving` persiste exactamente `2.5000` / `12.4500` en `inventoryBatches`, `receivingReportItems` y `purchaseOrderItems.receivedQuantity` sin error 500 de Postgres.
- [ ] `lineTotal` siempre se redondea a entero (centavos) con `Math.round`.

**Verification:**
- [ ] Migration generated: `pnpm db:generate` (revisar SQL generado antes de aplicar)
- [ ] Tests pass: `pnpm test:unit lib/services/__tests__/receiving-cost.test.ts tests/unit/inventory/receiving-decimal.test.ts`
- [ ] Build succeeds: `pnpm run build`

**Dependencies:** Checkpoint 1

**Files likely touched:**
- `lib/db/schema.ts`
- `drizzle/<nueva_migracion>.sql`
- `lib/services/receiving-service.ts`
- `lib/services/purchase-order-service.ts`
- `tests/unit/inventory/receiving-decimal.test.ts`

**Estimated scope:** Medium (4–5 files)

---

#### Task INV-REM-05: Unificar motor de costeo de recetas con `unitConversions` y `yieldPercent`

**Description:** Crear un módulo compartido `lib/services/recipe-cost-engine.ts` que cargue en batch (sin N+1) el grafo de recetas, insumos y `unitConversions` del tenant, aplique conversión de unidades (`recipeItems.unit` → `inventoryItems.unit`) y ajuste de rendimiento (`cost / (yieldPercent / 100)` con override `recipeItems.yieldPercent ?? inventoryItems.yieldPercent ?? 100`), proteja contra ciclos y sea consumido por `RecipeService.calculateRecipeCost` y `CostingService.getRecipeCostDetail`. Corregir además el fallback `'LAST_PRICE'` → `'LAST_COST'` en `CostingService.getConfigs`.

**Acceptance criteria:**
- [ ] Una receta con `250 G` de un insumo costeado en `KG` a `$200.00` (20000 centavos) calcula `$50.00` (5000 centavos), no `$50,000`.
- [ ] Un ingrediente con `yieldPercent = 80` ajusta su costo efectivo a `costoBruto / 0.80` (factor 1.25x).
- [ ] `CostingService.getRecipeCostDetail` soporta ciclos de sub-recetas sin stack overflow, elimina N+1 y devuelve únicamente `'LAST_COST' | 'AVERAGE_COST'`.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/inventory/recipe-cost-engine.test.ts`
- [ ] Lint clean: `pnpm run lint`
- [ ] Manual check: verificar costo de una receta con ingredientes en `G`/`ML` y `yieldPercent < 100` en `/dashboard/inventory/recipes` y `/dashboard/inventory/costing`.

**Dependencies:** None (paralelizable con INV-REM-04)

**Files likely touched:**
- `lib/services/recipe-cost-engine.ts` (nuevo)
- `lib/services/recipe-service.ts`
- `lib/services/costing-service.ts`
- `tests/unit/inventory/recipe-cost-engine.test.ts`

**Estimated scope:** Medium (4 files)

---

#### Task INV-REM-06: Conectar `InventoryReportsService.getCogsReport` al motor único de costeo

**Description:** Reemplazar la expansión privada `buildRecipeCostIndex` en `lib/services/inventory-reports-service.ts` por el nuevo `recipe-cost-engine.ts` para que el reporte de COGS y Food Cost % aplique conversión de unidades y `yieldPercent`, respetando el método de costeo efectivo de la sucursal.

**Acceptance criteria:**
- [ ] `getCogsReport` produce el mismo costo unitario de receta que `RecipeService` y `CostingService` cuando hay ingredientes en `G`/`ML`/`OZ` o con `yieldPercent < 100`.
- [ ] Los tests existentes de COGS (`cogs-revenue-coverage.test.ts`, `cogs-route-boundaries.test.ts`) siguen pasando sin regresión.

**Verification:**
- [ ] Tests pass: `pnpm test:unit lib/services/__tests__/cogs-revenue-coverage.test.ts lib/services/__tests__/cogs-route-boundaries.test.ts`
- [ ] Lint clean: `pnpm run lint`

**Dependencies:** INV-REM-05

**Files likely touched:**
- `lib/services/inventory-reports-service.ts`
- `tests/unit/inventory/cogs-unit-yield.test.ts`

**Estimated scope:** Small (2 files)

---

#### Task INV-REM-07: Corregir recálculo de `averageCost` y `lastCost` en recepciones multi-sucursal

**Description:** Corregir el bloque `RECEIVING` en `InventoryService.recordMovement` (`lib/services/inventory-service.ts:300-329`): (1) ordenar los lotes explícitamente por `receivedAt DESC, createdAt DESC` para obtener el `lastCost` determinista del lote recién recibido; (2) calcular el `averageCost` de `inventoryItems` como promedio ponderado de los lotes `AVAILABLE` de **toda la empresa** (vía join con `branches.companyId`) en lugar de sobrescribirlo con el costo de una sola sucursal; y (3) exponer un helper `getBranchAverageCost(itemId, branchId)` para consultas por sucursal.

**Acceptance criteria:**
- [ ] Recibir 5 kg caros en la Sucursal B cuando la Sucursal A tiene 100 kg baratos calcula el promedio ponderado real de los 105 kg en `inventoryItems.averageCost` (no sobrescribe con el costo solo de Sucursal B).
- [ ] `lastCost` siempre refleja el `unitCost` del lote más reciente (`ORDER BY receivedAt DESC, createdAt DESC`), nunca un lote arbitrario del heap.
- [ ] `getBranchAverageCost(itemId, branchId)` devuelve el promedio ponderado exacto de los lotes `AVAILABLE` de esa sucursal.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/inventory/average-cost-multibranch.test.ts`
- [ ] Build succeeds: `pnpm run build`

**Dependencies:** INV-REM-04

**Files likely touched:**
- `lib/services/inventory-service.ts`
- `tests/unit/inventory/average-cost-multibranch.test.ts`

**Estimated scope:** Small (2 files)

---

### Checkpoint 2: After INV-REM-04 to INV-REM-07
- [ ] `pnpm test:unit tests/unit/inventory/ lib/services/__tests__/` en verde
- [ ] `pnpm run build` compila limpio
- [ ] Flujo de compra → recepción decimal → costo de receta → COGS verificado end-to-end
- [ ] Revisión con el equipo antes de pasar a Phase 3

---

### Phase 3: Operación Confiable, Reportes, Transferencias y Reabasto (P1)

#### Task INV-REM-08: Corregir reportes de Valuación, Uso Real y Mermas (`HOLD_TIME`)

**Description:** Corregir los 3 defectos detectados en `lib/services/inventory-reports-service.ts`:
1. `getValuationReport`: filtrar `eq(inventoryBatches.status, 'AVAILABLE')` y `gt(inventoryBatches.currentQuantity, '0')`, y calcular `effectiveUnitCostCents` como promedio ponderado de la fila (`Math.round(totalValueCents / quantityOnHand)`).
2. `getUsageReport`: incluir en la fórmula el neto de transferencias (`TRANSFER`, entradas positivas menos salidas negativas) y devoluciones (`RETURN`): `usageQty = beginningQty + receivedQty + netTransferQty - returnQty - endingQty`.
3. `getWasteReport`: cambiar `innerJoin(inventoryItems)` por `leftJoin(inventoryItems)` y `leftJoin(recipes)` en `byItem` para que las mermas `HOLD_TIME` (con `itemId IS NULL`) aparezcan en el desglose y la suma de `byItem` cuadre 100% con `totalLossCents`.

**Acceptance criteria:**
- [ ] `getValuationReport` excluye lotes `EXPIRED`, `QUARANTINE`, `CONSUMED` y saldos negativos.
- [ ] En `getUsageReport`, transferir 20 kg de Sucursal A a Sucursal B no infla el consumo de A ni genera consumo negativo en B.
- [ ] En `getWasteReport`, `sum(byItem.lossCents) === totalLossCents` incluso cuando existen mermas `HOLD_TIME`.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/inventory/inventory-reports-accuracy.test.ts`
- [ ] Lint clean: `pnpm run lint`

**Dependencies:** Checkpoint 2

**Files likely touched:**
- `lib/services/inventory-reports-service.ts`
- `tests/unit/inventory/inventory-reports-accuracy.test.ts`

**Estimated scope:** Small (2 files)

---

#### Task INV-REM-09: Corregir ajustes FEFO, folios de transferencia y merma en tránsito + activar transferencias

**Description:** Resolver los 3 bugs en `lib/services/inventory-service.ts`:
1. `recordAdjustment`: cuando `quantityChange < 0` y no viene `batchId`, descontar usando `allocateScopedBatches` (FEFO) para no dejar lotes en negativo y marcar como `CONSUMED` los lotes que lleguen a `0`.
2. `createTransfer`: reemplazar `count(*) + 1` por un generador libre de race conditions (p. ej. secuencia Postgres o sufijo aleatorio/lock por empresa-mes) para evitar colisiones `23505` entre sucursales/empresas.
3. `receiveTransfer`: redondear `totalLoss: Math.round(merma * unitCost)` y registrar el movimiento `WASTE` de tránsito sin violar RLS (`batchId: null` o atribuido al lote en origen según política), dejando el flujo listo para activar `PULSO_INVENTORY_TRANSFER_TRACEABILITY=1`.

**Acceptance criteria:**
- [ ] Un ajuste negativo de `-5 kg` repartido en dos lotes de `3 kg` y `4 kg` deja el primero en `0` (`CONSUMED`) y el segundo en `2 kg` (`AVAILABLE`), nunca en negativo.
- [ ] Dos llamadas concurrentes a `createTransfer` generan folios únicos sin error `23505`.
- [ ] `receiveTransfer` con merma decimal (ej. `0.333 kg`) inserta `totalLoss` entero sin error de Postgres y cumple la política RLS de `inventoryMovements`.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/inventory/fefo-allocator-db.test.ts tests/unit/inventory/transfers-and-adjustments.test.ts`
- [ ] Build succeeds: `pnpm run build`

**Dependencies:** Checkpoint 2 (paralelizable con INV-REM-08)

**Files likely touched:**
- `lib/services/inventory-service.ts`
- `lib/inventory/transfer-capability.ts`
- `tests/unit/inventory/transfers-and-adjustments.test.ts`

**Estimated scope:** Medium (3 files)

---

#### Task INV-REM-10: Unificar crons de alertas cada 6h y corregir ceguera ante stock 0

**Description:** Consolidar la detección de stock bajo y caducidad eliminando la duplicación entre `cron-stock-check.ts` y `cron-inventory-checks.ts` (que hoy corren ambos en `0 */6 * * *`). La implementación unificada debe: (1) iterar solo empresas `ACTIVE` y sucursales `active = true`; (2) partir del catálogo activo + `branchInventoryParConfigs` (INV-05) con `LEFT JOIN` a lotes `AVAILABLE` para detectar **ítems con stock 0 (`OUT_OF_STOCK`)**; (3) coaccionar `Number(totalStock)` para que `currentStock === 0` dispare severidad `CRITICA`; y (4) delegar caducidades exclusivamente a `ExpirationAlertService.processExpirationCutoffs()`. Actualizar también `InventoryService.getItemsWithLowStock` para respetar stock 0 e INV-05.

**Acceptance criteria:**
- [ ] Solo existe un job activo en Inngest cada 6h para alertas de stock/caducidad (cero notificaciones duplicadas).
- [ ] Un insumo activo con `minLevel = 10` (o PAR por sucursal en INV-05) y **0 lotes `AVAILABLE`** genera alerta `OUT_OF_STOCK` con severidad `CRITICA`.
- [ ] Empresas inactivas y sucursales desactivadas son omitidas.

**Verification:**
- [ ] Tests pass: `pnpm test:unit lib/services/__tests__/expiration-alert.test.ts tests/unit/inventory/stock-alerts-zero-stock.test.ts`
- [ ] Lint clean: `pnpm run lint`

**Dependencies:** Checkpoint 2 (paralelizable con INV-REM-08 y INV-REM-09)

**Files likely touched:**
- `lib/inngest/functions/cron-stock-check.ts`
- `lib/inngest/functions/cron-inventory-checks.ts`
- `lib/inngest/functions/index.ts`
- `lib/cron/inventory-checks.ts`
- `lib/services/inventory-service.ts`
- `tests/unit/inventory/stock-alerts-zero-stock.test.ts`

**Estimated scope:** Medium (5 files)

---

#### Task INV-REM-11: Unificar sugerencias de compra sobre INV-05 descontando stock en tránsito

**Description:** Deprecar la fórmula defectuosa de `SuggestedOrderService.calculate` (que suma días a cantidades y redondea consumo diario a entero) y unificarla con `InventoryReportsService.getParLevelReport(branchId)` (INV-05). Descontar del `suggestedOrderQty` la mercancía ya en camino: (a) líneas pendientes de OCs en estado `APPROVED`, `SENT` o `PARTIALLY_RECEIVED` y (b) transferencias entrantes en estado `IN_TRANSIT`. Al generar OCs (`generatePurchaseOrders`), tomar el proveedor preferido (`preferenceRank = 1`) y su precio negociado desde `supplierItems` con fallback a `inventoryItems.lastCost`.

**Acceptance criteria:**
- [ ] `GET /api/inventory/suggested-orders` y `GET /api/inventory/purchase-orders/suggestions` devuelven cifras consistentes basadas en INV-05.
- [ ] Si un insumo tiene `parLevel = 50`, `currentStock = 10` y una OC `SENT` por `30`, la cantidad sugerida es `10` (no `40`).
- [ ] `generatePurchaseOrders` usa precio de `supplierItems` cuando existe y respeta cantidades decimales (`numeric(12,4)`).

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/inventory/suggested-orders-in-transit.test.ts`
- [ ] Build succeeds: `pnpm run build`

**Dependencies:** INV-REM-04, INV-REM-01

**Files likely touched:**
- `lib/services/suggested-order-service.ts`
- `lib/services/inventory-reports-service.ts`
- `app/api/inventory/purchase-orders/suggestions/route.ts`
- `tests/unit/inventory/suggested-orders-in-transit.test.ts`

**Estimated scope:** Medium (4 files)

---

### Checkpoint 3: After INV-REM-08 to INV-REM-11
- [ ] `pnpm test:unit` y `pnpm run build` en verde
- [ ] Transferencias habilitadas (`PULSO_INVENTORY_TRANSFER_TRACEABILITY=1`) y probadas envío → recepción parcial → merma en tránsito
- [ ] Crons de alertas sin duplicados y sugeridor de compras validado con OCs abiertas
- [ ] Revisión con el equipo antes de iniciar mejoras de escala (Phase 4)

---

### Phase 4: Diferenciadores para Grupos Restauranteros de 3–15 Sucursales (P2)

#### Task INV-REM-12: Producción de sub-recetas con lote de salida en `inventoryBatches` (conectado a `foodProduction`)

**Description:** Leer `tenantOperatingConfig.foodProduction` (`IN_SITU | COCINA_CENTRAL | MIXTO`) y permitir que, cuando el cliente opere con `COCINA_CENTRAL` o `MIXTO`, una receta de tipo sub-receta (salsa madre, marinado, base de cocina central) se vincule a un `outputItemId` en `recipes`. Al completar producción con `produceRecipeWithFefo`, además de descontar ingredientes por FEFO, crear automáticamente un lote `AVAILABLE` en `inventoryBatches` con `origin = 'PRODUCTION'`, `parentBatchIds` (los lotes consumidos), `unitCost` calculado del costo real consumido dividido entre `producedQuantity`, y `expirationDate` derivada de `typicalShelfLifeDays`. En clientes `IN_SITU`, el flujo se mantiene ligero sin exigir configuración de cocina central.

**Acceptance criteria:**
- [ ] Al registrar producción de una receta con `outputItemId`, se crea un lote `AVAILABLE` en `inventoryBatches` y su movimiento `RECEIVING`/`PRODUCTION` atómicamente en la misma transacción.
- [ ] El nuevo lote conserva `parentBatchIds` y `unitCost` real, y puede transferirse a otras sucursales con trazabilidad FEFO completa.
- [ ] La UI y validaciones respetan `foodProduction` de `getTenantOperatingConfig(companyId)` (ocultando opciones de comisariato cuando es `IN_SITU`, y habilitándolas en `COCINA_CENTRAL`/`MIXTO`).

**Verification:**
- [ ] Migration generated: `pnpm db:generate`
- [ ] Tests pass: `pnpm test:unit tests/unit/inventory/production-output-batch.test.ts`
- [ ] Build succeeds: `pnpm run build`

**Dependencies:** INV-REM-05, INV-REM-07, INV-REM-09

**Files likely touched:**
- `lib/db/schema.ts`
- `lib/services/recipe-production.ts`
- `lib/services/tenant-config-service.ts`
- `app/api/inventory/production/route.ts`
- `tests/unit/inventory/production-output-batch.test.ts`

**Estimated scope:** Medium (5 files)

---

#### Task INV-REM-13: Compras consolidadas multi-sucursal y flujo CEDIS (conectado a `purchasingStructure`)

**Description:** Conectar el flujo de compras sugeridas y generación de OCs a `tenantOperatingConfig.purchasingStructure` (`CENTRALIZADA | POR_SUCURSAL | HIBRIDO`) y a la sucursal designada como CEDIS/Comisariato (cuando aplique). En modo `CENTRALIZADA` o `HIBRIDO`, habilitar desde `/dashboard/inventory/suggested-orders` en vista *"Todas las sucursales"* (para `ADMIN`/`OWNER`) un resumen consolidado por proveedor con dos modos: (a) generar en lote una OC por `(proveedor, sucursal)`, o (b) generar una sola OC dirigida al CEDIS junto con borradores de transferencia hacia cada sucursal. En modo `POR_SUCURSAL`, cada gerente opera sus sugerencias y OCs dentro de `managerAuthLimitCents` / `doubleApprovalThresholdCents`.

**Acceptance criteria:**
- [ ] `purchasingStructure === 'CENTRALIZADA' | 'HIBRIDO'` habilita el resumen consolidado multi-sucursal y la generación en lote/CEDIS para `ADMIN`/`OWNER`.
- [ ] `purchasingStructure === 'POR_SUCURSAL'` prioriza la operación por sucursal respetando `managerAuthLimitCents` y `doubleApprovalThresholdCents` de `tenantOperatingConfig`.
- [ ] Un `GERENTE` sigue viendo únicamente las sugerencias de su propia sucursal y las compras `EMERGENCIA` respetan `emergencyPurchaseCapCents`.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/inventory/consolidated-orders.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: probar `/dashboard/inventory/suggested-orders` cambiando `purchasingStructure` entre `CENTRALIZADA`, `POR_SUCURSAL` y `HIBRIDO`.

**Dependencies:** INV-REM-11, INV-REM-09

**Files likely touched:**
- `app/api/inventory/suggested-orders/consolidated/route.ts` (nuevo)
- `lib/services/suggested-order-service.ts`
- `app/dashboard/inventory/suggested-orders/page.tsx`
- `tests/unit/inventory/consolidated-orders.test.ts`

**Estimated scope:** Medium (4 files)

---

#### Task INV-REM-14: Conectar `storageLocations` a `inventoryBatches` y conteo por zona

**Description:** Agregar `storageLocationId` (nullable, FK a `storageLocations.id`) en `inventoryBatches`, propagarlo desde `receiving-service.ts` (que ya recibe `storageLocationId` en el schema de entrada pero no lo guarda en el lote) y agregar filtro por ubicación en la vista de lotes y en el lanzador de conteo físico (`stock-count-launcher.tsx`).

**Acceptance criteria:**
- [ ] Al recibir mercancía con `storageLocationId`, el lote creado en `inventoryBatches` guarda esa ubicación.
- [ ] El gerente puede filtrar el conteo físico por ubicación (p. ej. "Cámara Fría", "Barra", "Almacén Seco").
- [ ] Lotes existentes con `storageLocationId = null` siguen operando sin regresión.

**Verification:**
- [ ] Migration generated: `pnpm db:generate`
- [ ] Tests pass: `pnpm test:unit tests/unit/inventory/batch-storage-location.test.ts`
- [ ] Build succeeds: `pnpm run build`

**Dependencies:** INV-REM-04

**Files likely touched:**
- `lib/db/schema.ts`
- `lib/services/receiving-service.ts`
- `components/inventory/stock-count-launcher.tsx`
- `app/api/inventory/stock-count/route.ts`
- `tests/unit/inventory/batch-storage-location.test.ts`

**Estimated scope:** Medium (5 files)

---

#### Task INV-REM-15: WhatsApp operativo bidireccional para aprobaciones y merma rápida (conectado a `managerAutonomy` y umbrales)

**Description:** Extender el router de WhatsApp (`lib/inngest/functions/whatsapp-router.ts` y `lib/whatsapp/notification-dispatcher.ts`) para cerrar el ciclo operativo en piso respetando `tenantOperatingConfig` (`managerAutonomy`, `managerAuthLimitCents`, `doubleApprovalThresholdCents`): (1) enviar notificación accionable al aprobador correspondiente (gerente o dueño según umbral y autonomía) cuando nace una merma `STAFF`/`COURTESY` en `PENDING_APPROVAL` o una OC en `PENDING_APPROVAL` y permitir responder `APROBAR <código>` / `RECHAZAR <código> <motivo>`; (2) habilitar comando rápido de merma en piso que vincula foto enviada por WhatsApp al registro de `inventoryWaste`.

**Acceptance criteria:**
- [ ] El destinatario de la solicitud de aprobación por WhatsApp se resuelve dinámicamente según `managerAutonomy`, `managerAuthLimitCents` y `doubleApprovalThresholdCents` de `getTenantOperatingConfig`.
- [ ] Responder `APROBAR` desde el teléfono verificado de un aprobador autorizado ejecuta el mismo servicio con auditoría y descuento FEFO; un `EMPLEADO` recibe rechazo sin mutar datos.
- [ ] Todo comando es idempotente frente a reintentos del webhook de Wasender.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/inventory/whatsapp-inventory-actions.test.ts`
- [ ] Lint clean: `pnpm run lint`

**Dependencies:** Checkpoint 3

**Files likely touched:**
- `lib/whatsapp/notification-dispatcher.ts`
- `lib/whatsapp/message-formatter.ts`
- `lib/inngest/functions/whatsapp-router.ts`
- `tests/unit/inventory/whatsapp-inventory-actions.test.ts`

**Estimated scope:** Medium (4 files)

---

#### Task INV-REM-16: Reorganizar navegación y semáforos de inventario por rol y `tenantOperatingConfig`

**Description:** Agrupar las subrutas del módulo de inventario en 3 bloques claros acordes a los roles de una cadena de 3–15 sucursales (*Operación Diaria*, *Abastecimiento*, *Control y Cadena*), adaptando visibilidad/prioridad según `purchasingStructure` y `foodProduction` (p. ej. destacar Comisariato/Transferencias solo en `COCINA_CENTRAL`/`MIXTO` y Compras Consolidadas en `CENTRALIZADA`/`HIBRIDO`), y alimentar los semáforos de Food Cost en recetas/costeo/reportes con `foodCostTargetPercent` y `foodCostWarnPercent` de `tenantOperatingConfig` en lugar de umbrales fijos.

**Acceptance criteria:**
- [ ] La navegación de inventario muestra grupos claros (≤ 6 ítems por grupo) adaptados al rol y al modelo operativo del tenant (`purchasingStructure` / `foodProduction`).
- [ ] Los semáforos de Food Cost % en recetas, costeo y reportes leen `foodCostTargetPercent` / `foodCostWarnPercent` desde `tenantOperatingConfig`.
- [ ] Ninguna ruta existente queda rota (todas las URLs siguen accesibles para usuarios autorizados).

**Verification:**
- [ ] Build succeeds: `pnpm run build`
- [ ] E2E check: `pnpm test:e2e tests/e2e/inventory-invoice-separation.spec.ts`
- [ ] Manual check: revisar menú lateral en desktop y tablet con sesiones de `ADMIN` y `GERENTE`.

**Dependencies:** Checkpoint 3 (paralelizable con INV-REM-12 a INV-REM-15)

**Files likely touched:**
- `components/dashboard/sidebar.tsx` (o archivo de navegación principal)
- `app/dashboard/inventory/page.tsx`

**Estimated scope:** Small (2–3 files)

---

### Checkpoint 4: Complete (After INV-REM-12 to INV-REM-16)
- [ ] `pnpm test:unit` y `pnpm run build` en verde
- [ ] `pnpm run lint` sin errores nuevos
- [ ] Todas las migraciones aplicadas y verificadas en ambiente de staging
- [ ] Flujo completo multi-sucursal (3–15 sucursales) validado end-to-end y listo para aprobación final

---

## Parallelization Opportunities

- **Phase 1 (totalmente paralelizable):** `INV-REM-01`, `INV-REM-02` e `INV-REM-03` tocan archivos disjuntos de `app/api/inventory/**` y pueden ejecutarse en 3 hilos/agentes en paralelo.
- **Phase 2 (parcialmente paralelizable):** `INV-REM-04` (migración + recepción) y `INV-REM-05` (motor de costeo) pueden correr en paralelo; luego `INV-REM-06` (COGS) y `INV-REM-07` (`averageCost`) corren en paralelo.
- **Phase 3 (altamente paralelizable):** `INV-REM-08` (reportes), `INV-REM-09` (ajustes/transferencias) e `INV-REM-10` (crons) son independientes; `INV-REM-11` corre al terminar `INV-REM-04`.
- **Phase 4 (paralelizable):** `INV-REM-12`, `INV-REM-14`, `INV-REM-15` e `INV-REM-16` son independientes (coordinando únicamente los cambios de esquema en `lib/db/schema.ts` entre `INV-REM-12` e `INV-REM-14` de forma secuencial).

---

## Risks and Mitigations

| Risk | Impact | Mitigation |
| :--- | :---: | :--- |
| Migración `integer -> numeric(12,4)` en `purchaseOrderItems` / `receivingReportItems` rompe tipos en otros servicios que asumen `number` | High | Ejecutar `pnpm run build` y buscar todas las referencias a `orderedQuantity`/`receivedQuantity` con CodeGraph antes de cerrar `INV-REM-04`. |
| Activar `unitConversions` + `yieldPercent` en recetas revela ingredientes sin conversión configurada (ej. `PZ` → `KG`) | High | Si falta una conversión explícita, registrar warning estructurado y marcar bandera `missingConversion` en el detalle de receta en vez de fallar con 500 o multiplicar por 1000. |
| Habilitar `PULSO_INVENTORY_TRANSFER_TRACEABILITY=1` en producción antes de cerrar `INV-REM-09` | High | Mantener la flag en `0` hasta pasar los tests de `INV-REM-09` (merma decimal + RLS) y verificar en staging. |
| Consolidar los 2 crons de alertas deja alguna suscripción de Inngest huérfana | Med | Retirar el registro en `lib/inngest/functions/index.ts` y sincronizar la app en Inngest Cloud en el mismo deploy. |
| Cambios en `lib/db/schema.ts` chocan con ramas/trabajos en progreso | Med | Generar migraciones pequeñas y atómicas (`INV-REM-04`, luego `INV-REM-12`/`INV-REM-14`) y nunca ejecutar `pnpm db:push` sobre datos productivos. |

---

## Open Questions

1. **Sucursal CEDIS / Comisariato en `tenantOperatingConfig`:** Para clientes con `foodProduction = 'COCINA_CENTRAL' | 'MIXTO'` o `purchasingStructure = 'CENTRALIZADA'`, ¿prefieres agregar un campo `centralKitchenBranchId` nullable en `tenant_operating_config` (o un flag `isCentralKitchen` en `branches`) para identificar qué sucursal actúa como comisariato/CEDIS?
2. **Conversiones faltantes en recetas (`INV-REM-05`):** ¿Cuando falte una conversión de unidad entre la receta y el insumo (ej. receta en `PZ` e insumo en `KG`), prefieres bloquear el guardado de la receta (fail-fast) o permitir guardar marcando la receta como *"Costo incompleto"*?
3. **OCs consolidadas (`INV-REM-13`):** En modo `purchasingStructure = 'CENTRALIZADA'`, ¿prefieres una OC física única al proveedor con anexo de entregas por sucursal, o múltiples OCs individuales agrupadas por lote de compra (para alinear CFDI por sucursal)?
