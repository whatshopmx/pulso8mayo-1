# Implementation Plan: Control de Inventario en 5 Piezas — Cierre de Brechas P0/P1

**Fecha:** 2026-12-31\
**Fuente:** Guía de control de inventario para restaurantes (catálogo maestro, reabasto, control operativo, costeo y trazabilidad) contrastada contra el módulo de inventario actual de Pulso HORECA.\
**Checklist operativo:** [todo-control-inventario-5-piezas.md](todo-control-inventario-5-piezas.md)\
**Plan previo (completado):** [plan-remediacion-inventario.md](plan-remediacion-inventario.md) — no duplicar `INV-REM-*`.

---

## Overview

Cerrar las brechas **P0 y P1** de la guía de control de inventario con 10 tareas verticales (`INV-CTL-01` a `INV-CTL-10`) organizadas en tres fases implementables:

1. **Catálogo maestro (P0):** SKU único por empresa, unidad de compra/consumo con factor por insumo y equivalencias de unidad por insumo integradas al motor de costeo.
2. **Reabasto (P1):** punto de reorden real (`ROP = demanda diaria × lead time + stock de seguridad`), stock de seguridad configurable y par sugerido por días de cobertura con recálculo auditable.
3. **Control operativo (P1):** planificador de conteos cíclicos ABC, etiquetas QR de recepción/lote, KPIs de merma/compras y rotación/días de inventario, política FEFO/FIFO por insumo y ventana configurable de alerta de caducidad.

Cada tarea es una rebanada pequeña (`S`/`M`, con una excepción `L` en el planificador de conteos) con criterios de aceptación verificables mediante `pnpm test:unit`, migraciones `pnpm db:generate` + `pnpm db:migrate` (nunca `db:push`), `pnpm run lint` y `pnpm run build`. Las brechas **P2** (COGS por fórmula de inventario y POS en vivo) quedan explícitamente fuera de alcance.

---

## Architecture Decisions

1. **Frontera única de autorización y alcance:** Toda ruta nueva o modificada bajo `app/api/inventory/**` valida sesión/tenant (`requireTenantAuth` o `withTenantAuth`), permiso por rol (`hasPermission` / `hasActorPermission`) y alcance de sucursal (`resolveBranchScope`, `enforceBranchScope`, `assertBranchOfCompany`) antes de tocar datos. Cross-tenant responde `404`; sin permiso, `403`.
2. **Precisión uniforme:** Cantidades y factores nuevos usan `numeric(12,4)` / `numeric(12,6)` (Drizzle los tipa como `string`: coaccionar con `Number()` al leer y serializar string al escribir). Dinero siempre en centavos `integer`/`bigint`, redondeado con `Math.round`. Factores y cantidades calculadas se redondean a 4 decimales con `round4`.
3. **Catálogo maestro sin romper datos existentes:** `inventory_items.unit` sigue siendo la unidad base/consumo. La unidad de compra (`purchase_unit`) y su factor (`purchase_unit_factor`) son opcionales y viven en el mismo insumo; si no hay unidad de compra, el factor efectivo es `1`. Las equivalencias específicas por insumo son una tabla aparte y tienen prioridad sobre `unit_conversions` del tenant y sobre los factores estándar.
4. **Un solo motor de costeo con contexto de insumo:** `UnitConversionEdge` gana `itemId?`; `loadTenantUnitConversions` carga también `inventory_item_equivalences`; `resolveUnitConversionFactor(from, to, conversions, itemId?)` resuelve en prioridad: equivalencia del insumo → conversión del tenant → factor estándar. Todos los consumidores del motor pasan el `itemId` cuando existe.
5. **Matemáticas de reabasto puras y testeables:** `lib/inventory/reorder-point.ts` concentra `computeSafetyStock`, `computeReorderPoint` y `computeCoveragePar`, sin acceso a base de datos. `getParLevelReport` conserva campos existentes por compatibilidad y agrega los nuevos; el valor configurado por sucursal pisa el calculado.
6. **El cliente nunca decide la política de asignación:** La política `FEFO|FIFO` vive en `inventory_items.batch_allocation_policy` (default `FEFO`). `allocateScopedBatches` la carga desde la base y la pasa al motor puro `allocateEligibleBatches`; ninguna ruta acepta política enviada por el cliente.
7. **Planificador de conteos determinista e idempotente:** La configuración por empresa (`inventory_cyclic_count_configs`) define cadencias por clase ABC y `lookback_days`; el planificador puro calcula qué SKU toca contar según calendario y catch-up de período. `inventory_cyclic_count_runs` con unique `(company_id, branch_id, business_date)` garantiza a lo más un conteo cíclico por sucursal y día.
8. **Trazabilidad física desacoplada de datos sensibles:** La etiqueta QR contiene sólo una URL autenticada de consulta del lote (`/dashboard/inventory/lotes?batchId=<id>`), sin costos ni datos personales. El PDF se genera en el navegador con `qrcode.react` + `jspdf`/`jspdf-autotable` ya instalados.
9. **Valorización diaria como serie temporal:** `inventory_daily_valuations` guarda una fila por empresa/sucursal/fecha con el valor de inventario en centavos, poblada por el cron de snapshot existente. Los KPIs de rotación y días de inventario se calculan contra el promedio de esa serie; si falta historial o denominadores, el estado lo declara explícitamente en lugar de devolver números engañosos.
10. **Configuración de caducidad por tenant sin N+1:** `expiration_alert_days` (default 7, rango 1–30) vive en `tenant_operating_config`. Las ventanas `H48`/`H24`/`EXPIRED` se conservan intactas y se agrega `ADVANCE` para `>48h` y `≤ leadDays` días. El servicio carga la ventana por empresa en batch y persiste la ventana notificada en `inventory_expiration_alerts` (ya unique por `(batch_id, window)`).
11. **Migraciones seguras y compatibles:** Cada cambio de esquema se genera con `pnpm db:generate` y se aplica con `pnpm db:migrate`. Las migraciones nuevas son posteriores a `drizzle/0218_treasury_cash_approval.sql`, son ampliables (columnas nullables o con default), normalizan datos sólo cuando es seguro y abortan con mensaje claro si encuentran conflictos que requieran decisión humana. No hay borrado ni merge automático de duplicados.

---

## Dependency Graph

