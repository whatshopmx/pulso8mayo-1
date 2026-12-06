# Implementation Plan: Remediación del Módulo de Inventario para Grupos QSR (1 Marca · 3–15 Sucursales)

## Overview

Este plan descompone en **17 tareas verticales pequeñas (XS–M)** la remediación del módulo de inventario de Pulso HORECA para cadenas QSR de 1 marca con 3 a 15 sucursales en México. Ataca en orden estricto de riesgo: (1) corrección de bugs de cálculo en el reporte de varianza (AvT) y hueco RBAC, (2) tolerancia operativa en la carga POS y persistencia corporativa de mapeos, (3) brechas críticas de piso QSR (merma de platillo terminado, conteo rápido multi-unidad/shelf-to-sheet/paralelo, modificadores/empaques por canal e ingesta POS), y (4) escala con CEDIS/Comisariato y consolidación de rutas redundantes.

## Architecture Decisions

- **Un solo motor de cálculo teórico:** `ReportsService.getVarianceReport` debe dejar de mantener un expander paralelo sin conversiones ni rendimientos; reutilizará `recipe-cost-engine.ts` y los snapshots históricos de `sales_consumption_revisions` cuando existan.
- **Migraciones estrictamente aditivas:** Todo cambio de esquema usará columnas nullable o con defaults seguros (`pnpm db:generate` → `pnpm db:migrate`), preservando compatibilidad hacia atrás con tenants existentes (`saleShortfallPolicy = 'BLOCK'`, `branchType = 'STORE'`). Nunca usar `pnpm db:push` destructivo.
- **Contratos de catálogo operativo:** Cualquier campo nuevo en `tenantOperatingConfig` se declara en `lib/company/operating-policy-catalog.ts` para mantener en verde los contract tests estáticos.
- **Aislamiento multi-tenant y RLS:** Toda tabla nueva incluye `company_id`, índices compuestos y políticas RLS verificables.
- **Vertical slicing sin "big bang":** Cada tarea deja el sistema compilando y con pruebas en verde antes de pasar a la siguiente.

## Dependency Graph

```
Fase 1 (P0 — Confiabilidad y RBAC)
  Task 1 (Fix doble resta transferencias AvT)
    └── Task 2 (Conversiones, yield y snapshots en AvT)
  Task 3 (RBAC + auditoría en conteo ciego)  [paralelo con 1–2]
  ─── Checkpoint 1 ───
  Task 4 (Política déficit diferido en ventas POS + schema)
    └── Task 5 (Conciliación de déficits en recepción + badge panel)
  Task 6 (Plantillas corporativas de mapeo + parser Excel/CSV)  [paralelo con 4–5]
  ─── Checkpoint 2 (Fin P0) ───

Fase 2 (P1 — Precisión QSR y Piso)
  Task 7 (Merma de receta terminada con explosión FEFO en API)
    └── Task 8 (Selector Insumo vs Platillo en formulario de merma)
  ─── Checkpoint 3 ───
  Task 9 (Conteos concurrentes por área disjunta)
  Task 10 (Orden shelf-to-sheet por ubicación)  [paralelo con 9]
    └── Task 11 (Captura multi-unidad en cuadrícula de conteo)
  ─── Checkpoint 4 ───
  Task 12 (Modificadores POS en recetas y consumo teórico)
  Task 13 (Reglas de empaques por canal Dine-In/Delivery)  [paralelo con 12]
  Task 14a (Cadencia de cortes configurable + workflow cierre)
  Task 14b (Buzón Email-to-Ingest con adjuntos + cola PENDING_SKU)  [depende de Task 4 y 6]
  ─── Checkpoint 5 (Fin P1) ───

Fase 3 (P2 — Escala CEDIS y UX)
  Task 15 (branchType STORE/CEDIS/DARK_KITCHEN + exclusión en KPIs tienda)
    └── Task 16 (Requisiciones tiendas → Plan producción CEDIS → Transferencias lote)
  Task 17 (Redirección canónica de rutas redundantes de inventario)  [paralelo con 15–16]
  ─── Checkpoint 6 (Fin P2 / Complete) ───
```

---

## Task List

### Phase 1: Confiabilidad, RBAC y Desbloqueo POS (P0)

## Task 1: Remove double subtraction of outgoing transfers in variance report

**Description:** `InventoryReportsService.getUsageReport` ya incorpora `TRANSFER` con signo negativo dentro del flujo neto de `actualQty`, pero `ReportsService.getVarianceReport` vuelve a restar `transfersOutQty` al calcular `varianceQty`. Esta tarea elimina la doble resta y conserva `transfersOutQty` solo como dato informativo.

