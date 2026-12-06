# Implementation Plan: Remediación Lógica del Módulo Finanzas (Perfil HORECA 3–15 Sucursales)

## Overview

Este plan remedia las brechas detectadas en la auditoría de `dashboard/finance/` frente al perfil real de cliente de Pulso HORECA (`PRODUCT.md`): cadenas restauranteras mexicanas de 3 a 15 sucursales operadas por dueños/ADMIN (visión consolidada sin burocracia), gerentes de sucursal y supervisores de piso. El objetivo es corregir distorsiones en P&L y Flujo de Efectivo, acotar el acceso de `GERENTE` a su ámbito operativo, eliminar bandejas y capturas duplicadas, y alinear el módulo con la operación real de México (carga patronal, liquidez de TPV/apps, calendario fiscal día 17, conteos físicos para food cost y contabilidad opt-in para despacho externo).

## Architecture Decisions

1. **Conservar el principio de "cero cifras inventadas":** Toda mejora en P&L y Flujo de Efectivo mantiene procedencia explícita (`MEASURED`, `DERIVED`, `ESTIMATED`, `SECTOR_DEFAULT`, `NO_DATA`) y no introduce constantes silenciosas.
2. **Una sola verdad para carga patronal:** `pnl-service.ts` reutilizará `getLaborBurden` (ya usado en `labor-cost-service.ts`) para que el costo laboral del P&L y el de la pantalla de Costo Laboral coincidan; si el inquilino no ha configurado el factor, se declara explícitamente como bruto.
3. **No romper esquemas ni datos históricos congelados:** Los nuevos campos en `BranchPnL` (`loadedLabor`, fila `CORPORATE`) serán opcionales/aditivos para mantener compatibilidad con `pnl_snapshots` históricos.
4. **Consolidación en UI antes que migración destructiva de tablas:** En contrapartes (`suppliers`, `payees`, `serviceProviders`) se unifica la experiencia de navegación y consulta en Finanzas sin fusionar destructivamente tablas que soportan compras y antifraude CLABE.
5. **Contabilidad de partida doble como modo opt-in:** Se aprovecha `accountingCompanySettings.mode` (`DISABLED | COMPARISON | ACTIVE`) existente para ocultar la superficie contable pesada cuando el cliente trabaja con despacho externo.

## Dependency Graph

```
RBAC & Subnav (Task 1) ─────────────────────────────────┐
                                                        ▼
P&L Types + Carga Patronal (Task 2) ──► P&L Corporativo (Task 3)
                                                        │
Cash Flow PO Fix (Task 4) ──► Cash Flow Net Inflows (Task 5) ──► Nómina + Día 17 (Task 6)
                                                        │
Hoy + Aprobaciones (Task 7)   Fiscal ← Payroll (Task 8)   Contrapartes UI (Task 9)
                                                        │
Food Cost INVENTORY_DIFF (Task 10)        Contabilidad Opt-in (Task 11)
```

---

## Task List

### Phase 1: Integridad de P&L y Seguridad de Rol (P0)

#### Task 1: Acotar RBAC y navegación de Finanzas para `GERENTE`

**Description:** Restringir las rutas de Finanzas corporativas (Tesorería/Corridas de Pago, Conciliación Bancaria, Contabilidad, Pólizas, Fiscal y Configuración de cuentas bancarias/contabilidad) a `SUPER_ADMIN`, `OWNER` y `ADMIN`, dejando a `GERENTE` únicamente su operación local (`Hoy`, `Gastos`, `Caja Chica`, `P&L Operativo`, `Costo Laboral` y `Comisiones` de su sucursal) y a `SUPERVISOR` en `Caja Chica`.