```text
Phase 1 — Catálogo Maestro (P0)
  INV-CTL-01 (S): SKU único por empresa (índice parcial + normalización + 409)
  INV-CTL-02 (M): Unidad de compra/consumo + factor por insumo en recepción
    └── INV-CTL-03 (M): Equivalencias por insumo + integración al motor de costeo
  [Checkpoint 1: catálogo consistente, recepción convierte por insumo y costeo usa equivalencias]

Phase 2 — Reabasto (P1)
  INV-CTL-04 (M): Motor ROP + stock de seguridad + serie diaria de demanda
    └── INV-CTL-05 (M): Par por días de cobertura + preview/apply de recálculo
  [Checkpoint 2: ROP real y par sugerido auditables sin romper par manual ni tránsito]

Phase 3 — Control Operativo (P1)
  INV-CTL-06 (L): Planificador de conteos cíclicos ABC + cron diario idempotente
  INV-CTL-07 (M): Etiquetas QR de recepción/lote (payload puro + endpoint + impresión)
  INV-CTL-08 (M): Valorización diaria + KPIs de merma/compras y rotación/días
  INV-CTL-09 (M): Política FEFO/FIFO por insumo en el allocator
  INV-CTL-10 (M): Ventana configurable de alerta de caducidad (ADVANCE)
  [Checkpoint 3: operación diaria medible, trazable y configurable]

Phase 4 — Fuera de Alcance (P2, siguiente fase)
  - COGS por fórmula de inventario (II + compras − IF ± ajustes)
  - Integración POS en vivo
```

Dependencias concretas:
- `INV-CTL-03` depende de `INV-CTL-02` (campos y formularios de producto) y se recomienda ejecutarlo después de `INV-CTL-01` para compartir la validación de `products`.
- `INV-CTL-04` arranca tras Checkpoint 1; `INV-CTL-05` depende de `INV-CTL-04`.
- `INV-CTL-06` a `INV-CTL-10` arrancan tras Checkpoint 2 y son paralelizables entre sí, salvo solapamientos de archivos en `inventory_items` / formularios de producto (`INV-CTL-09` conviene coordinarlo con `INV-CTL-02`/`03` ya fusionados).

---

## Task List

### Phase 1: Catálogo Maestro (P0)

#### Task INV-CTL-01: SKU único por empresa con índice parcial y normalización

**Description:** Garantizar que `inventory_items.sku` sea único por empresa sin distinguir mayúsculas ni espacios en los extremos. Agregar el helper puro `normalizeSku` (`trim`; vacío/espacios → `null`), crear un índice único parcial en `(company_id, lower(btrim(sku)))` donde `sku IS NOT NULL AND btrim(sku) <> ''`, y generar una migración que primero normalice SKUs en blanco a `NULL` y luego aborte con un mensaje claro si existen duplicados normalizados (sin borrar ni mergear filas). Actualizar `POST/PATCH /api/inventory/products` (y la capa de servicio que crea/actualiza ítems) para normalizar el SKU, devolver `409` con mensaje accionable en duplicado, y permitir el mismo SKU en otra empresa.

**Acceptance criteria:**
- [ ] Existe `normalizeSku(value: string | null | undefined): string | null` puro: recorta espacios, colapsa sólo extremos (`trim`) y devuelve `null` para `""`/sólo espacios; la comparación de unicidad usa `lower(btrim(sku))`.
- [ ] La migración normaliza `sku` vacío/blanco a `NULL`, detecta duplicados por `(company_id, lower(btrim(sku)))` y falla con un mensaje que lista empresa/SKU duplicado y pide resolverlos manualmente; no elimina ni fusiona registros.
- [ ] El índice único parcial existe en base y permite múltiples `NULL` y múltiples ítems sin SKU; el mismo SKU en dos empresas distintas se acepta.
- [ ] `POST /api/inventory/products` y `PATCH /api/inventory/products/[id]` recortan el SKU; un duplicado en la misma empresa devuelve `409` (no `500`), y actualizar un ítem conservando su propio SKU no falla.
- [ ] Un intento de inserción duplicado a nivel base también es rechazado por la restricción (defensa en profundidad); no se rompen creaciones con `sku` ausente o `null`.

**Verification:**
- [ ] Migration generated: `pnpm db:generate` (revisar SQL: normalización + chequeo de duplicados + `CREATE UNIQUE INDEX ... WHERE ...`)
- [ ] Migration applied: `pnpm db:migrate`
- [ ] Tests pass: `pnpm test:unit tests/unit/inventory/inv-ctl-01-sku-unique.test.ts`
- [ ] Lint clean: `pnpm run lint`
- [ ] Manual check: crear dos productos con SKU `" abc "` y `"ABC"` en la misma empresa → segundo responde `409`; cambiar de empresa y repetir SKU → permitido.

**Dependencies:** None

**Files likely touched:**
- `lib/inventory/sku.ts` (nuevo helper puro)
- `lib/db/schema.ts`
- `drizzle/<nueva_migracion>.sql` (posterior a `0218`)
- `app/api/inventory/products/route.ts`
- `app/api/inventory/products/[id]/route.ts`
- `lib/services/inventory-service.ts` (`createItem` / `updateItem`, si centraliza la escritura)
- `tests/unit/inventory/inv-ctl-01-sku-unique.test.ts`

**Estimated scope:** Small (5–6 files)

---

#### Task INV-CTL-02: Unidad de compra y consumo con factor por insumo

**Description:** Agregar a `inventory_items` las columnas opcionales `purchase_unit text` y `purchase_unit_factor numeric(12,6)` (ambas nulas o ambas presentes; factor `> 0`). `unit` sigue siendo la unidad base/consumo. Si `purchaseUnit` es `null`, el factor efectivo es `1`. Actualizar `receiving-service.ts` para que, cuando la unidad recibida coincida (normalizada) con la unidad de compra del insumo, convierta cantidad y costo total con `convertReceivedAmount` antes de intentar `UnitConversionService`; si no coincide con la unidad de compra, conservar el flujo actual de `UnitConversionService`. Exponer y validar los campos en `GET/POST/PATCH /api/inventory/products` y en los formularios de producto.

**Acceptance criteria:**
- [ ] `inventory_items` tiene `purchase_unit` y `purchase_unit_factor numeric(12,6)` nullables con check que exige ambos nulos o ambos no nulos y factor `> 0`; la migración es ampliable y no rompe filas existentes.
- [ ] Helper puro de normalización/efectividad: unidad comparada sin distinguir mayúsculas/espacios; factor efectivo `= 1` cuando no hay unidad de compra; factor `> 0` validado en API (`400` si falta una de las dos, factor `<= 0` o unidad de compra vacía).
- [ ] Recepción ejemplo: insumo con `unit = 'KG'`, `purchaseUnit = 'CAJA'`, `purchaseUnitFactor = 12.5`; recibir `2 CAJA` a `$500.00` por CAJA produce `25.0000 KG` y costo unitario `4000` centavos/kg, conservando el total `100000` centavos.
- [ ] Si la unidad recibida no es la unidad de compra ni la base, se usa `UnitConversionService` como hoy; si no hay conversión configurada, el error `400` explica qué conversión falta (sin cambios de comportamiento no deseados).
- [ ] `GET/POST/PATCH /api/inventory/products` exponen y aceptan `purchaseUnit` / `purchaseUnitFactor`; los formularios de producto permiten capturarlos y muestran validación; ítems existentes siguen mostrando `purchaseUnit: null`.
- [ ] La conversión de recepción usa `convertReceivedAmount` para preservar el costo total y evitar deriva por redondeo (consistente con `H07 / G-REC-VAL`).