**Acceptance criteria:**
- [ ] `varianceQty` en `ReportsService.getVarianceReport` se calcula como `actualQty - wasteQty - theoreticalQty` sin volver a restar `transfersOutQty`.
- [ ] Una sucursal con inventario inicial `10`, transferencia saliente `3`, inventario final `5` y consumo teórico `2` reporta `actualQty = 2` y `varianceQty = 0`.
- [ ] `transfersOutQty` sigue devolviéndose en `VarianceReportRow` con valor positivo informativo para trazabilidad en UI.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit tests/unit/inventory/variance-report-accuracy.test.ts tests/unit/inventory/inventory-reports-accuracy.test.ts`
- [ ] Build succeeds: `pnpm run build`

**Dependencies:** None

**Files likely touched:**
- `lib/services/reports-service.ts`
- `tests/unit/inventory/variance-report-accuracy.test.ts`

**Estimated scope:** Small (2 files)

---

## Task 2: Align variance theoretical demand with unit conversions, yield, and historical snapshots

**Description:** Reemplazar `ReportsService.accumulateTheoretical` (que hace N+1 queries y suma cantidades crudas sin convertir unidades ni aplicar `yieldPercent`) para resolver demanda teórica en batch usando `recipe-cost-engine.ts` y priorizar `sales_consumption_revisions.recipeSnapshot` cuando exista una revisión registrada para la venta.

**Acceptance criteria:**
- [ ] Una receta con `150 g` sobre insumo en `KG` y `yieldPercent = 75` calcula `0.2000 KG` de consumo teórico por unidad vendida (en lugar de `150`).
- [ ] Ventas con `sales_consumption_revisions` usan su `recipeSnapshot` histórico y no cambian su teórico al modificar la receta actual.
- [ ] El cálculo elimina el loop de queries N+1 por venta/ingrediente (carga grafo de recetas y conversiones del tenant en batch).

**Verification:**
- [ ] Tests pass: `pnpm run test:unit tests/unit/inventory/variance-report-accuracy.test.ts tests/unit/inventory/cogs-unit-yield.test.ts`
- [ ] Build succeeds: `pnpm run build`

**Dependencies:** Task 1

**Files likely touched:**
- `lib/services/reports-service.ts`
- `lib/services/recipe-cost-engine.ts`
- `tests/unit/inventory/variance-report-accuracy.test.ts`

**Estimated scope:** Medium (3 files)

---

## Task 3: Enforce corporate RBAC and audit log on blind stock count toggle

**Description:** Cerrar el hueco de seguridad en `toggleBlindCountSetting` dentro de la página de conteo físico, restringiendo la mutación a roles corporativos (`SUPER_ADMIN`, `OWNER`, `ADMIN`), ocultando el control a roles de sucursal y registrando el cambio en `AuditService`.

**Acceptance criteria:**
- [ ] `toggleBlindCountSetting` rechaza intentos de `GERENTE`, `SUPERVISOR`, `EMPLEADO` y `READONLY` sin modificar `companies.blindStockCount`.
- [ ] La UI de `/dashboard/inventory/stock-count` solo renderiza el toggle para roles corporativos (`SUPER_ADMIN`, `OWNER`, `ADMIN`).
- [ ] Cada cambio exitoso registra evento de auditoría con `actorId`, `companyId`, valor previo y nuevo.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit tests/unit/inventory/inventory-rbac-control.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Iniciar sesión como `GERENTE` y verificar que el toggle de conteo ciego no aparece y el Server Action no altera el flag.

**Dependencies:** None

**Files likely touched:**
- `app/dashboard/inventory/stock-count/page.tsx`
- `tests/unit/inventory/inventory-rbac-control.test.ts`

**Estimated scope:** XS (2 files)

---

### Checkpoint: After Tasks 1–3
- [ ] `pnpm run test:unit tests/unit/inventory/` pasa al 100%
- [ ] `pnpm run build` sin errores
- [ ] AvT validado sin doble resta ni errores de conversión y RBAC de conteo ciego cerrado
- [ ] Revisión con usuario antes de agregar cambios de esquema de Tasks 4–6

---

## Task 4: Add configurable deferred shortfall policy for POS sales consumption

**Description:** Permitir que un grupo QSR configure `saleShortfallPolicy` (`'BLOCK' | 'DEFER_RECONCILE'`) en `tenantOperatingConfig` para que la ingesta POS nunca pierda ventas del día cuando falte capturar una recepción previa; en modo `DEFER_RECONCILE` se consume el stock disponible por FEFO y se registra el déficit pendiente en `inventory_consumption_shortfalls`.

**Acceptance criteria:**
- [ ] Existe migración aditiva para `tenant_operating_config.sale_shortfall_policy` (default `'BLOCK'`) y tabla `inventory_consumption_shortfalls` (con `company_id`, `branch_id`, `item_id`, `shortfall_qty`, `status`, RLS), registrada en `lib/company/operating-policy-catalog.ts`.
- [ ] En modo `'BLOCK'` el comportamiento actual (`SaleConsumptionError('INSUFFICIENT_STOCK')`) permanece idéntico.
- [ ] En modo `'DEFER_RECONCILE'` los lotes nunca bajan de `0`, la venta queda registrada en `sales_entries`/`sales_consumption_revisions` y se inserta el déficit abierto correspondiente.

**Verification:**
- [ ] Migration generated cleanly: `pnpm db:generate`
- [ ] Tests pass: `pnpm run test:unit tests/unit/inventory/sale-shortfall-policy.test.ts lib/services/__tests__/sale-consumption-contract.test.ts`
- [ ] Build succeeds: `pnpm run build`

**Dependencies:** None

**Files likely touched:**
- `lib/db/schema.ts`
- `lib/services/tenant-config-service.ts`
- `lib/company/operating-policy-catalog.ts`
- `lib/services/sale-consumption-service.ts`
- `tests/unit/inventory/sale-shortfall-policy.test.ts`

**Estimated scope:** Medium (5 files + migration)

---

## Task 5: Reconcile open sale shortfalls on receiving and surface dashboard indicator

**Description:** Cuando una sucursal recibe mercancía en `receiving-service.ts`, liquidar automáticamente (o marcar listos para conciliación FEFO) los déficits abiertos de ese insumo en `inventory_consumption_shortfalls` y mostrar un indicador de déficits pendientes en el dashboard principal de inventario.

**Acceptance criteria:**
- [ ] Al registrar una recepción de un insumo con déficits `OPEN` en la misma sucursal, se reconcilian hasta la cantidad recibida generando movimiento `USAGE` trazable y actualizando el déficit a `RECONCILED` (o reduciendo saldo restante).
- [ ] `GET /api/inventory/dashboard` incluye conteo y monto estimado de déficits `OPEN` respetando `branchId` scope.
- [ ] El panel `/dashboard/inventory` muestra una alerta accionable solo cuando `openShortfallsCount > 0`.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit tests/unit/inventory/sale-shortfall-policy.test.ts tests/unit/inventory/receiving-atomicity.test.ts`
- [ ] Build succeeds: `pnpm run build`