**Acceptance criteria:**
- [ ] `ROUTE_PERMISSIONS` define reglas específicas (antes del fallback `/dashboard/finance`) para `/dashboard/finance/treasury`, `/dashboard/finance/bank-reconciliation`, `/dashboard/finance/results/accounting`, `/dashboard/finance/control-interno/polizas`, `/dashboard/finance/fiscal`, `/dashboard/finance/settings`, `/dashboard/finance/payee-bank-accounts`, `/dashboard/finance/supplier-bank-accounts` y `/dashboard/finance/payees` restringidas a `['SUPER_ADMIN', 'OWNER', 'ADMIN']`.
- [ ] `FinanceSubnav` oculta automáticamente esas pestañas, subpestañas y opciones del menú Configuración cuando el rol es `GERENTE`.
- [ ] Un usuario `GERENTE` que intenta navegar directo a `/dashboard/finance/treasury` o `/dashboard/finance/fiscal` recibe denegación de acceso consistente con el guard de rutas.

**Verification:**
- [ ] Tests pass: `pnpm test -- rbac` (o prueba unitaria dedicada de `hasAccess` por rol)
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Iniciar sesión como `GERENTE` y verificar que `FinanceSubnav` solo muestra vistas operativas locales; iniciar sesión como `OWNER`/`ADMIN` y verificar acceso completo.

**Dependencies:** None

**Files likely touched:**
- `lib/rbac/permissions.ts`
- `components/finance/finance-subnav.tsx`
- `tests/unit/finance-rbac-permissions.test.ts` (nuevo o existente)

**Estimated scope:** Small (2-3 files)

---

#### Task 2: Incorporar carga patronal (`getLaborBurden`) al P&L Operativo

**Description:** Alinear el cálculo de nómina en `pnl-service.ts` con `labor-cost-service.ts` leyendo `getLaborBurden(companyId, cierreDelPeriodo(endDay))` una sola vez por consulta. Cuando el inquilino tiene factor de carga patronal/ISN configurado, reflejar el costo laboral cargado en la utilidad operativa (declarando `DERIVED` si aplica carga estimada o desglosando `laborGross` + `laborBurden` en la nota/tipo); cuando no está configurado, mostrar advertencia explícita en la fila de que la utilidad es antes de carga social.

**Acceptance criteria:**
- [ ] `pnl-service.ts` lee `getLaborBurden` con la fecha de cierre del período (`cierreDelPeriodo(endDay)`), igual que `labor-cost-service.ts`.
- [ ] `BranchPnL` expone el costo laboral cargado y/o desglose de carga patronal sin romper snapshots previos (`pnl_snapshots`).
- [ ] En `PnlBranchTable`, el porcentaje de nómina de una sucursal coincide con `loadedRatioPercent` de `/dashboard/finance/labor-cost` cuando el factor está configurado, y muestra un aviso claro ("Bruto: sin IMSS/ISN") cuando no lo está.

**Verification:**
- [ ] Tests pass: pruebas unitarias de `pnl-service` cubriendo factor configurado vs. factor `null`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Comparar `/dashboard/finance/results` vs `/dashboard/finance/labor-cost` para el mismo rango de fechas y sucursal.

**Dependencies:** None

**Files likely touched:**
- `lib/services/pnl-types.ts`
- `lib/services/pnl-service.ts`
- `components/finance/pnl-branch-table.tsx`
- `tests/unit/pnl-service.test.ts`

**Estimated scope:** Medium (4 files)

---

#### Task 3: Incluir gastos corporativos (`branchId = null`) en el P&L consolidado

**Description:** Actualmente `pnl-service.ts` agrega `operatingExpenses` por `branchId` e itera solo sobre `branchList`, dejando fuera cualquier gasto corporativo (`branchId IS NULL`) como despacho contable, oficina central o software de grupo. Agregar una fila/bloque explícito de **Corporativo / Gastos de Grupo** cuando el alcance es `ALL` (empresa completa), de modo que el total consolidado refleje la utilidad real del grupo sin distorsionar el margen individual de cada sucursal.

