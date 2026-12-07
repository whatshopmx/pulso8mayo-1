# Plan de Implementación: Unificación del Circuito Financiero y Contable

## Resumen

Conectar de extremo a extremo las operaciones de **Órdenes de Compra (OC)**, **Órdenes de Servicio (OS)**, **Gastos Operativos**, **Nómina**, **Caja Chica** y **Ventas/Cobros** con los módulos de **Cuentas por Pagar (CxP)**, **Tesorería (Corridas y Solicitudes de Pago)**, **Conciliación Bancaria**, **Flujo de Efectivo**, **Estado de Resultados (P&L Operativo y Contable)** y **Balance General**, eliminando las brechas actuales entre capas y haciendo transparente cómo se calcula y descuenta cada peso del saldo.

## Decisiones de Arquitectura

1. **Separación de dos capas con puente explícito (sin mezclar devengo con flujo de caja):**
   - **Devengo / Rentabilidad (P&L):** reconoce costos cuando ocurren económicamente (consumo de inventario, asistencia/nómina, gasto operativo imputado, orden de servicio cerrada/facturada, salida de caja chica, comisiones de canal).
   - **Tesorería y Liquidez (CxP → Corridas → Banco → Flujo):** controla cuándo se debe, cuándo se dispersa y cuándo impacta el saldo bancario conciliado (`openingBalanceCents + SUM(bank_transactions MATCHED)`).
2. **Órdenes de Servicio como fuente de primer nivel (sin crear `operating_expenses` duplicados):**
   - Mantener `invoices (destination = 'SERVICE_ORDER')` + `service_orders` como fuente canónica de OS (evita duplicar registros en `/finance/expenses`), e integrarlas explícitamente en Flujo de Efectivo, P&L Operativo, P&L por Centro de Costo y Contabilidad.
3. **Solicitudes de Pago (`SP-*`) subordinadas al ciclo de Tesorería:**
   - Una `payment_request` sigue siendo el registro de solicitud/autorización previa, pero su avance (`paidAmountCents`, `remainingBalanceCents`, `executionStatus`, `paymentRunId`) se sincroniza automáticamente dentro de la transacción de `treasury-service.ts` al agendar y liquidar (`CONFIRMED`) partidas en Corridas de Pago.
4. **Nómina visible sin contaminar el aging de proveedores:**
   - Mantener `payroll_treasury_obligations` fuera del subtotal "por pagar a proveedores" en CxP, pero mostrar un bloque dedicado de nómina pendiente en CxP y usar las obligaciones reales abiertas en Flujo de Efectivo para reemplazar (sin duplicar) la proyección genérica basada en contratos.
5. **Contabilidad integrada activable y coherente en demo:**
   - Corregir los `eventType` desalineados en `scripts/seed-18-finance.ts`, activar `accounting_company_settings` en modo `COMPARISON` (o `ACTIVE`) para el entorno demo y poblar el circuito completo para que Balance General, Estado de Resultados Contable y Puente P&L → Caja cuadren con la operación.

## Grafo de Dependencias

```text
Fase 1: Órdenes de Servicio (OS) en Finanzas
  ├── Task 1: OS en Flujo de Efectivo proyectado
  ├── Task 2: OS en P&L Operativo y Centros de Costo
  └── Task 3: Vencimiento (dueDate) con días de crédito en CFDI de OS
          │
          ▼
Fase 2: Coherencia CxP ↔ Solicitudes ↔ Corridas ↔ Flujo
  ├── Task 4: Vencidos unificados (OpEx + Facturas + OS) en Flujo de Efectivo
  ├── Task 5: Sincronización Solicitudes de Pago (SP) ↔ Corridas (CP)
  └── Task 6: Nómina real pendiente vs proyectada (Flujo + bloque en CxP)
          │
          ▼
Fase 3: Transparencia de Saldo Bancario y Conciliación
  └── Task 7: Desglose de 3 saldos (Conciliado / Sin cruzar / En tránsito) en UI
          │
          ▼
Fase 4: Contabilidad Integrada (Estado de Resultados + Balance General + Seed)
  ├── Task 8: Adaptador contable para Órdenes de Servicio (migración CHECK + adapter)
  ├── Task 9: Reparar y completar seed financiero/contable + activar modo contable demo
  └── Task 10: Suite de verificación integral del circuito financiero end-to-end
```

