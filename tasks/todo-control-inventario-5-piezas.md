# TODO: Control de Inventario en 5 Piezas — Cierre de Brechas P0/P1

Plan detallado: [plan-control-inventario-5-piezas.md](plan-control-inventario-5-piezas.md)

Reglas transversales: usar siempre `pnpm` · `requireTenantAuth`/`withTenantAuth` + `enforceBranchScope`/`resolveBranchScope` + `assertBranchOfCompany` + `hasPermission` en toda ruta · cantidades en `numeric(12,4)` y factores en `numeric(12,6)` · dinero en centavos (`Math.round`) · migraciones con `pnpm db:generate` + `pnpm db:migrate` (no `db:push`) · no duplicar tareas `INV-REM-*` ya completadas.

---

### Verificación del 1 de enero de 2027

- INV-CTL-01 a 06 ya estaban en el historial. Para 07 a 10 se integraron los cambios existentes y se completaron las piezas faltantes en 8fbfea07, cc07f611, 8a660862 y faab76b0.
- Pasaron 677 pruebas en 91 archivos de inventario, caducidad, auditoría y configuración. Las migraciones 0225 a 0228 y sus reversiones se probaron en PGlite.
- La base configurada ya tenía 0225. Se aplicaron 0226, 0227 y 0228 con `pnpm db:migrate`. La última incorpora el motivo de auditoría requerido por la configuración. Se comprobaron las columnas, las restricciones validadas y cero migraciones registradas pendientes.
- El snapshot 0215 corresponde al índice 215 del registro (0228). Parte del 0166 y solo incorpora las tablas y campos de este plan y su dependencia de auditoría. Pasó `pnpm exec drizzle-kit check`. La comparación de Drizzle todavía propone 294 sentencias fuera del alcance, entre ellas cambios contables y de recetas. No se aplicaron.
- Pasaron las siete pruebas de `pnpm exec playwright test --config playwright.inventory-invoices.config.ts`. En Chromium a 390 px se descargó el PDF y se abrió la trazabilidad del lote QR-101 sin desbordamiento. Se decodificó por separado el QR del lienzo usado para imprimir. La sesión y las respuestas HTTP fueron sintéticas.
- `pnpm run lint` terminó con 0 errores y 2072 advertencias. `tsc --noEmit` y `pnpm run build` pasaron con `NODE_OPTIONS=--max-old-space-size=6144`.
- Las casillas de implementación indican código disponible. Los puntos de control separan la verificación local, el despliegue, las pruebas manuales y la revisión del equipo.

## Phase 1: Catálogo Maestro (P0)

- [x] **INV-CTL-01 (S)** — SKU único por empresa con índice parcial y normalización
  - [x] Crear helper puro `normalizeSku` (`trim`; blanco → `null`) en `lib/inventory/sku.ts`
  - [x] Agregar índice único parcial `(company_id, lower(btrim(sku)))` en `lib/db/schema.ts` y migración posterior a `0218`
  - [x] Migración: normalizar SKU blanco a `NULL` y abortar con mensaje claro si hay duplicados (sin borrar/mergear)
  - [x] Actualizar `POST/PATCH /api/inventory/products` y capa de servicio: normalizar SKU, devolver `409` en duplicado, permitir mismo SKU en otra empresa
  - [x] Crear `tests/unit/inventory/inv-ctl-01-sku-unique.test.ts`
  - **Verify:** `pnpm db:generate` · `pnpm db:migrate` · `pnpm test:unit tests/unit/inventory/inv-ctl-01-sku-unique.test.ts` · `pnpm run lint`

- [x] **INV-CTL-02 (M)** — Unidad de compra y consumo con factor por insumo
  - [x] Agregar `purchase_unit text` y `purchase_unit_factor numeric(12,6)` nullables con check (ambos nulos o ambos presentes; factor `> 0`) + migración
  - [x] Crear helper puro de normalización/factor efectivo (`1` si no hay unidad de compra)
  - [x] Actualizar `receiving-service.ts`: resolver unidad de compra normalizada antes de `UnitConversionService`; usar `convertReceivedAmount` para preservar costo total
  - [x] Exponer/validar `purchaseUnit` y `purchaseUnitFactor` en `GET/POST/PATCH /api/inventory/products` y formularios de producto
  - [x] Verificar ejemplo: `KG` + `CAJA` factor `12.5`, recibir `2 CAJA` a `$500` → `25 KG` y `4000` centavos/kg
  - [x] Crear `tests/unit/inventory/inv-ctl-02-purchase-unit.test.ts`
  - **Verify:** `pnpm db:generate` · `pnpm db:migrate` · `pnpm test:unit tests/unit/inventory/inv-ctl-02-purchase-unit.test.ts tests/unit/inventory/receiving-decimal.test.ts` · `pnpm run lint`