**Acceptance criteria:**
- [ ] `getPnLByBranch` (o `getConsolidatedPnL`) captura gastos operativos con `branchId IS NULL` en el período sin consultas adicionales por sucursal.
- [ ] En alcance `ALL` (`OWNER`/`ADMIN`), la API `/api/finance/pnl` y `PnlBranchTable` muestran una fila diferenciada "Corporativo (sin sucursal)" debajo de las sucursales y la incluyen en la utilidad consolidada del grupo.
- [ ] En alcance de sucursal única (`GERENTE` o filtro de sucursal), la fila corporativa no se suma erróneamente a la sucursal individual.

**Verification:**
- [ ] Tests pass: pruebas unitarias de `pnl-service` con gastos `branchId = null` en vista grupo vs. vista sucursal
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Capturar un gasto operativo corporativo sin sucursal y verificar que aparece en la fila Corporativo y descuenta de la utilidad total en `/dashboard/finance/results`.

**Dependencies:** Task 2

**Files likely touched:**
- `lib/services/pnl-types.ts`
- `lib/services/pnl-service.ts`
- `app/api/finance/pnl/route.ts`
- `components/finance/pnl-branch-table.tsx`

**Estimated scope:** Medium (4 files)

---

### Checkpoint: Phase 1 (After Tasks 1–3)
- [ ] Pruebas unitarias de RBAC y P&L pasan
- [ ] `pnpm run build` pasa sin errores
- [ ] `GERENTE` solo ve sus pantallas operativas; `OWNER`/`ADMIN` ven P&L con carga patronal consistente y gastos corporativos reflejados en el consolidado
- [ ] Revisión con el usuario antes de continuar con Phase 2

---

### Phase 2: Liquidez Real HORECA en Flujo de Efectivo (P0)

#### Task 4: Eliminar doble conteo de OC `PARTIALLY_RECEIVED` con facturas recibidas

**Description:** En `cash-flow-service.ts`, las órdenes de compra en estado `PARTIALLY_RECEIVED` se proyectan por su `totalAmount` completo mientras que las facturas pendientes (`PROCUREMENT_INVOICE`) vinculadas a esa OC también entran como egresos. Restar el monto ya facturado (vinculado a la OC) del compromiso restante de la OC para que nunca se proyecte dos veces el mismo pago.

**Acceptance criteria:**
- [ ] Para OC en `PARTIALLY_RECEIVED`, el monto proyectado en `cash-flow-service.ts` es `max(0, po.totalAmount - sumFacturadoDeEsaOC)`.
- [ ] Si una OC ya está 100% facturada, no genera partida adicional de `PURCHASE_ORDER` (solo cuenta la factura pendiente si aún no se paga).
- [ ] `procurementCommitments.purchaseOrdersTotalCents` coincide exactamente con la suma de partidas `PURCHASE_ORDER` admitidas.

**Verification:**
- [ ] Tests pass: prueba unitaria con OC parcial + factura parcial verificando ausencia de doble conteo
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Verificar en `/dashboard/finance/cash-flow` que una OC parcialmente facturada suma exactamente el total pactado y no el doble.

**Dependencies:** None

**Files likely touched:**
- `lib/services/cash-flow-service.ts`
- `tests/unit/cash-flow-service.test.ts`

**Estimated scope:** Small (2 files)

---

#### Task 5: Proyectar entradas netas de comisiones y desfase de liquidación TPV/Apps

**Description:** Ajustar la proyección de entradas en `cash-flow-service.ts` para dejar de asumir que el 100% de la venta bruta (`totalSales`) entra en efectivo el mismo día. Desagregar el historial de cortes por canal/medio de pago cuando exista (`cashSales`, `cardSales`, ventas de plataformas), aplicar la tasa de comisión configurada del inquilino (`commission_rates`) y desplazar la fecha estimada de cobro según regla por canal (Efectivo T+0, TPV T+1 hábil, Apps de delivery semanal/configurable), declarando explícitamente el supuesto en `inflow`.