**Dependencies:** Task 4

**Files likely touched:**
- `lib/services/receiving-service.ts`
- `app/api/inventory/dashboard/route.ts`
- `components/inventory/quick-alerts.tsx`
- `tests/unit/inventory/sale-shortfall-policy.test.ts`

**Estimated scope:** Medium (4 files)

---

## Task 6: Persist POS mapping templates per company and support native Excel (.xlsx/.xls)

**Description:** Mover las plantillas de mapeo de columnas de `localStorage` en `sales-entry-client.tsx` a perfiles guardados en BD por `companyId` (reutilizados también por `upload-pos` y correo), y soportar archivos Excel nativos (`.xlsx`/`.xls`) además de `.csv` con detección automática de la fila real de encabezados mediante `pos-column-aliases.ts`.

**Acceptance criteria:**
- [ ] Existe tabla aditiva `pos_csv_mapping_profiles` (scoped por `company_id` y `source`) con endpoints `GET`/`PUT /api/inventory/sales-entry/mapping-profiles` protegidos por `requireTenantAuth`.
- [ ] El parser compartido acepta `.xlsx`, `.xls` y `.csv`, detectando encabezados incluso con filas de título/logo arriba de la tabla.
- [ ] Tanto `/dashboard/inventory/sales-entry` como `POST /api/workflows/smart-links/upload-pos` usan el perfil corporativo guardado con fallback a `guessMapping`.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit tests/unit/inventory/sales-entry-bulk.test.ts tests/unit/inventory/sales-entry-smart-link.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Guardar plantilla como `ADMIN` y subir un `.xlsx` de SoftRestaurant/Excel en ventana incógnita como `GERENTE` verificando parseo automático.

**Dependencies:** None