- [x] **INV-CTL-03 (M)** — Equivalencias de unidad por insumo integradas al motor de costeo *(dep: INV-CTL-02)*
  - [x] Crear tabla `inventory_item_equivalences` (empresa, insumo, `from_unit`, `to_unit`, factor `numeric(12,6) > 0`, descripción, timestamps; unique empresa/insumo/from/to; RLS) + migración
  - [x] Crear `GET/POST /api/inventory/products/[id]/equivalences` y `DELETE .../equivalences/[equivalenceId]` con permisos `inventory` (`read`/`create`/`update`) y `404` cross-tenant
  - [x] Extender `UnitConversionEdge` con `itemId?` y `resolveUnitConversionFactor(..., itemId?)` con prioridad equivalencia del insumo → `unit_conversions` del tenant → factores estándar (soportando inverso)
  - [x] Cargar equivalencias junto con `loadTenantUnitConversions` y pasar `itemId` en `buildExpandedRecipeLeavesMap`, `computeIngredientLineCost`, `recipe-service`, `costing-service` y `getCogsReport`
  - [ ] (Opcional UI) Gestión de equivalencias en formulario/detalle de producto
  - [x] Crear `tests/unit/inventory/inv-ctl-03-item-equivalences.test.ts` y `inv-ctl-03-equivalences-http.test.ts`
  - **Verify:** `pnpm db:generate` · `pnpm db:migrate` · `pnpm test:unit tests/unit/inventory/inv-ctl-03-item-equivalences.test.ts tests/unit/inventory/inv-ctl-03-equivalences-http.test.ts tests/unit/inventory/recipe-cost-engine.test.ts` · `pnpm run lint`

### Checkpoint 1 (INV-CTL-01 a INV-CTL-03)
- [x] `pnpm test:unit tests/unit/inventory/` en verde (incluye `receiving-decimal.test.ts`, `recipe-cost-engine.test.ts`, `cogs-unit-yield.test.ts`)
- [x] `pnpm db:migrate` aplicado sin errores
- [ ] `pnpm db:generate` sin drift
- [x] `pnpm run lint` y `pnpm run build` sin errores
- [x] SKU duplicado rechazado (`409`), recepción convierte unidad de compra y costeo/COGS usa equivalencias del insumo
- [ ] Revisión del equipo antes de Phase 2

---

## Phase 2: Reabasto (P1)

- [x] **INV-CTL-04 (M)** — Motor de punto de reorden (ROP), stock de seguridad y demanda diaria real *(dep: Checkpoint 1)*
  - [x] Agregar `safety_stock_qty numeric(12,4)` nullable a `branch_inventory_par_configs` + migración
  - [x] Crear `lib/inventory/reorder-point.ts` con `computeSafetyStock` (`z=1.65`, desviación poblacional, días cero, `sqrt(leadTime)`) y `computeReorderPoint` (`avgDailyUsage × leadTime + safetyStock`, `round4`)
  - [x] `getParLevelReport`: serie diaria con movimientos `USAGE` negativos (excluye `WASTE`/`TRANSFER`/`ADJUSTMENT`/`RETURN`), días sin uso en cero; conservar `avgWeeklyUsage` y agregar `avgDailyDemand`, `safetyStockQty`, `reorderPoint`
  - [x] Configurado `safetyStockQty` pisa calculado; aceptar campo en `GET/PUT /api/inventory/par-configs` y DTO/servicio
  - [x] `SuggestedOrderService`: `reorderPoint` real (no `parLevel`), `safetyStockQty`, disparo si stock efectivo (`stock + tránsito`) `≤ ROP`, cantidad `max(0, max(maxLevel ?? parLevel, reorderPoint) − stockEfectivo)`
  - [x] Actualizar `suggested-orders-in-transit.test.ts` y mantener verdes `inv05-par-http-v3.test.ts`, `par-by-day.test.ts`
  - [x] Crear `tests/unit/inventory/inv-ctl-04-reorder-point.test.ts`
  - **Verify:** `pnpm db:generate` · `pnpm db:migrate` · `pnpm test:unit tests/unit/inventory/inv-ctl-04-reorder-point.test.ts tests/unit/inventory/suggested-orders-in-transit.test.ts tests/unit/inventory/inv05-par-http-v3.test.ts tests/unit/inventory/par-by-day.test.ts` · `pnpm run lint`