---

## Detalle de Tareas

### Fase 1: Órdenes de Servicio en Flujo de Efectivo y P&L

#### Task 1: Incluir Órdenes de Servicio en el Flujo de Efectivo Proyectado
**Descripción:** Integrar las Órdenes de Servicio al cálculo de `getCashFlowProjection` tanto en etapa comprometida sin CFDI (`APPROVED`, `SCHEDULED`, `IN_PROGRESS`, `PENDING_CONFORMITY`, descontando montos ya facturados para evitar doble conteo) como en etapa facturada pendiente de pago (`invoices` con `destination = 'SERVICE_ORDER'` y `paymentStatus = 'PENDING'`), y mostrar la fuente `SERVICE_ORDER` en la UI del calendario de flujo.

**Criterios de aceptación:**
- [ ] Una OS con CFDI `SERVICE_ORDER` pendiente de pago aparece en `outflowItems` en su `dueDate` (si cae en la ventana) y en `procurementCommitments` / resumen de egresos.
- [ ] Una OS comprometida sin CFDI aparece con fecha `scheduledDate` (o fallback `+14d`), y si ya tiene CFDI ligado su compromiso remanente es `0` (sin doble conteo).
- [ ] El componente `cash-flow-calendar.tsx` muestra badge y filtro legible para `SERVICE_ORDER`.

**Verificación:**
- [ ] Pruebas unitarias/integración nuevas en `lib/services/__tests__/cash-flow-service-orders.test.ts` pasan con `pnpm test` / `npx vitest run`.
- [ ] `pnpm run build` compila sin errores.

**Dependencias:** Ninguna.

**Archivos probables:**
- `lib/services/cash-flow-service.ts`
- `lib/services/cash-flow-horeca-rules.ts`
- `components/finance/cash-flow-calendar.tsx`
- `lib/services/__tests__/cash-flow-service-orders.test.ts`

**Tamaño estimado:** M (4 archivos).

---

#### Task 2: Incluir Órdenes de Servicio en P&L Operativo y P&L por Centro de Costo
**Descripción:** Incorporar las Órdenes de Servicio cerradas/facturadas (`destination = 'SERVICE_ORDER'`, `satStatus <> 'CANCELADO'`, no respaldadas por un `operating_expense`) al cálculo de `getPnLReport` y `getPnLByCostCenter` (así como el drill-down en `pnl-detail-service.ts`), imputándolas al período por `COALESCE(conformitySignedAt::date, fecha CFDI)` y conservando el cuadre exacto por centro de costo (`reconcilesWithBranch: true`, `discrepancyCents: 0`).