**Files likely touched:**
- `lib/db/schema/channel-integrations.ts`
- `app/api/inventory/sales-entry/mapping-profiles/route.ts`
- `app/api/workflows/smart-links/upload-pos/route.ts`
- `app/dashboard/inventory/sales-entry/sales-entry-client.tsx`
- `tests/unit/inventory/sales-entry-bulk.test.ts`

**Estimated scope:** Medium (5 files + migration)

---

### Checkpoint: Phase 1 (P0) Complete — After Tasks 4–6
- [ ] `pnpm run test:unit tests/unit/inventory/` (todas las suites en verde)
- [ ] `pnpm run lint` y `pnpm run build` sin errores
- [ ] Revisión humana de resultados de Fase 1 antes de iniciar Fase 2

---

### Phase 2: Precisión QSR y Velocidad Operativa en Piso (P1)

## Task 7: Support finished-recipe waste explosion via FEFO in waste API

**Description:** Extender `POST /api/inventory/waste` para permitir registrar merma de producto terminado (`targetType: 'RECIPE'`) en motivos operativos (`CUSTOMER_RETURN`, `DAMAGED`, `QUALITY`, `SPILLAGE`, `STAFF`, `COURTESY`), explotando los ingredientes de la receta y descontándolos por FEFO en una sola transacción.

**Acceptance criteria:**
- [ ] `POST /api/inventory/waste` con `targetType: 'RECIPE'`, `recipeId` y `quantity` expande ingredientes vía `expandRecipeLeaves` y descuenta lotes por FEFO dentro de una transacción atómica (o crea `PENDING_APPROVAL` sin descontar si el motivo es `STAFF`/`COURTESY`).
- [ ] El costo registrado (`totalLoss`) se calcula desde el costo unitario real de los lotes consumidos (o costo de ficha cuando está pendiente de aprobación).
- [ ] El flujo actual de merma por insumo crudo (`targetType: 'ITEM'` o ausente) mantiene 100% compatibilidad hacia atrás.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit tests/unit/inventory/recipe-waste-fefo.test.ts`
- [ ] Build succeeds: `pnpm run build`

**Dependencies:** None

**Files likely touched:**
- `app/api/inventory/waste/route.ts`
- `app/api/inventory/waste/[id]/approval/route.ts`
- `lib/services/recipe-production.ts`
- `tests/unit/inventory/recipe-waste-fefo.test.ts`

**Estimated scope:** Medium (4 files)

---

## Task 8: Add finished-recipe selector to waste capture UI

**Description:** Agregar un selector rápido ("Insumo crudo" vs "Platillo / Receta") en `WasteForm` para que el gerente o supervisor en piso pueda registrar mermas de platillos armados (devoluciones, caídas, errores de comanda) sin buscar ingrediente por ingrediente.

**Acceptance criteria:**
- [ ] `WasteForm` permite alternar entre captura por Insumo y por Platillo/Receta, ocultando el selector de lote cuando se elige Platillo.
- [ ] Muestra la estimación de pérdida económica del platillo antes de confirmar en el diálogo destructivo.
- [ ] Al confirmar, invalida `["inventory", "waste-history"]` y muestra el nombre de la receta en el historial de mermas.

**Verification:**
- [ ] Tests pass: `pnpm test:e2e tests/inventory-waste.spec.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Registrar merma de 2 platillos por `CUSTOMER_RETURN` desde `/dashboard/inventory/waste` y comprobar descuento en kardex de ingredientes.

**Dependencies:** Task 7

**Files likely touched:**
- `components/inventory/waste-form.tsx`
- `app/dashboard/inventory/waste/waste-history-client.tsx`
- `tests/inventory-waste.spec.ts`

**Estimated scope:** Small (3 files)

---

### Checkpoint: After Tasks 7–8
- [ ] Merma por insumo y merma por platillo terminado funcionan de extremo a extremo
- [ ] Tests unitarios + E2E de merma en verde

---

## Task 9: Allow concurrent stock counts across disjoint branch areas

**Description:** Relajar la restricción en `StockCountService` que impide iniciar más de un conteo activo por sucursal, pasando a validar traslape real de `(branchId, category, storageLocationId)` para permitir conteos paralelos (p. ej. cocina fría + almacén seco simultáneamente).