**Verification:**
- [ ] Migration generated/applied: `pnpm db:generate` y `pnpm db:migrate`
- [ ] Tests pass: `pnpm test:unit tests/unit/inventory/inv-ctl-02-purchase-unit.test.ts tests/unit/inventory/receiving-decimal.test.ts`
- [ ] Lint clean: `pnpm run lint`
- [ ] Manual check: recibir 2 CAJA del insumo de ejemplo y verificar lote en `25 KG` con costo `$40.00/kg`.

**Dependencies:** None (se recomienda tras `INV-CTL-01` por edición compartida de rutas de productos)

**Files likely touched:**
- `lib/db/schema.ts`
- `drizzle/<nueva_migracion>.sql`
- `lib/inventory/purchase-unit.ts` (nuevo helper puro, si se separa de `sku.ts`)
- `lib/services/receiving-service.ts`
- `app/api/inventory/products/route.ts`
- `app/api/inventory/products/[id]/route.ts`
- `components/inventory/product-form.tsx` (y `product-detail-drawer.tsx` si muestra los campos)
- `tests/unit/inventory/inv-ctl-02-purchase-unit.test.ts`

**Estimated scope:** Medium (6–8 files)

---

#### Task INV-CTL-03: Equivalencias de unidad por insumo integradas al motor de costeo

**Description:** Crear la tabla `inventory_item_equivalences` (empresa, insumo, `from_unit`, `to_unit`, `factor numeric(12,6) > 0`, descripción, timestamps; única por `(company_id, item_id, from_unit, to_unit)`; RLS por empresa). Exponer rutas anidadas `GET/POST /api/inventory/products/[id]/equivalences` y `DELETE /api/inventory/products/[id]/equivalences/[equivalenceId]` con los permisos existentes de `inventory` (`read` para GET, `create` para POST, `update` para DELETE), validando pertenencia del insumo y de la equivalencia al tenant. Extender `UnitConversionEdge` con `itemId?`, ampliar `loadTenantUnitConversions` para cargar también equivalencias y modificar `resolveUnitConversionFactor(..., itemId?)` con prioridad equivalencia del insumo → `unit_conversions` del tenant → factores estándar. Pasar `itemId` en `buildExpandedRecipeLeavesMap`, `computeIngredientLineCost`, `recipe-service`, `costing-service` y `getCogsReport`.

**Acceptance criteria:**
- [ ] Existe `inventory_item_equivalences` con unique `(company_id, item_id, from_unit, to_unit)` (unidades normalizadas) y política RLS de tenant; `factor > 0` validado en esquema y API (`400` si no).
- [ ] `GET/POST /api/inventory/products/[id]/equivalences` y `DELETE .../equivalences/[equivalenceId]` exigen tenant + permiso y devuelven `404` para insumo o equivalencia de otra empresa; un `EMPLEADO`/`READONLY` sin permiso recibe `403` en escritura.
- [ ] Resolución de factor: una equivalencia del insumo `CAJA → KG = 12.5` gana sobre una conversión global del tenant `CAJA → KG = 10`; otro insumo de la misma empresa sigue usando la global; sin equivalencia ni conversión global se usan los factores estándar (`G↔KG`, `ML↔L`, etc.) y se conserva el soporte de factor inverso.
- [ ] `RecipeService`, `CostingService`, `InventoryReportsService.getCogsReport` y la expansión de recetas usan la equivalencia específica del insumo: una receta que pide `1 CAJA` de un insumo cuyo `unit` es `KG` cuesta lo mismo que pedir `12.5 KG` cuando la equivalencia del insumo es 12.5.
- [ ] La carga de equivalencias se hace en batch (sin N+1 por línea de receta) y no cambia el resultado de recetas que no tienen equivalencias propias.
- [ ] Tests existentes de motor de costeo y COGS (`recipe-cost-engine.test.ts`, `cogs-unit-yield.test.ts`, `cogs-revenue-coverage.test.ts`) siguen en verde.

**Verification:**
- [ ] Migration generated/applied: `pnpm db:generate` y `pnpm db:migrate`
- [ ] Tests pass: `pnpm test:unit tests/unit/inventory/inv-ctl-03-item-equivalences.test.ts tests/unit/inventory/inv-ctl-03-equivalences-http.test.ts tests/unit/inventory/recipe-cost-engine.test.ts`
- [ ] Lint clean: `pnpm run lint`
- [ ] Manual check: agregar equivalencia `CAJA→KG=12.5` al insumo, costear receta con `1 CAJA` y comparar contra `12.5 KG`.

**Dependencies:** `INV-CTL-02` (idealmente con `INV-CTL-01` ya fusionado)

**Files likely touched:**
- `lib/db/schema.ts`
- `lib/db/schema/index.ts` (export de la tabla si aplica)
- `drizzle/<nueva_migracion>.sql`
- `lib/inventory/ingredient-cost.ts`
- `lib/services/recipe-cost-engine.ts`
- `lib/services/recipe-service.ts`
- `lib/services/costing-service.ts`
- `lib/services/inventory-reports-service.ts`
- `app/api/inventory/products/[id]/equivalences/route.ts` (nuevo)
- `app/api/inventory/products/[id]/equivalences/[equivalenceId]/route.ts` (nuevo)
- `components/inventory/product-form.tsx` / `product-detail-drawer.tsx` (gestión de equivalencias, si se incluye UI)
- `tests/unit/inventory/inv-ctl-03-item-equivalences.test.ts`
- `tests/unit/inventory/inv-ctl-03-equivalences-http.test.ts`

**Estimated scope:** Medium–Large (10–12 files; dividir en dos commits si se agrega UI)

---

### Checkpoint 1: After INV-CTL-01 to INV-CTL-03
- [ ] `pnpm test:unit tests/unit/inventory/` pasa en verde (incluidos `receiving-decimal.test.ts`, `recipe-cost-engine.test.ts`, `cogs-unit-yield.test.ts`)
- [ ] `pnpm db:generate` no reporta drift y `pnpm db:migrate` aplica sin errores
- [ ] `pnpm run lint` y `pnpm run build` sin errores
- [ ] SKU duplicado imposible en la misma empresa; recepción convierte por unidad de compra del insumo; costeo/COGS usa equivalencias por insumo
- [ ] Revisión del equipo antes de tocar la lógica de reabasto

---

### Phase 2: Reabasto (P1)

#### Task INV-CTL-04: Motor de punto de reorden (ROP), stock de seguridad y demanda diaria real