**Acceptance criteria:**
- [ ] `cash-flow-service.ts` descuenta comisiones estimadas de tarjeta y plataformas en las entradas proyectadas cuando existan cortes desglosados y tarifas configuradas.
- [ ] Las entradas de TPV y plataformas respetan el desfase de liquidación (T+1 para TPV, ciclo semanal para agregadores) en el timeline diario.
- [ ] Cuando un inquilino solo tiene `totalSales` sin desglose por método de pago, hace fallback limpio a T+0 declarando en `inflow` que la proyección es bruta sin ajuste de liquidación.

**Verification:**
- [ ] Tests pass: pruebas unitarias de `cash-flow-service` con ventas mixtas (efectivo + tarjeta + Rappi) y sin desglose
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Inspeccionar `/dashboard/finance/cash-flow` y confirmar que el tooltip/resumen de entradas declara el ajuste neto por comisiones y desfase.

**Dependencies:** Task 4

**Files likely touched:**
- `lib/services/cash-flow-service.ts`
- `components/finance/cash-flow-hero.tsx`
- `tests/unit/cash-flow-service.test.ts`

**Estimated scope:** Medium (3 files)

---

#### Task 6: Soportar frecuencia de nómina (semanal/quincenal) y obligaciones fiscales (día 17) en Flujo de Efectivo

**Description:** Reemplazar la regla rígida de nómina "siempre días 15 y 30 en bruto" en `cash-flow-service.ts` por una lectura de la frecuencia real configurada en contratos/nómina (semanal viernes/sábado o quincenal 15/30) e incorporar una línea proyectada (marcada como `isEstimated: true` y apague/encienda opcional) para obligaciones fiscales/patronales del **día 17** (cuotas IMSS/ISN derivadas de `getLaborBurden` e IVA neto estimado cuando exista base medida).

**Acceptance criteria:**
- [ ] Los empleados con pago semanal proyectan salidas semanales y los quincenales proyectan los días 15 y 30 (o último día de febrero), sin duplicar contra `payrollTreasuryObligations` ya aprobadas.
- [ ] Cuando el día 17 cae dentro de la ventana de 30 días y existen insumos (carga patronal configurada o IVA trasladado de cortes), se proyecta la salida fiscal/IMSS etiquetada claramente como `ESTIMADO` (separada de compromisos firmes).
- [ ] La UI de flujo de efectivo permite ver la categoría `IMPUESTOS / IMSS` en el desglose y calendario.

**Verification:**
- [ ] Tests pass: pruebas unitarias cubriendo nómina semanal + quincenal y proyección de día 17 dentro/fuera de ventana
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Revisar el calendario en `/dashboard/finance/cash-flow` en una ventana que incluya el día 17 y un viernes de nómina semanal.

**Dependencies:** Task 5

**Files likely touched:**
- `lib/services/cash-flow-service.ts`
- `components/finance/cash-flow-calendar.tsx`
- `components/finance/cash-flow-summary-card.tsx`
- `tests/unit/cash-flow-service.test.ts`

**Estimated scope:** Medium (4 files)

---

### Checkpoint: Phase 2 (After Tasks 4–6)
- [ ] Pruebas unitarias de flujo de efectivo pasan
- [ ] `pnpm run build` pasa sin errores
- [ ] El flujo de 30 días refleja liquidez realista HORECA (sin doble conteo de OC, entradas netas con desfase, nómina semanal/quincenal y día 17)
- [ ] Revisión con el usuario antes de continuar con Phase 3

---

### Phase 3: Reducción de Fricción Operativa Diaria (P1)

#### Task 7: Unificar `Aprobaciones` dentro de `Hoy` con resolución inline