**Acceptance criteria:**
- [ ] Dos usuarios pueden iniciar conteos activos simultáneos en la misma sucursal siempre que sus categorías o ubicaciones (`storageLocationId`) no se traslapen.
- [ ] Intentar iniciar un conteo que comparta categoría sin filtro de ubicación (o la misma ubicación + categoría) sigue devolviendo error controlado (`active-count` / `409`).
- [ ] Al aprobar ajustes de ambos conteos, cada uno procesa solo su subconjunto de filas sin corromper las del otro.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit tests/unit/inventory/stock-count-launcher.test.ts tests/unit/inventory/stock-count-concurrency.test.ts`
- [ ] Build succeeds: `pnpm run build`

**Dependencies:** None

**Files likely touched:**
- `lib/services/stock-count-service.ts`
- `app/api/inventory/stock-count/route.ts`
- `tests/unit/inventory/stock-count-concurrency.test.ts`

**Estimated scope:** Small (3 files)

---

## Task 10: Add shelf-to-sheet sort order for storage locations

**Description:** Agregar `sortOrder` configurable por insumo/ubicación para que las filas del conteo físico se presenten en el orden exacto de recorrido del almacén o cámara fría (shelf-to-sheet) en vez de orden alfabético.

**Acceptance criteria:**
- [ ] Existe migración aditiva para columna `sort_order` (integer, nullable) en la configuración de ubicación/ítem y consulta de `StockCountService.getCountRows` ordena por `sortOrder ASC NULLS LAST, name ASC`.
- [ ] El administrador o gerente puede reordenar ítems dentro de una ubicación en `location-manager.tsx`.
- [ ] Si una ubicación no tiene orden configurado, conserva el orden alfabético actual sin cambios.

**Verification:**
- [ ] Migration generated cleanly: `pnpm db:generate`
- [ ] Tests pass: `pnpm run test:unit tests/unit/inventory/batch-storage-location.test.ts`
- [ ] Build succeeds: `pnpm run build`

**Dependencies:** None

**Files likely touched:**
- `lib/db/schema.ts`
- `lib/services/stock-count-service.ts`
- `app/api/inventory/storage-locations/[id]/route.ts`
- `components/inventory/location-manager.tsx`
- `tests/unit/inventory/batch-storage-location.test.ts`

**Estimated scope:** Medium (5 files + migration)

---

## Task 11: Enable multi-unit compound capture in stock count grid

**Description:** Permitir capturar cantidades compuestas por presentación en `StockCountGrid` (p. ej. `2 Cajas + 3 Bolsas + 0.5 KG`) usando las conversiones registradas en `unit_conversions`, convirtiendo automáticamente a la unidad base antes de persistir el borrador y calcular varianzas.

**Acceptance criteria:**
- [ ] Para insumos que tienen conversiones registradas en `unit_conversions`, la fila en `StockCountGrid` ofrece captura rápida por presentaciones y muestra el total consolidado en unidad base en tiempo real.
- [ ] El valor guardado en el borrador sigue siendo compatible con el contrato `numeric(12,4)` de la unidad base y conserva detalle de desglose opcional para revisión.
- [ ] Insumos sin conversiones mantienen el input único actual con navegación por `Enter`/`Tab`.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit tests/unit/inventory/stock-count-multiunit.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Capturar `2 CAJA (12 KG)` + `0.5 KG` en móvil/tablet y verificar que guarda `24.5000 KG`.

**Dependencies:** Task 10

**Files likely touched:**
- `components/inventory/stock-count-grid.tsx`
- `lib/workflows/stock-count-grid.ts`
- `app/api/inventory/stock-count/rows/route.ts`
- `tests/unit/inventory/stock-count-multiunit.test.ts`

**Estimated scope:** Medium (4 files)

---

### Checkpoint: After Tasks 9–11
- [ ] Conteos paralelos, orden shelf-to-sheet y captura multi-unidad probados y en verde
- [ ] `pnpm run build` limpio

---

## Task 12: Add recipe modifiers schema and theoretical demand expansion

**Description:** Modelar modificadores de menú QSR (`ADD`, `REMOVE`, `REPLACE` como "extra queso", "sin cebolla", "leche de almendra") vinculados a códigos externos POS para incluirlos en el cálculo de demanda teórica y consumo de ventas.

**Acceptance criteria:**
- [ ] Existe tabla aditiva `recipe_modifiers` (con `company_id`, `external_code`, `action`, `item_id`, `quantity`, `unit`, RLS) y endpoints CRUD bajo `/api/inventory/recipes/modifiers`.
- [ ] `buildSaleRecipeSnapshot` / `saleSnapshotDemand` aplica modificadores recibidos en la línea de venta sin permitir demanda negativa en un ingrediente (`max(0, base + delta)`).
- [ ] Existen pruebas unitarias cubriendo `ADD`, `REMOVE` y `REPLACE` con conversión de unidades.

**Verification:**
- [ ] Migration generated cleanly: `pnpm db:generate`
- [ ] Tests pass: `pnpm run test:unit tests/unit/inventory/recipe-modifiers.test.ts lib/services/__tests__/sale-consumption-snapshot.test.ts`
- [ ] Build succeeds: `pnpm run build`

**Dependencies:** Task 2

**Files likely touched:**
- `lib/db/schema/channel-integrations.ts`
- `lib/services/sale-consumption-snapshot.ts`
- `app/api/inventory/recipes/modifiers/route.ts`
- `tests/unit/inventory/recipe-modifiers.test.ts`

**Estimated scope:** Medium (4 files + migration)

---

## Task 13: Add channel packaging rules for Dine-In, Takeout, and Delivery

**Description:** Crear reglas configurables de empaques/desechables por canal (`DINE_IN`, `TAKEOUT`, `UBER`, `RAPPI`, `DIDI`) a nivel orden, categoría o receta, para descontar automáticamente bolsas, cajas, sellos y cubiertos sin duplicar recetas por canal.

**Acceptance criteria:**
- [ ] Existe tabla aditiva `channel_packaging_rules` (con `company_id`, `channel`, `scope`, `recipe_id?`, `item_id`, `quantity`, `unit`, RLS) y endpoint CRUD `/api/inventory/recipes/packaging`.
- [ ] Al procesar una venta con canal `UBER`/`RAPPI`/`DIDI`/`TAKEOUT`, la demanda teórica agrega los empaques correspondientes de la regla activa.
- [ ] Una venta `DINE_IN` no descuenta empaques exclusivos de delivery.

**Verification:**
- [ ] Migration generated cleanly: `pnpm db:generate`
- [ ] Tests pass: `pnpm run test:unit tests/unit/inventory/channel-packaging.test.ts`
- [ ] Build succeeds: `pnpm run build`

**Dependencies:** Task 2

**Files likely touched:**
- `lib/db/schema/channel-integrations.ts`
- `lib/services/sale-consumption-snapshot.ts`
- `app/api/inventory/recipes/packaging/route.ts`
- `tests/unit/inventory/channel-packaging.test.ts`

**Estimated scope:** Medium (4 files + migration)

---

## Task 14a: Configurable sales-cut cadence for workflows and reminders

**Description:** Agregar `salesMixCadence` (`'DAILY' | 'WEEKLY' | 'BIWEEKLY' | 'MONTHLY'`) en `tenantOperatingConfig` para adaptar el workflow de cierre y `cron-sales-cut-reminder.ts` al ritmo real de cada grupo QSR sin generar falsas alertas diarias en cadenas con cierres semanales o quincenales.

**Acceptance criteria:**
- [ ] Migración aditiva agrega `sales_mix_cadence` (default `'DAILY'`) en `tenant_operating_config`, registrada en `lib/company/operating-policy-catalog.ts`.
- [ ] `cron-sales-cut-reminder.ts` evalúa vencimiento y dedupeKey según la cadencia configurada de la empresa.
- [ ] El cierre por workflow (y smart-link) acepta rangos de periodo (diario/semanal/quincenal/mensual) sin perder trazabilidad por fecha.

**Verification:**
- [ ] Migration generated cleanly: `pnpm db:generate`
- [ ] Tests pass: `pnpm run test:unit tests/unit/inventory/sales-cadence-reminder.test.ts`
- [ ] Build succeeds: `pnpm run build`

**Dependencies:** Task 6

**Files likely touched:**
- `lib/db/schema.ts`
- `lib/services/tenant-config-service.ts`
- `lib/company/operating-policy-catalog.ts`
- `lib/inngest/functions/cron-sales-cut-reminder.ts`
- `tests/unit/inventory/sales-cadence-reminder.test.ts`

**Estimated scope:** Medium (5 files + migration)

---

## Task 14b: Email-to-Ingest attachment webhook and PENDING_SKU resolution queue

**Description:** Implementar un buzón de correo entrante por empresa/sucursal (`POST /api/integrations/email/pos-ingest`) que reciba reportes adjuntos `.xlsx`/`.csv` enviados automáticamente por el POS o reenviados por el gerente, aplique la plantilla corporativa y enrute productos nuevos no reconocidos a una bandeja rápida de resolución `PENDING_SKU` sin rechazar el archivo completo.

**Acceptance criteria:**
- [ ] El webhook verifica firma del proveedor inbound y valida alias de sucursal o remitente autorizado; rechaza correos no autorizados con `401`/`403` y procesa reenvíos de forma idempotente por hash de adjunto.
- [ ] Las filas con SKU/producto nuevo quedan en `channel_import_rows` con `rowStatus = 'PENDING_SKU'` mientras las filas válidas sí se aplican; notifica al `ADMIN` para mapear en 1 clic.
- [ ] Al resolver un `PENDING_SKU` en `/dashboard/inventory/sales-entry`, se crea el mapeo en `channel_sku_mappings` y se aplica el consumo pendiente del lote.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit tests/unit/inventory/email-pos-ingest.test.ts`
- [ ] Build succeeds: `pnpm run build`