**Description:** Agregar `safety_stock_qty numeric(12,4)` nullable a `branch_inventory_par_configs`. Crear `lib/inventory/reorder-point.ts` con funciones puras: `computeSafetyStock({ dailyUsage, leadTimeDays, serviceLevelZ = 1.65 })` que calcula `round4(z × desviación estándar poblacional de la serie diaria × sqrt(leadTimeDays))` incluyendo días con demanda cero, y `computeReorderPoint({ avgDailyUsage, leadTimeDays, safetyStockQty })` que calcula `round4(avgDailyUsage × leadTimeDays + safetyStockQty)`. En `InventoryReportsService.getParLevelReport`, construir la serie diaria de demanda con movimientos `USAGE` negativos (excluyendo `WASTE`, `TRANSFER`, `ADJUSTMENT` y `RETURN`), rellenando días sin movimiento con `0`; conservar `avgWeeklyUsage` por compatibilidad y agregar `avgDailyDemand`, `safetyStockQty` y `reorderPoint`. El `safetyStockQty` configurado por sucursal pisa el calculado. Actualizar `SuggestedOrderService` para usar el `reorderPoint` real (no `row.parLevel`), exponer `safetyStockQty`, disparar sugerencia cuando el stock efectivo (`currentStock + inTransitQty`) sea `≤ reorderPoint`, y calcular la cantidad como `max(0, max(maxLevel ?? parLevel, reorderPoint) − stockEfectivo)` respetando el inventario en tránsito en `suggestedQty` y `maxLevel`.

**Acceptance criteria:**
- [ ] `computeSafetyStock` devuelve `0` si no hay lead time o no hay demanda; incluye días cero en la desviación estándar poblacional; con serie `[10, 0, 10, 0]`, `z=1.65`, `leadTime=1` da el valor esperado redondeado a 4 decimales; escala con `sqrt(leadTime)`.
- [ ] `computeReorderPoint({ avgDailyUsage: 10, leadTimeDays: 3, safetyStockQty: 5 }) = 35`; el resultado siempre se redondea a 4 decimales.
- [ ] `getParLevelReport` agrega `avgDailyDemand`, `safetyStockQty` y `reorderPoint` por fila; `avgWeeklyUsage` sigue presente y coherente (`avgDailyDemand × 7`); la demanda sólo cuenta `USAGE` negativo (una merma, transferencia o ajuste negativo no infla la demanda).
- [ ] `safetyStockQty` configurado en `branch_inventory_par_configs` se muestra tal cual y se usa en el ROP; si es `null`, se muestra y usa el calculado por la fórmula.
- [ ] `SuggestedOrderService` deja de asignar `reorderPoint = row.parLevel`; una fila con stock efectivo `> reorderPoint` no genera sugerencia aunque esté bajo `maxLevel`, y una con stock efectivo `≤ reorderPoint` sugiere hasta `max(maxLevel ?? parLevel, reorderPoint)` menos el stock efectivo.
- [ ] El tránsito (OCs abiertas y transferencias `IN_TRANSIT`) reduce `suggestedQty` y cuenta para el disparo; `suggested-orders-in-transit.test.ts` se actualiza y pasa.
- [ ] Tests existentes `inv05-par-http-v3.test.ts`, `par-by-day.test.ts` y `inv05-par-and-snapshots-db.test.ts` siguen en verde (actualizando expectativas sólo donde el nuevo campo `reorderPoint` cambie el shape, sin romper contrato de `parLevel`/`suggestedOrderQty`).

**Verification:**
- [ ] Migration generated/applied: `pnpm db:generate` y `pnpm db:migrate`
- [ ] Tests pass: `pnpm test:unit tests/unit/inventory/inv-ctl-04-reorder-point.test.ts tests/unit/inventory/suggested-orders-in-transit.test.ts tests/unit/inventory/inv05-par-http-v3.test.ts tests/unit/inventory/par-by-day.test.ts`
- [ ] Lint clean: `pnpm run lint`
- [ ] Manual check: ver una fila del reporte par-level con `avgDailyDemand`, `safetyStockQty` y `reorderPoint`, y confirmar que sugerencias no propone comprar por encima del stock efectivo + tránsito.

**Dependencies:** Checkpoint 1

**Files likely touched:**
- `lib/db/schema/branch-inventory-par.ts`
- `drizzle/<nueva_migracion>.sql`
- `lib/inventory/reorder-point.ts` (nuevo)
- `lib/services/inventory-reports-service.ts`
- `lib/services/suggested-order-service.ts`
- `lib/services/branch-par-config-service.ts` (DTO/upsert de `safetyStockQty`)
- `app/api/inventory/par-configs/route.ts` (aceptar `safetyStockQty` en upsert)
- `tests/unit/inventory/inv-ctl-04-reorder-point.test.ts`

**Estimated scope:** Medium (7–8 files)

---

#### Task INV-CTL-05: Par por días de cobertura y recálculo sugerido auditado

**Description:** Agregar `target_cover_days integer` nullable (check `1..365`) a `branch_inventory_par_configs`. Implementar la fórmula pura `computeCoveragePar({ avgDailyDemand, targetCoverDays, safetyStockQty, minLevel }) = round4(max(minLevel, avgDailyDemand × targetCoverDays + safetyStockQty))`. Extender `ParLevelRow` con `targetCoverDays`, `recommendedParLevel`, `parDelta`, `parBasis` (`MANUAL` | `COVERAGE` | `DEMAND_LEAD_TIME`) y `recalcSuggested` (cuando hay `target_cover_days` y el `parLevel` manual vigente difiere del recomendado). El par manual se conserva (watchdog) y la diferencia se marca como sugerencia. Crear `POST /api/inventory/par-configs/recalculate` con body `{ branchId, itemIds?, apply? }`: por defecto es preview (`apply` ausente/false) y con `apply: true` actualiza `parLevel` vía `upsertBranchParConfig` (auditoría `AUD-02`).