**Criterios de aceptación:**
- [ ] Una OS `CLOSED` con CFDI `SERVICE_ORDER` impacta la utilidad operativa de su sucursal en el período correspondiente (ya sea como renglón propio o desglose auditable dentro de gastos de mantenimiento/servicios, según decisión abierta #1).
- [ ] `getPnLByCostCenter` atribuye el importe al `service_orders.cost_center_id` (o `UNASSIGNED` si es nulo) manteniendo `discrepancyCents === 0`.
- [ ] Si una factura de OS estuviera asociada a un gasto operativo, jamás se suma dos veces.

**Verificación:**
- [ ] Pruebas unitarias en `lib/services/__tests__/pnl-service-orders.test.ts` verifican imputación, no duplicación y cuadre por centro de costo.
- [ ] `pnpm run build` compila limpio.

**Dependencias:** Ninguna (paralelizable con Task 1).

**Archivos probables:**
- `lib/services/pnl-service.ts`
- `lib/services/pnl-cost-center-service.ts`
- `lib/services/pnl-detail-service.ts`
- `lib/services/pnl-types.ts`
- `lib/services/__tests__/pnl-service-orders.test.ts`

**Tamaño estimado:** M (5 archivos).

---

#### Task 3: Calcular `dueDate` de CFDI de Órdenes de Servicio respetando días de crédito
**Descripción:** En `uploadServiceOrderCfdi`, en lugar de fijar siempre `dueDate = document.fecha.slice(0, 10)`, aceptar `dueDate` opcional o derivarlo de `fecha CFDI + paymentTermsDays` cuando el proveedor/contraparte tenga días de crédito configurados, manteniendo `fecha CFDI` como fallback conservador.

**Criterios de aceptación:**
- [ ] Si se envía `dueDate` explícito válido (`>= fecha CFDI`), se persiste en `invoices.dueDate`.
- [ ] Si no se envía y el `supplier` enlazado tiene `paymentTermsDays > 0`, `dueDate` se calcula como `fecha CFDI + paymentTermsDays`.
- [ ] Sin ninguno de los dos, conserva `fecha CFDI`.

**Verificación:**
- [ ] Prueba unitaria en `lib/services/__tests__/service-order-cfdi-due-date.test.ts`.
- [ ] `pnpm run build` compila limpio.

**Dependencias:** Ninguna (paralelizable con Tasks 1-2).

**Archivos probables:**
- `lib/services/service-order-cfdi-service.ts`
- `lib/services/__tests__/service-order-cfdi-due-date.test.ts`

**Tamaño estimado:** S (2 archivos).

---

### Checkpoint 1 (Después de Tasks 1-3)
- [ ] Todas las pruebas nuevas y existentes de Flujo y P&L pasan.
- [ ] `pnpm run build` pasa sin errores.
- [ ] Verificación manual: una OS cerrada con CFDI aparece consistentemente en CxP, Tesorería, Flujo de Efectivo y P&L.

---

### Fase 2: Coherencia de Deuda, Vencidos y Ejecución de Pagos

#### Task 4: Unificar vencidos (`overdueItems`) entre CxP y Flujo de Efectivo
**Descripción:** Corregir la asimetría donde `overdueItems` en `cash-flow-service.ts` solo incluye `operating_expenses` vencidos y deja las facturas de compra (y OS) vencidas en `outsideWindow`. Incluir `PROCUREMENT_INVOICE` y `SERVICE_ORDER` con `dueDate < startDateStr` en `overdueItems`, y dejar en `outsideWindow` estrictamente las obligaciones con `dueDate > endDateStr`.

**Criterios de aceptación:**
- [ ] `overdueItems` en `/api/finance/cash-flow` incluye gastos operativos, facturas de compra y OS vencidas (`dueDate < startDateStr`).
- [ ] El total de `overdueItems` confirmados en Flujo de Efectivo coincide con `confirmedOverdueCents` de `/api/finance/payables` para el mismo alcance (`branchId`), salvo gastos `PENDING_APPROVAL` declarados explícitamente.
- [ ] `cash-flow-calendar.tsx` muestra el origen correcto y acciones válidas según `item.source` (sin ofrecer acciones exclusivas de gasto sobre facturas/OS).

**Verificación:**
- [ ] Pruebas unitarias comparando `getAccountsPayable` vs `getCashFlowProjection` con facturas/OS/gastos vencidos.
- [ ] `pnpm run build` compila limpio.

**Dependencias:** Task 1.

**Archivos probables:**
- `lib/services/cash-flow-service.ts`
- `components/finance/cash-flow-calendar.tsx`
- `app/dashboard/finance/cash-flow/page.tsx`
- `lib/services/__tests__/cash-flow-overdue-parity.test.ts`

**Tamaño estimado:** M (4 archivos).

---

#### Task 5: Sincronizar Solicitudes de Pago (`SP-*`) con Corridas de Pago (`CP-*`)
**Descripción:** Conectar `payment_requests` con `treasury-service.ts` para que ambos mecanismos no operen como dos carriles paralelos:
1. Al crear/agregar partidas a una corrida de pago, vincular `paymentRunId` a cualquier solicitud `APPROVED` que coincida en `(companyId, obligationType, obligationId)`.
2. Al confirmar liquidación (`CONFIRMED`) en `settlePaymentRunItem`, invocar dentro de la misma transacción `recordPaymentRequestExecution` sobre la solicitud vinculada (si existe) para descontar su `remainingBalanceCents` y actualizar `executionStatus` (`PARTIAL` / `PAID`).
3. En `PaymentRequestsPanel`, permitir enviar una solicitud `APPROVED` directamente al modal de creación de corrida de pago en lugar de ejecutar pagos fuera de Tesorería.

**Criterios de aceptación:**
- [ ] Al liquidar (`CONFIRMED`) una partida en `treasury-service.ts`, la solicitud `SP-*` asociada refleja automáticamente el abono y pasa a `PARTIAL` o `PAID` en la misma transacción.
- [ ] Si la liquidación falla (`FAILED`), la solicitud conserva intacto su `remainingBalanceCents`.
- [ ] Desde `PaymentRequestsPanel`, una solicitud `APPROVED` puede enviarse a una Corrida de Pago en un clic.

**Verificación:**
- [ ] Prueba de integración en `lib/services/__tests__/payment-request-treasury-sync.test.ts`.
- [ ] `pnpm run build` compila limpio.

**Dependencias:** Ninguna.

**Archivos probables:**
- `lib/services/payment-request-service.ts`
- `lib/services/treasury-service.ts`
- `components/finance/payment-requests-panel.tsx`
- `lib/services/__tests__/payment-request-treasury-sync.test.ts`

**Tamaño estimado:** M (4 archivos).

---

#### Task 6: Conciliar Nómina real pendiente vs proyectada en Flujo de Efectivo y CxP
**Descripción:** Resolver la desconexión entre `payroll_treasury_obligations` (nómina real aprobada pendiente de pago) y la proyección teórica de `employee_contracts` en Flujo de Efectivo, además de dar visibilidad a la nómina por dispersar desde CxP sin mezclarla con proveedores:
1. En `cash-flow-service.ts`, consultar obligaciones abiertas (`OPEN` / `PARTIALLY_PAID`) en `payroll_treasury_obligations` dentro de la ventana y usar su `remainingAmountCents` real (suprimiendo la proyección genérica de contratos de esa misma quincena/semana para no duplicar).
2. En `/dashboard/finance/payables`, añadir una tarjeta secundaria informativa ("Nómina aprobada pendiente de dispersión") que lea `/api/finance/treasury/payroll/obligations` y enlace directo a Tesorería, manteniendo intacto el total de deuda comercial.

**Criterios de aceptación:**
- [ ] Si existe nómina aprobada abierta para el período actual, el Flujo de Efectivo usa el neto pendiente real en vez de estimarlo dos veces con contratos.
- [ ] Si no hay corrida aprobada aún para una quincena futura dentro de la ventana, conserva la proyección desde `employee_contracts`.
- [ ] CxP muestra claramente el total de nómina pendiente de dispersar aparte de proveedores/gastos.

**Verificación:**
- [ ] Prueba unitaria en `lib/services/__tests__/cash-flow-payroll-dedupe.test.ts`.
- [ ] `pnpm run build` compila limpio.

**Dependencias:** Ninguna (paralelizable con Tasks 4-5).

**Archivos probables:**
- `lib/services/cash-flow-service.ts`
- `lib/services/payroll-treasury-service.ts`
- `app/dashboard/finance/payables/page.tsx`
- `lib/services/__tests__/cash-flow-payroll-dedupe.test.ts`

**Tamaño estimado:** M (4 archivos).

---

### Checkpoint 2 (Después de Tasks 4-6)
- [ ] Pruebas unitarias y de integración en verde.
- [ ] `pnpm run build` sin errores.
- [ ] Paridad verificada entre CxP, Solicitudes de Pago, Corridas de Pago y Flujo de Efectivo.

---

### Fase 3: Transparencia de Saldos Bancarios (Ingresos y Egresos)

#### Task 7: Mostrar ecuación completa de saldo (Conciliado / Sin cruzar / En tránsito)
**Descripción:** Hacer explícito en la UI por qué un pago liquidado en Tesorería aún no resta del saldo bancario hasta conciliar el estado de cuenta:
1. Extender `getReconciledAccountBalances` en `company-bank-account-service.ts` para devolver también `inTransitOutflowsCents` y `inTransitCount` (partidas `payment_run_items` con `settlementStatus = 'CONFIRMED'` ligadas a esa cuenta propia que todavía no tienen `bank_transactions` `MATCHED`).
2. Mostrar el desglose claro en `OpeningBalanceCard` (Flujo de Efectivo) y en el encabezado de `/dashboard/finance/bank-reconciliation`:
   - **Saldo base (ancla)** + **Movimientos conciliados (`MATCHED`)** = **Saldo bancario conciliado**
   - **Movimientos importados sin cruzar (`UNMATCHED`)** → **Saldo según estado de cuenta**
   - **Pagos liquidados en tránsito** (confirmados en Tesorería pendientes de aparecer/cruzar en banco) → **Liquidez disponible estimada**

**Criterios de aceptación:**
- [ ] La API devuelve `inTransitOutflowsCents` e `inTransitCount` por cuenta propia anclada sin exponer nunca números de cuenta completos.
- [ ] `OpeningBalanceCard` y `bank-reconciliation/page.tsx` muestran la ecuación auditable con enlace directo a conciliar los movimientos `UNMATCHED`.
- [ ] Los números cuadran exactos: `reconciledBalanceCents + unmatchedDeltaCents === statementBalanceCents`.

**Verificación:**
- [ ] Actualizar/añadir prueba en `lib/services/__tests__/account-balance-service.test.ts`.
- [ ] `pnpm run build` compila limpio.

**Dependencias:** Ninguna.

**Archivos probables:**
- `lib/services/company-bank-account-service.ts`
- `lib/services/cash-flow-balance-rules.ts`
- `components/finance/opening-balance-card.tsx`
- `app/dashboard/finance/bank-reconciliation/page.tsx`
- `lib/services/__tests__/account-balance-service.test.ts`

**Tamaño estimado:** M (5 archivos).

---

### Checkpoint 3 (Después de Task 7)
- [ ] Pruebas de saldos bancarios y reglas FIN-01 en verde.
- [ ] `pnpm run build` compila limpio.

---

### Fase 4: Contabilidad Integrada Completa y Seed Demo Reconciliado

#### Task 8: Adaptador contable para Órdenes de Servicio (`SERVICE_ORDER`)
**Descripción:** Incorporar las Órdenes de Servicio a la contabilidad de partida doble con el mismo estándar inmutable de `expense-adapter.ts` y `purchase-adapter.ts`:
1. Migración SQL aditiva para ampliar el `CHECK` de `accounting_events` con `('SERVICE_ORDER', 'SERVICE_ORDER_RECOGNIZED')` y `('SERVICE_ORDER_PAYMENT', 'SERVICE_ORDER_PAID')`.
2. Crear `lib/services/accounting/service-order-adapter.ts`:
   - Reconocimiento al cerrar/facturar la OS: Cargo Gasto (por centro de costo) + Cargo IVA acreditable / Abono Proveedores por pagar.
   - Pago al confirmar liquidación en `treasury-service.ts`: Cargo Proveedores por pagar / Abono Cuenta Bancaria propia (`sourceBankAccountId`).
3. Registrar ambos eventos en `lib/services/accounting/event-service.ts`.

**Criterios de aceptación:**
- [ ] Migración SQL generada y revisada (aditiva, sin cambios destructivos).
- [ ] Al reconocer y pagar una OS con contabilidad activa, se generan dos pólizas balanceadas (`DRAFT` → `POSTED`) idempotentes que impactan Estado de Resultados y Balance General.
- [ ] Sin la bandera de contabilidad activa, el flujo operativo de OS sigue funcionando intacto.

**Verificación:**
- [ ] Prueba de integración en `tests/integration/accounting/service-order-accounting.test.ts` (o unitaria del contrato).
- [ ] `pnpm run build` compila limpio.

**Dependencias:** Tasks 2, 3.

**Archivos probables:**
- `lib/db/schema/accounting.ts`
- `drizzle/` (nueva migración aditiva del CHECK)
- `lib/services/accounting/service-order-adapter.ts`
- `lib/services/accounting/event-service.ts`
- `lib/services/treasury-service.ts`

**Tamaño estimado:** M (5 archivos).

---

#### Task 9: Corregir y completar el Seed Financiero y Contable Demo
**Descripción:** Arreglar los defectos detectados en `scripts/seed-18-finance.ts` que hoy dejan la contabilidad oculta e incompleta en `https://pulso-horeca.netlify.app/`:
1. Corregir los `eventType` de `DEMO_RULES` para que coincidan con el esquema y los adaptadores reales:
   - `GATEWAY_SETTLED` → `SETTLEMENT_RECOGNIZED`
   - `RECEIVING_ACCRUED` → `PURCHASE_RECEIVED`
   - `SUPPLIER_INVOICE_MATCHED` → `PURCHASE_INVOICED`
   - `PAYROLL_APPROVED` → `PAYROLL_RECOGNIZED`
   - Agregar reglas para `INVOICE_PAID`, `PAYROLL_PAID`, `PETTY_CASH_REPLENISHED`, `INVENTORY_USED`, `INVENTORY_WASTED` y (tras Task 8) `SERVICE_ORDER_RECOGNIZED` / `SERVICE_ORDER_PAID`.
2. Insertar/actualizar `accounting_company_settings` para `COMPANY_ID` en modo `COMPARISON` (o `ACTIVE`, según decisión abierta #2) para que las pestañas **Contabilidad (Balance General)** y **Pólizas Contables** aparezcan en el menú de Finanzas.
3. Sembrar declaraciones/pólizas contables demo de ventas, compras, pagos y nómina, y conciliar una muestra realista de depósitos bancarios (dejando algunos `UNMATCHED` a propósito para demostrar el flujo de conciliación).

**Criterios de aceptación:**
- [ ] Al correr `seed-18-finance.ts` (idempotente), `/api/finance/accounting/mode` responde el modo configurado (`COMPARISON` o `ACTIVE`) y el submenú muestra **Resultados → Contabilidad** y **Cierre y control → Pólizas Contables**.
- [ ] `/api/finance/accounting/reports` muestra ingresos contables > 0, gastos > 0 y Balance General cuadrado (`isBalanced: true`).
- [ ] `/api/finance/accounting/cash-flow` muestra flujo realizado con entradas y salidas operativas y el puente P&L → Caja con diferencias explicadas.

**Verificación:**
- [ ] Ejecución idempotente (dos pasadas seguidas sin duplicar registros) contra entorno de pruebas.
- [ ] `pnpm run build` compila limpio.

**Dependencias:** Task 8 (si incluye OS en contabilidad; las correcciones de `eventType` existentes pueden hacerse antes si se prefiere).

**Archivos probables:**
- `scripts/seed-18-finance.ts`

**Tamaño estimado:** M (1 archivo, pero de impacto transversal).

---

#### Task 10: Verificación integral E2E del circuito financiero
**Descripción:** Crear una prueba de verificación integral que valide la coherencia entre todos los módulos financieros sobre un conjunto de operaciones completo (OC → Recepción → Factura → Corrida → Banco; OS → Conformidad → CFDI → Corrida → P&L/Flujo; Gasto → SP → Corrida → Banco; Venta POS → Pasarela → Depósito Bancario → Contabilidad).

**Criterios de aceptación:**
- [ ] Verifica paridad de vencidos entre CxP y Flujo de Efectivo.
- [ ] Verifica que las OS aparezcan en CxP, Flujo de Efectivo y P&L sin duplicación.
- [ ] Verifica ecuación bancaria (`opening + matched === reconciled` y `reconciled + unmatched === statement`).
- [ ] Verifica Balance General cuadrado (`Activos === Pasivos + Capital`) y reconciliación de efectivo en Flujo Realizado Contable.

**Verificación:**
- [ ] `pnpm run build` y ejecución de toda la suite de tests financieros en verde.

**Dependencias:** Tasks 1-9.

**Archivos probables:**
- `scripts/verify-finance-end-to-end.ts` (o test bajo `lib/services/__tests__/`)

**Tamaño estimado:** S (1-2 archivos).

---

### Checkpoint 4 (Cierre Completo)
- [ ] Todas las tareas 1-10 completadas y probadas.
- [ ] `pnpm run build` y `pnpm run lint` en verde.
- [ ] Revisión final en despliegue/local de las pantallas: CxP, Tesorería, Conciliación Bancaria, Flujo de Efectivo, P&L Operativo y Contabilidad (Balance General).

---

## Riesgos y Mitigaciones

| Riesgo | Impacto | Mitigación |
|---|---|---|
| **Doble conteo en P&L o Flujo** (OS con CFDI + gasto operativo, o nómina aprobada + proyección de contratos, o OC + factura) | Alto | Deduplicación explícita por llaves (`serviceOrderId`, `purchaseOrderId`, `(companyId, periodStart, periodEnd)`) cubierta por tests dedicados en Tasks 1, 2 y 6. |
| **Migración destructiva accidental en Neon** | Alto | Usar solo migración SQL aditiva vía `pnpm db:generate` + `pnpm db:migrate` (nunca `db:push` sin validar). |
| **Romper pruebas existentes de FIN-01 / P&L / CxP** | Medio | Ejecutar la suite existente de `lib/services/__tests__/` en cada checkpoint; preservar compatibilidad de contratos JSON. |
| **Activar contabilidad sin env `ACCOUNTING_POSTING_ENABLED=1` en Netlify** | Medio | Revisar variable de entorno en Netlify y distinguir lectura de reportes contables (`mode: COMPARISON/ACTIVE`) de posting automático. |

## Preguntas Abiertas (Decisiones antes de implementar)

1. **Presentación de Órdenes de Servicio en el P&L Operativo (Task 2):** ¿Prefieres que las OS cerradas/facturadas se muestren como un **renglón propio ("Servicios y Mantenimiento / OS")** en la tabla del P&L, o **sumadas dentro de "Gastos Operativos"** (con desglose en el detalle/centros de costo)?
2. **Modo contable por defecto en el demo (Task 9):** ¿Activamos `accounting_company_settings.mode` en **`COMPARISON`** (recomendado: muestra Balance General, P&L Contable, Pólizas y Puente P&L→Caja sin bloquear flujos operativos) o **`ACTIVE`** (contabilidad estricta completa)?
3. **Alcance de ejecución inicial:** ¿Ejecutamos las **4 fases completas** en orden, o quieres priorizar primero **Fases 1-3 (Operación + Tesorería + Saldos)** y dejar **Fase 4 (Contabilidad y Seed)** para una segunda vuelta?