**Description:** Integrar los elementos de `unified-approval-inbox-service.ts` (Órdenes de Compra, Órdenes de Servicio y Corridas de Pago pendientes de firma) dentro de `attention-service.ts` y del panel lateral `HoyCaseDossier` para que el dueño/ADMIN tenga una sola bandeja de acción diaria. Retirar la pestaña redundante `Aprobaciones` de `FinanceSubnav` (manteniendo `/dashboard/finance/approvals` como redirección o vista de respaldo para no romper enlaces existentes).

**Acceptance criteria:**
- [ ] `getAttentionSummary` incluye OC, OS y Corridas de Pago elegibles para el actor actual (respetando segregación de funciones en servidor).
- [ ] `HoyCaseDossier` permite aprobar/rechazar o abrir el expediente completo de OC, OS y Corridas de Pago desde `Hoy`, actualizando la lista al resolver.
- [ ] `FinanceSubnav` elimina la pestaña duplicada `Aprobaciones` y `Hoy` muestra el chip de filtro correspondiente ("Compras y pagos por firmar").

**Verification:**
- [ ] Tests pass: pruebas unitarias de `attention-service` verificando inclusión y segregación de funciones
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Crear una OC, un gasto y una corrida `PENDING_APPROVAL` y confirmar que los tres aparecen y se resuelven desde `/dashboard/finance`.

**Dependencies:** Task 1

**Files likely touched:**
- `lib/services/attention-service.ts`
- `app/dashboard/finance/page.tsx`
- `components/finance/hoy-case-dossier.tsx`
- `components/finance/finance-subnav.tsx`

**Estimated scope:** Medium (4 files)

---

#### Task 8: Conectar timbrado en `/dashboard/finance/fiscal` con corridas de nómina (`payrollRuns`)

**Description:** Sustituir el formulario manual 1×1 como flujo principal de timbrado en `app/dashboard/finance/fiscal/page.tsx` por un selector de corridas de nómina aprobadas (`payrollRuns` / `payrollPayslips`) que muestre los recibos pendientes de timbrar y permita timbrar individualmente o en lote reutilizando la idempotencia real de `cfdi_nomina_timbrados`. Mover la captura manual 1×1 a un acordeón colapsado de "Timbrado manual excepcional".

**Acceptance criteria:**
- [ ] La pestaña de Timbrado de Nómina en `/dashboard/finance/fiscal` lista corridas de nómina aprobadas con su conteo de recibos `PENDIENTE / TIMBRADO / RECHAZADO`.
- [ ] El usuario puede disparar el timbrado desde los datos ya calculados de la corrida sin volver a teclear RFC, CURP ni montos.
- [ ] El formulario manual sigue disponible solo bajo acción explícita ("Captura manual excepcional") y mantiene el guard de idempotencia por `(companyId, empleadoRfc, periodo)`.

**Verification:**
- [ ] Tests pass: prueba de API para consulta/timbrado desde corrida de nómina e idempotencia
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Seleccionar una corrida aprobada en `/dashboard/finance/fiscal` y verificar que precarga empleados y estatus de timbrado sin captura manual.

**Dependencies:** Task 1

**Files likely touched:**
- `app/dashboard/finance/fiscal/page.tsx`
- `app/api/finance/fiscal/timbrar-nomina/route.ts`
- `components/finance/fiscal-payroll-stamping-panel.tsx` (nuevo)

**Estimated scope:** Medium (3 files)

---

#### Task 9: Unificar la navegación de contrapartes ("Proveedores y Beneficiarios") en Finanzas

**Description:** Consolidar las tres entradas fragmentadas del menú de Configuración en `finance-subnav.tsx` (*Beneficiarios de gastos*, *Cuentas de contrapartes*, *Cuentas de proveedores*) en una sola entrada **"Proveedores y Beneficiarios"** que apunte a una vista con pestañas internas claras (*Directorio de beneficiarios*, *Cuentas bancarias de proveedores*, *Cuentas bancarias de beneficiarios*) sin alterar las rutas existentes ni el flujo antifraude de verificación CLABE.