**Acceptance criteria:**
- [ ] `branch_inventory_par_configs.target_cover_days` es nullable, entero entre 1 y 365, validado en API (`400` fuera de rango); la migración no rompe configuraciones existentes.
- [ ] `computeCoveragePar` cumple el ejemplo: `avgDailyDemand=10`, `targetCoverDays=7`, `safetyStockQty=5`, `minLevel=0` → `75`; respeta `minLevel` cuando es mayor; redondea a 4 decimales.
- [ ] Con `parLevel` manual `60` y recomendado `75`, el reporte devuelve `targetCoverDays=7`, `recommendedParLevel=75`, `parDelta=15`, `parBasis='COVERAGE'`, `recalcSuggested=true` y conserva `parLevel=60` hasta aplicar el recálculo.
- [ ] Sin `target_cover_days`, el comportamiento de par existente no cambia: `parBasis` es `MANUAL` si hay par manual y `DEMAND_LEAD_TIME` si el par es derivado por demanda/lead time; `recalcSuggested=false` y `parDelta` coherente (o `null` si no aplica).
- [ ] `POST /api/inventory/par-configs/recalculate` valida tenant, permiso `inventory.update` y alcance de sucursal (`403` fuera de alcance / `404` sucursal de otra empresa); en preview no escribe y devuelve filas con `itemId`, `parLevel`, `recommendedParLevel`, `parDelta`, `recalcSuggested`.
- [ ] Con `apply: true`, actualiza sólo los ítems indicados (o todos los que tengan `recalcSuggested` si `itemIds` se omite) usando `upsertBranchParConfig` y registra auditoría; la respuesta indica qué filas se aplicaron y el nuevo `parLevel` coincide con el recomendado.
- [ ] `GET /api/inventory/reports/par-level` y `GET/PUT /api/inventory/par-configs` exponen `targetCoverDays` y los nuevos campos sin romper `inv05-par-http-v3.test.ts` ni `par-by-day.test.ts`.

**Verification:**
- [ ] Migration generated/applied: `pnpm db:generate` y `pnpm db:migrate`
- [ ] Tests pass: `pnpm test:unit tests/unit/inventory/inv-ctl-05-par-coverage.test.ts tests/unit/inventory/inv-ctl-05-par-recalculate-http.test.ts tests/unit/inventory/inv05-par-http-v3.test.ts`
- [ ] Lint clean: `pnpm run lint`
- [ ] Manual check: configurar `targetCoverDays=7` con par manual menor al recomendado, llamar preview y luego `apply: true`; verificar cambio de `parLevel` en reporte y auditoría.

**Dependencies:** `INV-CTL-04`

**Files likely touched:**
- `lib/db/schema/branch-inventory-par.ts`
- `drizzle/<nueva_migracion>.sql`
- `lib/inventory/reorder-point.ts` (`computeCoveragePar`)
- `lib/services/inventory-reports-service.ts`
- `lib/services/branch-par-config-service.ts`
- `app/api/inventory/par-configs/route.ts`
- `app/api/inventory/par-configs/recalculate/route.ts` (nuevo)
- `components/inventory/...` (campo `targetCoverDays` en configuración de par, si se expone UI)
- `tests/unit/inventory/inv-ctl-05-par-coverage.test.ts`
- `tests/unit/inventory/inv-ctl-05-par-recalculate-http.test.ts`

**Estimated scope:** Medium (7–9 files)

---

### Checkpoint 2: After INV-CTL-04 to INV-CTL-05
- [ ] `pnpm test:unit` de inventario en verde, incluidos `suggested-orders-in-transit.test.ts`, `inv05-par-http-v3.test.ts` y `par-by-day.test.ts`
- [ ] `pnpm run lint` y `pnpm run build` sin errores
- [ ] `reorderPoint` ya no es alias de `parLevel`; preview de recálculo no escribe y `apply` audita
- [ ] Revisión del equipo antes de planificador de conteos y trazabilidad

---

### Phase 3: Control Operativo (P1)

#### Task INV-CTL-06: Planificador de conteos cíclicos ABC con cadencia configurable e idempotencia

**Description:** Crear la configuración por empresa `inventory_cyclic_count_configs` (`enabled`, cadencia por clase `DAILY|TWICE_WEEKLY|WEEKLY|MONTHLY|OFF`, `lookback_days`, `max_daily_critical`, `updated_by`, timestamps), con defaults de la guía: A=`DAILY`, B=`TWICE_WEEKLY` (lunes y jueves), C=`WEEKLY`. Implementar `lib/inventory/cyclic-count-planner.ts` puro con calendario determinista, catch-up de período vencido y clasificación ABC basada en costo de consumo del lookback (no sólo costo unitario). Crear `inventory_cyclic_count_runs` (empresa, sucursal, fecha de negocio, `workflow_instance_id`, `item_ids`, unique por empresa/sucursal/fecha) para idempotencia. Extender `StockCountService.createStockCountInstance` con `itemIds?: string[]` para contar sólo los SKU debidos. Agregar cron diario `0 6 * * *` (TZ México) que itera empresas `ACTIVE` y sucursales activas, crea a lo más un conteo cíclico por sucursal/día asignado al gerente y registra el run. Exponer `GET/PUT /api/inventory/cyclic-counts` (configuración + preview de SKU debidos) con `requireTenantAuth`, `hasPermission`, branch scope. Mantener `filterItemsForCountCadence`/`ABC_CADENCE_POLICY` (o adaptarlos) sin romper `GET /api/inventory/high-value` ni `abc-classification.test.ts`.

**Acceptance criteria:**
- [ ] Existe `inventory_cyclic_count_configs` con una fila por empresa (unique `company_id`), cadencias válidas (`DAILY|TWICE_WEEKLY|WEEKLY|MONTHLY|OFF`), `lookback_days` positivo (default 30), `max_daily_critical` positivo (default 10) y defaults de guía; `GET` resuelve defaults si no hay fila.
- [ ] El planificador puro calcula clase ABC por **costo de consumo** del lookback (`Σ consumo × costo unitario`) y respeta `max_daily_critical`; `TWICE_WEEKLY` sólo programa lunes y jueves (ISO), `WEEKLY` un día fijo de la semana, `MONTHLY` un día fijo del mes, `DAILY` todos los días, `OFF` nunca.
- [ ] El calendario hace catch-up: si el período (semana/mes) ya inició y no hubo run para la sucursal en ese período, el SKU se considera debido aunque el día exacto haya pasado; el resultado para una misma fecha/serie es determinista.
- [ ] `inventory_cyclic_count_runs` tiene unique `(company_id, branch_id, business_date)`; ejecutar el cron dos veces el mismo día para la misma sucursal no crea un segundo conteo ni duplica el run (idempotencia verificada).
- [ ] El cron diario itera sólo empresas `ACTIVE` y sucursales activas, resuelve el gerente de la sucursal, crea el conteo con `StockCountService.createStockCountInstance` pasando `itemIds` de los SKU debidos y no falla una sucursal por falta de gerente (registra y continúa con las demás).
- [ ] `createStockCountInstance` con `itemIds` genera el conteo sólo para esos ítems (validando que pertenezcan a la empresa/sucursal); sin `itemIds` el comportamiento actual por categoría queda intacto.
- [ ] `GET /api/inventory/cyclic-counts` (config + preview opcional por `branchId`) y `PUT /api/inventory/cyclic-counts` (actualizar config) exigen tenant/permiso y branch scope; un gerente no puede previsualizar otra sucursal; `PUT` registra `updated_by` y audita.
- [ ] `GET /api/inventory/high-value` y `tests/unit/inventory/abc-classification.test.ts` siguen pasando sin regresión.