- [x] **INV-CTL-05 (M)** — Par por días de cobertura y recálculo sugerido auditado *(dep: INV-CTL-04)*
  - [x] Agregar `target_cover_days integer` nullable (check `1..365`) a `branch_inventory_par_configs` + migración
  - [x] Implementar `computeCoveragePar({ avgDailyDemand, targetCoverDays, safetyStockQty, minLevel }) = round4(max(minLevel, avgDailyDemand × targetCoverDays + safetyStockQty))`
  - [x] Extender `ParLevelRow` con `targetCoverDays`, `recommendedParLevel`, `parDelta`, `parBasis` (`MANUAL`/`COVERAGE`/`DEMAND_LEAD_TIME`), `recalcSuggested` (conservando par manual)
  - [x] Validar `targetCoverDays` en `GET/PUT /api/inventory/par-configs` y exponerlo en UI si aplica
  - [x] Crear `POST /api/inventory/par-configs/recalculate` (`{ branchId, itemIds?, apply? }`), preview por defecto, `apply` actualiza `parLevel` vía `upsertBranchParConfig` con auditoría
  - [x] Verificar ejemplo: 7 días, demanda 10/día, safety 5, min 0 → recomendado 75; par manual 60 → delta +15, `recalcSuggested=true`
  - [x] Crear `tests/unit/inventory/inv-ctl-05-par-coverage.test.ts` y `inv-ctl-05-par-recalculate-http.test.ts`
  - **Verify:** `pnpm db:generate` · `pnpm db:migrate` · `pnpm test:unit tests/unit/inventory/inv-ctl-05-par-coverage.test.ts tests/unit/inventory/inv-ctl-05-par-recalculate-http.test.ts tests/unit/inventory/inv05-par-http-v3.test.ts` · `pnpm run lint`

### Checkpoint 2 (INV-CTL-04 a INV-CTL-05)
- [x] `pnpm test:unit` de inventario en verde (incluye `suggested-orders-in-transit.test.ts`, `inv05-par-http-v3.test.ts`, `par-by-day.test.ts`)
- [x] `pnpm run lint` y `pnpm run build` sin errores
- [x] `reorderPoint` real distinto de `parLevel`; preview de recálculo no escribe y `apply` audita
- [ ] Revisión del equipo antes de Phase 3

---

## Phase 3: Control Operativo (P1)

- [x] **INV-CTL-06 (L)** — Planificador de conteos cíclicos ABC con cadencia configurable e idempotencia *(dep: Checkpoint 2)*
  - [x] Crear `inventory_cyclic_count_configs` (config por empresa: `enabled`, cadencias `DAILY|TWICE_WEEKLY|WEEKLY|MONTHLY|OFF`, `lookback_days`, `max_daily_critical`, `updated_by`, timestamps; defaults A=`DAILY`, B=`TWICE_WEEKLY` lun/jue, C=`WEEKLY`) + migración
  - [x] Crear `inventory_cyclic_count_runs` (empresa, sucursal, `business_date`, `workflow_instance_id`, `item_ids`; unique empresa/sucursal/fecha) + migración
  - [x] Crear `lib/inventory/cyclic-count-planner.ts` puro: calendario determinista, catch-up de período, ABC por costo de consumo del lookback, tope `max_daily_critical`
  - [x] Extender `StockCountService.createStockCountInstance` con `itemIds?: string[]` (validar pertenencia; sin `itemIds` conservar flujo actual)
  - [x] Crear servicio orquestador y cron diario `0 6 * * *` (TZ México): empresas `ACTIVE` × sucursales activas, a lo más un conteo por sucursal/día asignado al gerente, idempotente; no fallar si falta gerente
  - [x] Crear `GET/PUT /api/inventory/cyclic-counts` (config + preview/due items) con `requireTenantAuth`, `hasPermission`, branch scope y auditoría en `PUT`
  - [x] Mantener `filterItemsForCountCadence`/`ABC_CADENCE_POLICY` compatibles con `GET /api/inventory/high-value` y `abc-classification.test.ts`
  - [x] Registrar cron en `lib/inngest/functions/index.ts`
  - [x] Crear `tests/unit/inventory/inv-ctl-06-cyclic-count-planner.test.ts` y `inv-ctl-06-cyclic-counts-http.test.ts`
  - **Verify:** `pnpm db:generate` · `pnpm db:migrate` · `pnpm test:unit tests/unit/inventory/inv-ctl-06-cyclic-count-planner.test.ts tests/unit/inventory/inv-ctl-06-cyclic-counts-http.test.ts tests/unit/inventory/abc-classification.test.ts` · `pnpm run lint`