**Acceptance criteria:**
- [ ] El menú de Configuración en `FinanceSubnav` reduce las 3 entradas separadas de contrapartes/cuentas a 1 entrada clara ("Proveedores y beneficiarios").
- [ ] Desde `/dashboard/finance/payees` el usuario navega con tabs internos entre directorio de contrapartes y verificación de cuentas bancarias (proveedores y beneficiarios) con badges de cuentas `PENDING_VERIFICATION`.
- [ ] Las URLs existentes (`/payee-bank-accounts`, `/supplier-bank-accounts`) siguen funcionando sin 404.

**Verification:**
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Navegar desde Configuración → Proveedores y beneficiarios y verificar que los conteos de cuentas pendientes de verificación y los modales CEP siguen operando.

**Dependencies:** Task 1

**Files likely touched:**
- `components/finance/finance-subnav.tsx`
- `app/dashboard/finance/payees/page.tsx`
- `components/finance/counterparties-nav-tabs.tsx` (nuevo)

**Estimated scope:** Small (3 files)

---

### Checkpoint: Phase 3 (After Tasks 7–9)
- [ ] `pnpm run build` y `pnpm run lint` pasan sin errores
- [ ] Bandeja única en `Hoy`, timbrado conectado a nómina y configuración de contrapartes simplificada
- [ ] Revisión con el usuario antes de continuar con Phase 4

---

### Phase 4: Alineación Estratégica HORECA México (P2)

#### Task 10: Habilitar `INVENTORY_DIFF` en `food-cost-service.ts` desde snapshots/conteos físicos

**Description:** Implementar el nivel `INVENTORY_DIFF` ya previsto en el tipo `FoodCostSource` de `food-cost-service.ts`, consumiendo `inventoryPeriodSnapshots` activos (y/o cierres de conteo físico del período) cuando una sucursal no tiene movimientos diarios de `USAGE` suficientes. Así las cadenas restauranteras que controlan inventario por conteo físico semanal/quincenal obtienen un Food Cost `MEASURED`/`DERIVED` real en lugar de caer en `PURCHASES` o `SECTOR_DEFAULT`.

**Acceptance criteria:**
- [ ] Si una sucursal tiene `inventoryPeriodSnapshots` (`status = 'ACTIVE'`) que cubren el período (o conteos inicial y final), `food-cost-service.ts` calcula Food Cost vía `INVENTORY_DIFF` antes de caer a `PURCHASES` o `SECTOR_DEFAULT`.
- [ ] El renglón en `pnl-service.ts` declara explícitamente la fuente (`INVENTORY_DIFF`) y explica el cálculo en `note` ("Inventario inicial + compras − inventario final").
- [ ] La merma sigue reportándose en su renglón separado cuando existe registro de `wasteCostCents`.

**Verification:**
- [ ] Tests pass: pruebas unitarias de `food-cost-service` cubriendo prioridad `CONSUMPTION` → `INVENTORY_DIFF` → `PURCHASES` → `NO_DATA`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Verificar en `/dashboard/finance/results` que una sucursal con snapshot de inventario pero sin `USAGE` diario ya no cae en `SECTOR_DEFAULT` (28.5%).

**Dependencies:** Task 2

**Files likely touched:**
- `lib/services/food-cost-service.ts`
- `lib/services/pnl-service.ts`
- `tests/unit/food-cost-service.test.ts`

**Estimated scope:** Medium (3 files)

---

#### Task 11: Contabilidad de partida doble en modo opt-in + Paquete para Despacho Externo

**Description:** Ocultar por defecto las subpestañas de contabilidad de partida doble (`Contabilidad` en Resultados y `Pólizas Contables` en Cierre y control) cuando `accountingCompanySettings.mode === 'DISABLED'`, dejando visible únicamente el acceso de activación en Configuración y ofreciendo en `Cierre y control` una tarjeta/acción directa de **"Paquete para contador externo"** (exportación mensual de CFDIs, egresos pagados, conciliación TPV/bancos y resumen de nómina sin obligar a configurar catálogo de cuentas).