**Dependencies:** Task 4, Task 6

**Files likely touched:**
- `app/api/integrations/email/pos-ingest/route.ts`
- `lib/services/channel-import-service.ts`
- `lib/services/channel-mapping-service.ts`
- `app/dashboard/inventory/sales-entry/sales-entry-client.tsx`
- `tests/unit/inventory/email-pos-ingest.test.ts`

**Estimated scope:** Medium (5 files)

---

### Checkpoint: Phase 2 (P1) Complete — After Tasks 12–14
- [ ] `pnpm run test:unit tests/unit/inventory/` y `pnpm run test:integration` en verde
- [ ] Flujo end-to-end (Recepción → Producción → Venta POS con modificador y empaque → Merma receta → Conteo multi-unidad → Reporte AvT) cuadra a ±0.01%
- [ ] Revisión con usuario antes de iniciar Fase 3

---

### Phase 3: Escala CEDIS/Comisariato y Simplificación UX (P2)

## Task 15: Add branchType enum and exclude CEDIS from store KPI rankings

**Description:** Agregar el tipo de unidad `branchType` (`'STORE' | 'CEDIS' | 'DARK_KITCHEN'`, default `'STORE'`) en `branches` para que los centros de producción/abasto no distorsionen promedios de Food Cost ni rankings de ventas de tienda en `CrossBranchService` y `ExecutiveReportService`.