- [x] **INV-CTL-07 (M)** — Etiquetas QR de recepción/lote con impresión desde recepción *(dep: Checkpoint 2)*
  - [x] Crear payload puro `lib/inventory/batch-label.ts`: QR a `/dashboard/inventory/lotes?batchId=<id>` (sin datos sensibles) + campos legibles (nombre, SKU, lote, caducidad, recibido, sucursal, cantidad/unidad)
  - [x] Crear `GET /api/inventory/batches/[id]/label` con sesión/tenant, `hasPermission`, scope de sucursal y `assertBranchOfCompany`; `404` cross-tenant
  - [ ] (Opcional) Etiquetas en lote por recepción
  - [x] UI de recepción: botón **Imprimir etiquetas** con `qrcode.react` + `jspdf`/`jspdf-autotable`
  - [x] Reutilizar `GET /api/inventory/batches?id=<batchId>&trace=true` / página de lotes para escaneo/consulta (sin endpoint público)
  - [x] Crear `tests/unit/inventory/inv-ctl-07-batch-label.test.ts` y `inv-ctl-07-batch-label-http.test.ts`
  - **Verify:** `pnpm test:unit tests/unit/inventory/inv-ctl-07-batch-label.test.ts tests/unit/inventory/inv-ctl-07-batch-label-http.test.ts` · `pnpm run lint` · `pnpm run build`

- [x] **INV-CTL-08 (M)** — Valorización diaria y KPIs de merma/compras, rotación y días de inventario *(dep: Checkpoint 2)*
  - [x] Crear `inventory_daily_valuations` (empresa, sucursal, `valuation_date`, `value_cents bigint`, unique empresa/sucursal/fecha, timestamps) + migración
  - [x] Poblar idempotentemente desde `InventorySnapshotService`/`cron-inventory-snapshot`: todos los ítems activos con lotes `AVAILABLE` qty `> 0`, costo `coalesce(batch.unitCost, item.averageCost, item.lastCost, item.standardCost)`, `Math.round` por lote
  - [x] Crear `lib/inventory/inventory-kpis.ts` puro: `wasteToPurchasesBps` (null si compras 0), `inventoryTurnover`, `daysOnHand`
  - [x] Crear `InventoryKpiService`: compras = `SUM(receivingReportItems.lineTotal)` del período/empresa/sucursal; merma real vía `getWasteReport`; COGS vía `getCogsReport`; inventario promedio de `inventory_daily_valuations`; estados explícitos `NO_VALUATION_HISTORY`/`NO_COGS`/`NO_PURCHASES`
  - [x] Crear `GET /api/inventory/reports/control-kpis` con tenant, permisos, branch scope y validación de fechas
  - [x] Crear `tests/unit/inventory/inv-ctl-08-inventory-kpis.test.ts` y `inv-ctl-08-control-kpis-http.test.ts`
  - **Verify:** `pnpm db:generate` · `pnpm db:migrate` · `pnpm test:unit tests/unit/inventory/inv-ctl-08-inventory-kpis.test.ts tests/unit/inventory/inv-ctl-08-control-kpis-http.test.ts tests/unit/inventory/inventory-reports-accuracy.test.ts` · `pnpm run lint`