**Verification:**
- [ ] Migration generated/applied: `pnpm db:generate` y `pnpm db:migrate`
- [ ] Tests pass: `pnpm test:unit tests/unit/inventory/inv-ctl-06-cyclic-count-planner.test.ts tests/unit/inventory/inv-ctl-06-cyclic-counts-http.test.ts tests/unit/inventory/abc-classification.test.ts`
- [ ] Lint clean: `pnpm run lint`
- [ ] Manual check: configurar cadencias, consultar preview para una sucursal y ejecutar el handler del cron dos veces con la misma fecha de negocio → un solo run/conteo.

**Dependencies:** Checkpoint 2

**Files likely touched:**
- `lib/db/schema.ts` y/o `lib/db/schema/cyclic-counts.ts` (nuevo) + `lib/db/schema/index.ts`
- `drizzle/<nueva_migracion>.sql`
- `lib/inventory/cyclic-count-planner.ts` (nuevo)
- `lib/inventory/abc-classification.ts` (extensión compatible)
- `lib/services/stock-count-service.ts`
- `lib/services/cyclic-count-service.ts` (nuevo, orquesta config/plan/run)
- `app/api/inventory/stock-count/route.ts` (aceptar `itemIds` opcional si aplica)
- `app/api/inventory/cyclic-counts/route.ts` (nuevo)
- `lib/inngest/functions/cron-cyclic-counts.ts` (nuevo) + `lib/inngest/functions/index.ts`
- `tests/unit/inventory/inv-ctl-06-cyclic-count-planner.test.ts`
- `tests/unit/inventory/inv-ctl-06-cyclic-counts-http.test.ts`

**Estimated scope:** Large (10–13 files)

---

#### Task INV-CTL-07: Etiquetas QR de recepción/lote con impresión desde recepción

**Description:** Crear el payload puro `lib/inventory/batch-label.ts` que arma la etiqueta de un lote con un QR compacto que apunta al detalle autenticado del lote (`/dashboard/inventory/lotes?batchId=<id>`, sin datos sensibles) y campos legibles: nombre del insumo, SKU, lote, caducidad, fecha de recepción, sucursal y cantidad/unidad. Exponer `GET /api/inventory/batches/[id]/label` (y, opcionalmente, una variante para lote de etiquetas por recepción) con sesión/tenant, `hasPermission`, scope de sucursal y `assertBranchOfCompany`; cross-tenant responde `404`. En la UI de recepción agregar botón **Imprimir etiquetas** que genere el PDF con `qrcode.react` + `jspdf`/`jspdf-autotable` ya instalados. El escaneo/consulta reutiliza `GET /api/inventory/batches?id=<batchId>&trace=true` o la página de lotes existente.