**Acceptance criteria:**
- [ ] `FinanceSubnav` consulta el estado de activación contable (`accountingCompanySettings.mode`) y solo muestra `Contabilidad` y `Pólizas Contables` cuando `mode !== 'DISABLED'`.
- [ ] En `/dashboard/finance/control-interno` existe un bloque visible para `OWNER`/`ADMIN` orientado a despacho externo (descarga/resumen del paquete mensual del período cerrado o en curso).
- [ ] Las rutas `/dashboard/finance/results/accounting` y `/dashboard/finance/control-interno/polizas` siguen accesibles cuando el tenant activa el modo `COMPARISON` o `ACTIVE` en `/dashboard/finance/settings/accounting`.

**Verification:**
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Con `mode = DISABLED`, confirmar que `FinanceSubnav` no muestra `Contabilidad` ni `Pólizas Contables`; al activar `COMPARISON` o `ACTIVE`, confirmar que reaparecen.

**Dependencies:** Task 1

**Files likely touched:**
- `components/finance/finance-subnav.tsx`
- `app/dashboard/finance/control-interno/page.tsx`
- `app/api/finance/accounting/settings/route.ts` (solo lectura ligera si hace falta)
- `components/finance/external-accountant-pack-card.tsx` (nuevo)

**Estimated scope:** Medium (4 files)

---

### Checkpoint: Complete (After Tasks 10–11)
- [ ] Todas las pruebas unitarias y E2E relevantes pasan (`pnpm run build`, `pnpm run lint`)
- [ ] Todos los hallazgos P0, P1 y P2 de la auditoría están resueltos y verificados
- [ ] Listo para revisión final

---

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Cambios en `BranchPnL` rompen lectura de `pnl_snapshots` históricos congelados | High | Todos los campos nuevos en `pnl-types.ts` serán opcionales; la UI hace fallback seguro cuando no existen en snapshots antiguos. |
| Restringir RBAC de `GERENTE` en Finanzas rompe flujos que algún gerente sí usaba en demos o pruebas E2E | High | Revisar `tests/e2e` y validar que `GERENTE` conserva acceso completo a `Hoy`, `Gastos`, `Caja Chica`, `P&L Operativo`, `Costo Laboral` y `Comisiones` de su sucursal. |
| Proyección de día 17 o desfase TPV/Apps confunde al usuario si cambia repentinamente su saldo proyectado | Medium | Etiquetar explícitamente los renglones como `ESTIMADO` y permitir toggle (igual que `includeRecurringContracts`) para comparar flujo estricto vs. flujo con impuestos/desfase. |
| Unificación de `Hoy` + `Aprobaciones` duplica ítems (ej. gastos `PENDING_APPROVAL` que estaban en ambos servicios) | Medium | Deduplicar por `(sourceType, rawId)` dentro de `attention-service.ts` y cubrir con test unitario. |

## Open Questions

1. **Carga patronal en P&L (Task 2):** ¿Prefieres que cuando `laborBurdenFactorPercent` esté configurado, la utilidad operativa del P&L use directamente el costo laboral **cargado**, o que muestre dos subtotales (*Utilidad Operativa Bruta* y *Utilidad Operativa Neta de Carga Social*)?
2. **Contabilidad en clientes actuales (Task 11):** ¿Hay algún tenant piloto actual que dependa de ver las pestañas de Contabilidad/Pólizas aun con `mode === 'DISABLED'`, o podemos ocultarlo limpiamente cuando esté en `DISABLED`?
3. **Permisos de `GERENTE` en Cuentas por Pagar (Task 1):** ¿El gerente de sucursal debe seguir viendo `/dashboard/finance/payables` (solo lectura de su sucursal para dar seguimiento a proveedores locales) o prefieres restringir CxP también a `OWNER`/`ADMIN`?