- [x] **INV-CTL-09 (M)** — Política FEFO/FIFO configurable por insumo en la asignación de lotes *(dep: Checkpoint 2)*
  - [x] Agregar `inventory_items.batch_allocation_policy text not null default 'FEFO'` con check `FEFO|FIFO` + migración
  - [x] Validar y exponer política en creación/actualización de productos y formulario
  - [x] Implementar `resolveItemAllocationPolicy`: FEFO → `{ strategy:'FEFO', expiration:'UNKNOWN' }`; FIFO → `{ strategy:'FIFO', expiration:'NONE' }`
  - [x] `allocateScopedBatches` carga política del insumo y la pasa a `allocateEligibleBatches`; nunca aceptar política del cliente; actualizar `allocateFEFO`/call sites
  - [x] Verificar: FIFO toma lote recibido más antiguo aunque otro venza antes; FEFO sigue por caducidad; lote sin caducidad funciona en FIFO y se excluye en FEFO; ítem de otra empresa no influye
  - [x] Mantener verdes `batch-allocation-policy.test.ts`, `fefo-allocator-db.test.ts`, `production-fefo-db.test.ts`, `transfer-fefo-db.test.ts`, `recipe-waste-fefo.test.ts`
  - [x] Crear `tests/unit/inventory/inv-ctl-09-item-allocation-policy.test.ts`
  - **Verify:** `pnpm db:generate` · `pnpm db:migrate` · `pnpm test:unit tests/unit/inventory/inv-ctl-09-item-allocation-policy.test.ts tests/unit/inventory/batch-allocation-policy.test.ts tests/unit/inventory/fefo-allocator-db.test.ts` · `pnpm run lint`

- [x] **INV-CTL-10 (M)** — Ventana configurable de alerta de caducidad (`ADVANCE`) *(dep: Checkpoint 2)*
  - [x] Agregar `expiration_alert_days integer not null default 7` (check `1..30`) a `tenant_operating_config` + migración
  - [x] Actualizar `DEFAULT_TENANT_OPERATING_CONFIG`, `tenant-config-service.ts`, schema de `PUT /api/company/operating-config` (validación, `configChangeLogs`, invalidación de caché) y UI de configuración
  - [x] Extender `classifyExpirationWindow(expirationDate, now, leadDays=7)` con `ADVANCE` (`>48h` y `≤ leadDays` días), conservando `H48`/`H24`/`EXPIRED` y límites inclusivos; sin `ADVANCE` si `leadDays ≤ 2`
  - [x] Agregar mensaje `ADVANCE` en `buildExpirationNotification` con severidad `BAJA`; conservar textos existentes
  - [x] `ExpirationAlertService.processExpirationCutoffs`: ventana por empresa en batch (sin N+1), cutoff `max(leadDays×24h, 48h)`, persistir `window` en `inventory_expiration_alerts` (unique batch+window) y no re-notificar
  - [x] Actualizar `lib/services/__tests__/expiration-alert.test.ts` y crear `tests/unit/inventory/inv-ctl-10-expiration-window.test.ts`
  - **Verify:** `pnpm db:generate` · `pnpm db:migrate` · `pnpm test:unit tests/unit/inventory/inv-ctl-10-expiration-window.test.ts lib/services/__tests__/expiration-alert.test.ts` · `pnpm run lint`

### Checkpoint 3 (INV-CTL-06 a INV-CTL-10)
- [x] `pnpm test:unit tests/unit/inventory/` en verde
- [x] `pnpm test:unit lib/services/__tests__/expiration-alert.test.ts` en verde
- [x] `pnpm db:migrate` aplicado
- [ ] `pnpm db:generate` sin drift
- [x] `pnpm run lint` y `pnpm run build` sin errores
- [x] Prueba móvil de recepción, descarga de etiqueta y trazabilidad con datos sintéticos
- [ ] Validación manual integrada con sesión real: conteo cíclico no duplicado, QR abre lote autenticado, control-kpis con estados correctos, política FIFO/FEFO respetada, aviso `ADVANCE` sin re-notificación
- [x] Guías de usuario y administración actualizadas
- [ ] Revisión final del equipo

---

## Phase 4: Fuera de Alcance (P2 — siguiente fase)

- [ ] **P2-01** — COGS por fórmula de inventario (`II + compras − IF ± ajustes`) — planificar en fase separada
- [ ] **P2-02** — Integración POS en vivo — planificar en fase separada

> No implementar estas tareas dentro del alcance `INV-CTL-01..10`.