**Acceptance criteria:**
- [ ] `buildBatchLabelPayload(batch, item, branch, options?)` es puro y determinista: devuelve `{ qrPayload, itemName, sku, lotNumber, expirationDate, receivedAt, branchName, quantity, unit, batchId }`; `qrPayload` contiene sólo la ruta relativa `/dashboard/inventory/lotes?batchId=<uuid>` y no incluye costos ni datos personales.
- [ ] `GET /api/inventory/batches/[id]/label` exige autenticación y permiso `inventory.read`, valida que el lote pertenezca al tenant y a una sucursal dentro del alcance del usuario; lote de otra empresa o sucursal no permitida → `404`/`403` según corresponda (sin filtrar existencia cross-tenant).
- [ ] La respuesta trae los campos de la etiqueta listos para imprimir; un lote sin caducidad o sin lote muestra `null`/“Sin caducidad”/“Sin lote” sin romper la etiqueta.
- [ ] La UI de recepción muestra el botón **Imprimir etiquetas** para las recepciones completadas y genera un PDF con QR + campos legibles usando las dependencias ya instaladas; el QR decodifica a la URL de consulta del lote y esa URL abre el lote autenticado.
- [ ] El endpoint de consulta reutilizado (`GET /api/inventory/batches?id=<batchId>&trace=true`) sigue funcionando y respeta el mismo scope de sucursal; no se agrega un endpoint público de escaneo.
- [ ] Tests puros y HTTP cubren payload, auth/permiso, alcance de sucursal y `404` cross-tenant.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/inventory/inv-ctl-07-batch-label.test.ts tests/unit/inventory/inv-ctl-07-batch-label-http.test.ts`
- [ ] Lint clean: `pnpm run lint`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: recibir un insumo, imprimir etiquetas y escanear el QR con el navegador autenticado → abre el detalle del lote correcto.

**Dependencies:** Checkpoint 2

**Files likely touched:**
- `lib/inventory/batch-label.ts` (nuevo)
- `app/api/inventory/batches/[id]/label/route.ts` (nuevo)
- `components/inventory/receiving-workflow.tsx` / `receiving-form.tsx` (botón e impresión PDF)
- `app/dashboard/inventory/receiving/page.tsx` (pasar ids de lotes/recibo si aplica)
- `app/api/inventory/batches/route.ts` (sólo si falta soporte `trace`/scope que reutiliza el escaneo)
- `tests/unit/inventory/inv-ctl-07-batch-label.test.ts`
- `tests/unit/inventory/inv-ctl-07-batch-label-http.test.ts`

**Estimated scope:** Medium (5–7 files)

---

#### Task INV-CTL-08: Valorización diaria y KPIs de merma/compras, rotación y días de inventario

**Description:** Crear `inventory_daily_valuations` (empresa, sucursal, `valuation_date date`, `value_cents bigint`, unique empresa/sucursal/fecha, timestamps) poblada de forma idempotente por `InventorySnapshotService` / cron diario existente `cron-inventory-snapshot`: valora todos los ítems activos con `sum(currentQuantity × coalesce(batch.unitCost, item.averageCost, item.lastCost, item.standardCost))` sobre lotes `AVAILABLE` con cantidad `> 0`. Crear `lib/inventory/inventory-kpis.ts` puro con `wasteToPurchasesBps = round(trueWasteLossCents / purchasesCents × 10000)` (`null` si compras `0`), `inventoryTurnover = cogsCents / averageInventoryValueCents` y `daysOnHand = averageInventoryValueCents / (cogsCents / periodDays)`. Crear `InventoryKpiService` que obtiene compras como suma de `receiving_report_items.line_total` de recepciones del período/empresa/sucursal, merma real vía `InventoryReportsService.getWasteReport` (`trueWasteLossCents`), COGS vía `getCogsReport` e inventario promedio desde `inventory_daily_valuations`. Exponer estados explícitos si falta historial (`NO_VALUATION_HISTORY`, `NO_COGS`, `NO_PURCHASES`). Nueva ruta `GET /api/inventory/reports/control-kpis` con scope y permisos.

**Acceptance criteria:**
- [ ] `inventory_daily_valuations` tiene unique `(company_id, branch_id, valuation_date)` y se puebla idempotentemente (upsert) para la fecha de negocio del snapshot, incluyendo todos los ítems activos con stock, no sólo los de alto valor; la migración es ampliable.
- [ ] El cálculo de valor diario usa la precedencia de costo `batch.unitCost → item.averageCost → item.lastCost → item.standardCost`, redondea cada lote a centavos con `Math.round` y suma en `bigint`/entero; lotes `DEPLETED`/`EXPIRED`/`QUARANTINED` no se valorizan.
- [ ] `wasteToPurchasesBps`: `trueWasteLossCents=5000`, `purchasesCents=100000` → `500` bps; `purchasesCents=0` → `null` y estado `NO_PURCHASES`.
- [ ] `inventoryTurnover`: `cogs=1_000_000`, promedio inventario `250_000` → `4`; `daysOnHand` con período de 30 días → `7.5`; promedio `0` o COGS `0` → `null` con estado correspondiente (`NO_VALUATION_HISTORY` / `NO_COGS`).
- [ ] `InventoryKpiService` agrega compras por `receivingReportItems.lineTotal` en el rango y sucursal, merma real con `getWasteReport` (`trueWasteLossCents`, excluyendo `STAFF`/`COURTESY` por la lógica existente) y COGS con `getCogsReport`; el inventario promedio es el promedio de las valorizaciones diarias del período (sólo días con fila) y declara `NO_VALUATION_HISTORY` si no hay filas.
- [ ] `GET /api/inventory/reports/control-kpis?branchId&startDate&endDate` exige tenant, permiso `inventory.read` y branch scope (`GERENTE` fijo a su sucursal; `branchId` ajeno → `403`/`404`), valida fechas y devuelve métricas + `missingData`/estado explícito; no expone datos de otra empresa.
- [ ] Tests puros y de endpoint cubren fórmulas, casos cero/faltantes, auth/scope y el estado explícito de cada faltante.

**Verification:**
- [ ] Migration generated/applied: `pnpm db:generate` y `pnpm db:migrate`
- [ ] Tests pass: `pnpm test:unit tests/unit/inventory/inv-ctl-08-inventory-kpis.test.ts tests/unit/inventory/inv-ctl-08-control-kpis-http.test.ts tests/unit/inventory/inventory-reports-accuracy.test.ts`
- [ ] Lint clean: `pnpm run lint`
- [ ] Manual check: ejecutar el snapshot diario dos veces para la misma fecha/sucursal → una sola fila de valorización; consultar control-kpis y ver estados cuando falta COGS o compras.

**Dependencies:** Checkpoint 2 (se beneficia de `INV-CTL-03` para el COGS con equivalencias)

**Files likely touched:**
- `lib/db/schema.ts` y/o `lib/db/schema/inventory-daily-valuations.ts` (nuevo) + `lib/db/schema/index.ts`
- `drizzle/<nueva_migracion>.sql`
- `lib/inventory/inventory-kpis.ts` (nuevo)
- `lib/services/inventory-snapshot-service.ts`
- `lib/inngest/functions/cron-inventory-snapshot.ts`
- `lib/services/inventory-kpi-service.ts` (nuevo)
- `app/api/inventory/reports/control-kpis/route.ts` (nuevo)
- `tests/unit/inventory/inv-ctl-08-inventory-kpis.test.ts`
- `tests/unit/inventory/inv-ctl-08-control-kpis-http.test.ts`

**Estimated scope:** Medium–Large (8–10 files)

---

#### Task INV-CTL-09: Política FEFO/FIFO configurable por insumo en la asignación de lotes

**Description:** Agregar `inventory_items.batch_allocation_policy text not null default 'FEFO'` con check `FEFO|FIFO`, validarlo en creación/actualización de productos y exponerlo en API/formulario. Implementar `resolveItemAllocationPolicy(policy)` puro: `FEFO` → `{ strategy: 'FEFO', expiration: 'UNKNOWN' }` (conserva el comportamiento actual que exige caducidad) y `FIFO` → `{ strategy: 'FIFO', expiration: 'NONE' }` (permite lotes sin caducidad, ordena por `receivedAt`/`createdAt` y excluye vencidos). Hacer que `allocateScopedBatches` cargue la política del insumo desde la base y la pase a `allocateEligibleBatches`; ninguna ruta ni request acepta política del cliente. Actualizar `allocateFEFO` y call sites para respetar la política del insumo sin romper el comportamiento FEFO por defecto.

**Acceptance criteria:**
- [ ] `inventory_items.batch_allocation_policy` es `text not null default 'FEFO'` con check `FEFO|FIFO`; filas existentes quedan en `FEFO`; API de productos acepta y devuelve el campo (`400` con valor inválido) y el formulario de producto permite elegirlo.
- [ ] `resolveItemAllocationPolicy('FEFO')` devuelve `{ strategy: 'FEFO', expiration: 'UNKNOWN' }`; `'FIFO'` devuelve `{ strategy: 'FIFO', expiration: 'NONE' }`.
- [ ] Con política `FIFO`, la asignación toma primero el lote recibido más antiguo aunque otro lote venza antes; con `FEFO` sigue tomando primero el de caducidad más próxima.
- [ ] En `FIFO`, un lote sin caducidad es elegible y se ordena por recepción; en `FEFO`, un lote sin caducidad queda excluido como hasta ahora; en ambas políticas los lotes vencidos quedan excluidos.
- [ ] `allocateScopedBatches` obtiene la política del insumo dentro del alcance `companyId`/`branchId`/`itemId`; un ítem de otra empresa no influye en la política ni en los lotes elegidos, y un request manipulado con `policy` no cambia el resultado.
- [ ] Tests existentes `batch-allocation-policy.test.ts`, `fefo-allocator-db.test.ts`, `production-fefo-db.test.ts`, `transfer-fefo-db.test.ts` y `recipe-waste-fefo.test.ts` siguen en verde (FEFO default intacto).

**Verification:**
- [ ] Migration generated/applied: `pnpm db:generate` y `pnpm db:migrate`
- [ ] Tests pass: `pnpm test:unit tests/unit/inventory/inv-ctl-09-item-allocation-policy.test.ts tests/unit/inventory/batch-allocation-policy.test.ts tests/unit/inventory/fefo-allocator-db.test.ts`
- [ ] Lint clean: `pnpm run lint`
- [ ] Manual check: marcar un insumo como `FIFO`, crear dos lotes (uno más antiguo sin caducidad y otro más nuevo con caducidad próxima) y consumir: debe salir el más antiguo; con `FEFO` debe salir el de caducidad próxima.

**Dependencies:** Checkpoint 2

**Files likely touched:**
- `lib/db/schema.ts`
- `drizzle/<nueva_migracion>.sql`
- `lib/services/batch-allocation-policy.ts`
- `lib/services/fefo-allocator.ts`
- `lib/services/inventory-service.ts` y otros call sites de `allocateFEFO`/`allocateScopedBatches`
- `app/api/inventory/products/route.ts`
- `app/api/inventory/products/[id]/route.ts`
- `components/inventory/product-form.tsx`
- `tests/unit/inventory/inv-ctl-09-item-allocation-policy.test.ts`

**Estimated scope:** Medium (7–9 files)

---

#### Task INV-CTL-10: Ventana configurable de alerta de caducidad (`ADVANCE`)

**Description:** Agregar `expiration_alert_days integer not null default 7` (check `1..30`) a `tenant_operating_config` y a `DEFAULT_TENANT_OPERATING_CONFIG`; actualizar el servicio de configuración, el schema de `PUT /api/company/operating-config` (con registro en `configChangeLogs` e invalidación de caché `tenant-operating-config`) y la UI de configuración. Extender `classifyExpirationWindow(expirationDate, now, leadDays = 7)` para agregar la ventana temprana `ADVANCE` cuando faltan `>48h` y `≤ leadDays` días, conservando `H48`, `H24` y `EXPIRED` con sus límites inclusivos actuales. Agregar mensaje en `buildExpirationNotification` para `ADVANCE` (severidad `BAJA`). En `ExpirationAlertService.processExpirationCutoffs`, cargar la ventana por empresa en batch (sin N+1), usar cutoff `max(leadDays × 24h, 48h)`, persistir `window` en `inventory_expiration_alerts` (unique existente `batch_id + window`) y no re-notificar la misma ventana. Compatible con filas existentes `H48`/`H24`/`EXPIRED`.

**Acceptance criteria:**
- [ ] `tenant_operating_config.expiration_alert_days` es `integer not null default 7` con check `1..30`; la migración no rompe filas existentes; `DEFAULT_TENANT_OPERATING_CONFIG.expirationAlertDays` es `7` y las empresas sin fila resuelven `7`.
- [ ] `PUT /api/company/operating-config` acepta `expirationAlertDays` entero `1..30` (`400` fuera de rango), registra el cambio en `configChangeLogs` e invalida la caché; `GET` devuelve el valor vigente; la UI de configuración permite editarlo.
- [ ] `classifyExpirationWindow` conserva `EXPIRED` (`≤ now`), `H48` (`>24h` y `≤48h`) y `H24` (`>0` y `≤24h`) con límites inclusivos actuales; agrega `ADVANCE` para `>48h` y `≤ leadDays × 24h`; con `leadDays ≤ 2` no hay `ADVANCE` (el cutoff efectivo es 48h); fuera de rango devuelve `null`.
- [ ] `buildExpirationNotification` devuelve mensaje en español para `ADVANCE` con severidad `BAJA` y mensaje diferenciado (aviso temprano, no crítico); los textos de `H48`/`H24`/`EXPIRED` no cambian.
- [ ] `processExpirationCutoffs` carga `expirationAlertDays` por empresa en batch (una lectura de configuración por empresa, no por lote), clasifica con `leadDays` de cada empresa, usa cutoff `max(leadDays, 2) × 24h`, persiste `window='ADVANCE'` y no re-notifica si ya existe `(batchId, 'ADVANCE')`; las filas previas `H48`/`H24`/`EXPIRED` siguen evitando re-notificación.
- [ ] El cron `cron-stock-check` no requiere cambios de contrato con el servicio; tests existentes de alertas de caducidad se actualizan y pasan.
- [ ] Tests de clasificación y notificación cubren límites exactos (`24h`, `48h`, `leadDays`, `leadDays=1/2`, lote ya vencido).

**Verification:**
- [ ] Migration generated/applied: `pnpm db:generate` y `pnpm db:migrate`
- [ ] Tests pass: `pnpm test:unit tests/unit/inventory/inv-ctl-10-expiration-window.test.ts lib/services/__tests__/expiration-alert.test.ts`
- [ ] Lint clean: `pnpm run lint`
- [ ] Manual check: cambiar `expirationAlertDays` a 10, crear un lote que vence en 6 días y ejecutar el corte de caducidad → recibe aviso `ADVANCE` una sola vez; ejecutar de nuevo → no re-notifica.

**Dependencies:** Checkpoint 2

**Files likely touched:**
- `lib/db/schema.ts` (`tenantOperatingConfig`)
- `drizzle/<nueva_migracion>.sql`
- `lib/services/tenant-config-service.ts`
- `app/api/company/operating-config/route.ts`
- UI de configuración operativa (`app/dashboard/settings/...` / componente correspondiente)
- `lib/services/expiration-alert-service.ts`
- `lib/inngest/functions/cron-stock-check.ts` (sólo si el contrato de llamada lo requiere)
- `tests/unit/inventory/inv-ctl-10-expiration-window.test.ts`
- `lib/services/__tests__/expiration-alert.test.ts` (actualizar)

**Estimated scope:** Medium (7–8 files)

---

### Checkpoint 3: After INV-CTL-06 to INV-CTL-10
- [ ] `pnpm test:unit tests/unit/inventory/` pasa en verde
- [ ] `pnpm test:unit lib/services/__tests__/expiration-alert.test.ts` pasa en verde
- [ ] `pnpm db:generate` sin drift y `pnpm db:migrate` aplicado
- [ ] `pnpm run lint` y `pnpm run build` sin errores
- [ ] Validación manual integrada: conteo cíclico no duplicado, etiqueta QR abre el lote autenticado, control-kpis muestra estados faltantes correctos, política FIFO/FEFO respetada y aviso `ADVANCE` sin re-notificación
- [ ] Revisión final del equipo y actualización de documentación de usuario/admin si aplica

---

### Phase 4: Fuera de Alcance (P2 — siguiente fase)

Estas brechas se documentan para no mezclarlas con el alcance P0/P1 y se planifican por separado:

- **COGS por fórmula de inventario:** cálculo `II + compras − IF ± ajustes` para períodos sin receta vendida o como conciliación del COGS por receta. Requiere definir fuentes de inventario inicial/final (`inventory_daily_valuations` de `INV-CTL-08` es insumo, no solución completa), tratamiento de ajustes/mermas y conciliación con `inventory_period_snapshots`.
- **POS en vivo:** integración en tiempo real con proveedores POS para ventas/consumo y disparo de descuentos de inventario, con idempotencia, credenciales por empresa y manejo de reintentos.

**No forma parte de este plan:** no se agregan tareas, endpoints ni migraciones para estos puntos; cualquier trabajo futuro debe partir de los datos confiables que dejan `INV-CTL-03`, `INV-CTL-08` y `INV-CTL-09`.