**Acceptance criteria:**
- [ ] Migración aditiva agrega `branch_type` con default `'STORE'` en `branches` sin alterar sucursales existentes.
- [ ] `CrossBranchService.getBranchQSRRanking` y `ExecutiveReportService.getReport` separan o excluyen nodos `CEDIS` de los promedios de venta/Food Cost de tiendas.
- [ ] `SuggestedOrderService` y su UI preseleccionan automáticamente la sucursal `CEDIS` en modo de compra consolidada `CEDIS`.

**Verification:**
- [ ] Migration generated cleanly: `pnpm db:generate`
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/cross-branch-qsr.test.ts tests/unit/inventory/consolidated-orders.test.ts`
- [ ] Build succeeds: `pnpm run build`

**Dependencies:** None

**Files likely touched:**
- `lib/db/schema/core.ts`
- `lib/services/cross-branch-service.ts`
- `lib/services/executive-report-service.ts`
- `app/dashboard/inventory/suggested-orders/page.tsx`
- `lib/services/__tests__/cross-branch-qsr.test.ts`

**Estimated scope:** Medium (5 files + migration)

---

## Task 16: Consolidate branch requisitions into CEDIS production plan and batch transfers

**Description:** Cerrar el flujo de Comisariato para 3–15 sucursales convirtiendo requisiciones abiertas de las tiendas en una sola corrida consolidada de `production_plans` en el `CEDIS` y generando borradores de transferencia FEFO por sucursal destino al completar la producción.

**Acceptance criteria:**
- [ ] Endpoint `POST /api/inventory/production/cedis-consolidate` agrupa requisiciones abiertas de sucursales `STORE` por sub-receta/ítem y crea el `production_plan` diario del `CEDIS`.
- [ ] Al completar las líneas producidas en el `CEDIS`, se generan borradores de transferencia FEFO trazables hacia cada sucursal solicitante por la cantidad asignada.
- [ ] Bloquea acceso si la sucursal origen no tiene `branchType = 'CEDIS'` o no pertenece al tenant.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit tests/unit/inventory/cedis-flow.test.ts`
- [ ] Build succeeds: `pnpm run build`

**Dependencies:** Task 15

**Files likely touched:**
- `lib/services/production-service.ts`
- `app/api/inventory/production/cedis-consolidate/route.ts`
- `app/dashboard/inventory/production/production-client.tsx`
- `tests/unit/inventory/cedis-flow.test.ts`

**Estimated scope:** Medium (4 files)

---

## Task 17: Consolidate redundant inventory dashboard routes into canonical redirects

**Description:** Reducir la dispersión de las 43 páginas bajo `app/dashboard/inventory/` redirigiendo rutas solapadas (`/expirations` → `/lotes`, `/costing` → `/recipes`, `/claims` → `/invoices`, `/reports` → `/reports/operational` o `/reports/executive` según rol) manteniendo intactos todos los deep-links externos.

**Acceptance criteria:**
- [ ] Las rutas legadas (`/expirations`, `/costing`, `/claims`, `/reports`) hacen `redirect()` hacia la ruta/pestaña canónica definida en `inventory-navigation.ts`.
- [ ] Ningún enlace interno de `inventory-navigation.ts`, alertas o mensajes de WhatsApp produce 404 ni bucle de redirección.
- [ ] `inventory-navigation.test.ts` y `pnpm run build` pasan sin advertencias de rutas rotas.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit tests/unit/inventory/inventory-navigation.test.ts`
- [ ] E2E & lint: `pnpm run lint && pnpm run build`

**Dependencies:** None

**Files likely touched:**
- `app/dashboard/inventory/expirations/page.tsx`
- `app/dashboard/inventory/costing/page.tsx`
- `app/dashboard/inventory/claims/page.tsx`
- `app/dashboard/inventory/reports/page.tsx`
- `lib/inventory/inventory-navigation.ts`

**Estimated scope:** Small (5 files)

---

### Checkpoint: Complete — After Tasks 15–17
- [ ] `pnpm run test:unit tests/unit/inventory/` al 100%
- [ ] `pnpm run test:integration` en verde
- [ ] `pnpm test:e2e` en verde
- [ ] `pnpm run lint` y `pnpm run build` sin errores
- [ ] Todos los criterios de aceptación verificados y listos para revisión humana

---

## Parallelization Opportunities

- **Seguro paralelizar:**
  - Fase 1: `Task 3` (RBAC conteo ciego) en paralelo con `Task 1 → Task 2` (AvT); luego `Task 6` (perfiles CSV) en paralelo con `Task 4 → Task 5` (déficits POS).
  - Fase 2: `Task 7 → Task 8` (merma por receta) en paralelo con `Task 9` (conteo paralelo) y `Task 10 → Task 11` (shelf-to-sheet + multi-unidad); `Task 12` (modificadores) en paralelo con `Task 13` (empaques por canal).
  - Fase 3: `Task 17` (redirección de rutas) en paralelo con `Task 15 → Task 16` (CEDIS).
- **Debe ser secuencial:**
  - Migraciones Drizzle (`Tasks 4, 6, 10, 12, 13, 15`) para evitar conflictos de numeración de archivos en `drizzle/`.
  - `Task 1 → Task 2`, `Task 4 → Task 5`, `Task 7 → Task 8`, `Task 10 → Task 11`, `Task 15 → Task 16`.

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Conflictos o regresiones en migraciones Drizzle | High | Solo migraciones aditivas (nullable o con default); nunca `pnpm db:push`; correr migraciones en orden secuencial. |
| Regresión en tenants actuales que esperan bloqueo estricto de stock en ventas POS | High | `saleShortfallPolicy` arranca en `'BLOCK'` por default; `'DEFER_RECONCILE'` es opt-in explícito por empresa. |
| Desfase en contract tests de `tenantOperatingConfig` | Med | Actualizar `lib/company/operating-policy-catalog.ts` dentro de `Task 4` y ejecutar su suite de contrato. |
| Ruptura de links en notificaciones/WhatsApp al consolidar rutas | Med | Usar `redirect()` en Server Components en lugar de borrar carpetas de ruta (`Task 17`). |
| Costo de mantenimiento de conectores POS propietarios | Med | Estrategia Zero-API: plantillas corporativas Excel/CSV + workflows por cadencia + Email-to-Ingest (`Tasks 6, 14a, 14b`) con cola `PENDING_SKU`. |

## Open Questions

- **Política de stock insuficiente en ventas POS (`Task 4`):** Confirmar si el perfil QSR debe activar `DEFER_RECONCILE` por defecto al onboarding (manteniendo `BLOCK` para tenants actuales).
- **Proveedor Email Inbound (`Task 14b`):** Confirmar si usaremos Resend Inbound (ya tienes `RESEND_API_KEY`) o Cloudflare Email Workers para recibir adjuntos de cortes.
