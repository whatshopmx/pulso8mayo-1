# Implementation Plan: Contabilidad Mexicana (SAT / NIF / HORECA)

> **Nota de preservación:** El plan anterior de reconciliación del consolidado (2026-12-09) y su checklist se conservan íntegros en [plan-reconciliacion-consolidado-2026-12-09.md](plan-reconciliacion-consolidado-2026-12-09.md) y [todo-reconciliacion-consolidado-2026-12-09.md](todo-reconciliacion-consolidado-2026-12-09.md).

## Overview

Evolucionar el motor contable de Pulso (`/dashboard/finance/results/accounting`, `lib/services/accounting/*` y `lib/db/schema/accounting.ts`) de un libro mayor gerencial a una **contabilidad mexicana lista para operar y entregar al SAT y a despachos externos**, diseñada para grupos restauranteros HORECA de 1 marca con 3 a 15 sucursales. El plan se divide en 4 fases priorizadas por ROI y 35 tareas verticales pequeñas/medianas (`S`/`M`, ≤5 archivos por tarea) con migraciones 100% aditivas y reversibles (a partir de `0203`), preservando compatibilidad hacia atrás con pólizas `POSTED` y reglas `accounting_rules` existentes.

## Architecture Decisions

1. **Migraciones aditivas desde `0203` (cero `db:push` destructivo):** Toda columna nueva es nullable o tiene `DEFAULT 0`/`DEFAULT false` no destructivo. Las tablas nuevas (`accounting_journal_cfdis`, `accounting_employer_tax_facts`, `accounting_fixed_assets`, `accounting_depreciation_runs`, `legal_entities`) heredan RLS estricto por `company_id = nullif(current_setting('app.current_company_id', true), '')::uuid` siguiendo `lib/db/schema/accounting.ts`.
2. **Versionado inmutable y fallback de roles legados:** Las pólizas `POSTED` nunca se mutan. Los nuevos roles fiscales granulares (`SALES_TAX_COLLECTED`, `SALES_TAX_PENDING`, `RECOVERABLE_TAX_PENDING`, `RECOVERABLE_TAX_PAID`, `PAYROLL_ISR_WITHHELD`, etc.) se activan mediante nuevas versiones de `accounting_rules` con `effectiveFrom`; si la regla vigente de una empresa legada solo define el rol anterior (`SALES_TAX`, `RECOVERABLE_TAX`, `PAYROLL_DEDUCTIONS`), los adaptadores mantienen fallback explícito sin romper su operación.
3. **Prorrateo acumulado exacto al centavo en pagos parciales:** La reclasificación de IVA por acreditar → IVA acreditable en pagos parciales (`INVOICE_PAID`, `EXPENSE_PAYMENT`, `SERVICE_ORDER_PAID`) reutiliza el patrón de redondeo acumulado de `proratedMovementValue` (`lib/services/accounting/inventory-contract.ts`) en centavos enteros (`BigInt`), garantizando conservación exacta hasta el último centavo.
4. **Extracción fiscal CFDI sin romper contrato legado:** `CFDIParserService.parse` tiene tests de caracterización existentes (`lib/services/__tests__/cfdi-parser-characterization.test.ts`) que verifican que no agrega `impuestos`/`retenciones`. Por ello, la lectura de traslados (IVA/IEPS) y retenciones (ISR/IVA) del XML 4.0 vive en un módulo dedicado (`lib/services/cfdi-tax-extractor.ts`).
5. **Restricciones CHECK y locks existentes respetados:** Cada nueva pareja `(source_type, event_type)` actualiza explícitamente `accounting_events_source_check` (migraciones `0207`+) y mantiene el orden de advisory locks existente (`505` configuración, `601` ventas/liquidaciones, `614` compras, `616` nómina, `617` caja chica, `618` OS) para evitar deadlocks.
6. **Sin magia silenciosa:** La plantilla HORECA México requiere previsualización editable (`dryRun: true`) y confirmación explícita del responsable contable; las depreciaciones generadas por cron nacen como `DRAFT` (nunca auto-publican); la carga patronal solo acepta importes documentados (SUA/IDSE/ISN), jamás estimaciones.
7. **Verificación estándar con `pnpm`:** Todo código se verifica con `pnpm run test:unit <archivo>`, `pnpm run test:integration <archivo>` (cuando hay SQL/RLS/migración), `pnpm run lint` y `pnpm run build` en cada checkpoint de fase.
8. **Decisiones de diseño confirmadas (2026-12-14, sin clientes en producción):**
   - **IVA en liquidaciones TPV/Delivery (Task 13):** Ratio efectivo acumulado por saldo puente (`SALES_TAX_PENDING / cuentas por liquidar`) en `BigInt`, acotado al saldo disponible de `SALES_TAX_PENDING` (nunca aplica tasa fija `16/116` sobre propinas ni genera saldos negativos).
   - **INFONAVIT obrero en nómina (Task 21):** Columna tipada `infonavit_obrero_cents integer NOT NULL DEFAULT 0` en `payroll_payslips` propagada al `PayrollSnapshotReceipt` (sin parsear JSONB `ordinarySnapshot`).
   - **RFC en Multi-RFC (Task 28):** `legal_entities.rfc` nullable en DB con índice único parcial `WHERE rfc IS NOT NULL`; obligatorio al dar de alta una 2.ª razón social y bloqueante al emitir XML SAT Anexo 24 / CONTPAQi / COI.
   - **Cierre mensual Multi-RFC (Tasks 28/30):** Tanto `accounting_period_closes` como `financial_periods` se segmentan por `legal_entity_id` (`(company_id, legal_entity_id, year, month)`) para aislar completamente cierres y bloqueos por RFC.
   - **Plantilla HORECA MX desde el día 1:** Las reglas generadas por la plantilla utilizan los roles fiscales mexicanos completos (`SALES_TAX_COLLECTED`, `SALES_TAX_PENDING`, `RECOVERABLE_TAX_PENDING`, `RECOVERABLE_TAX_PAID`, retenciones, nómina desglosada), manteniendo fallbacks legados solo para compatibilidad de pruebas existentes.

## Dependency Graph

```text
FASE 1 — Adopción, SAT Anexo 24 y Despacho MX
  [T1: Schema SAT/cashFlowRole + account-service]
     ├──► [T2: cash-flow-service explícito + warnings UI]
     ├──► [T3: UI catálogo SAT/cashFlowRole]
     └──► [T4: Plantilla pura HORECA MX (65–80 cuentas + 17 reglas)]
             └──► [T5: template-service + POST /templates/apply]
                     └──► [T6: UI preview editable en accounting-preparation]
  [T7: Tabla accounting_journal_cfdis + helper]
     └──► [T8: Autovínculo CFDI en compras/gastos/OS/nómina]
             └──► [T9: Formatters CONTPAQi / COI / SAT XML Anexo 24]  ◄── (depende también de T1)
                     └──► [T10: Integración export-service + API + UI]

FASE 2 — Motor Fiscal IVA / IEPS / Retenciones
  [T11: Schema + sales-contract (16%/0%/Exento/IEPS + IVA cobrado/pendiente)]
     └──► [T12: sales-adapter + devoluciones]
             └──► [T13: settlement-adapter reclasificación IVA + comisión]
  [T14: Utilidad pura tax-reclassification (prorrateo acumulado)]
     ├──► [T15: Compras (INVOICE/CREDIT/PAID) + Caja Chica IVA flujo]
     └──► [T16: Gastos + OS IVA flujo en pagos parciales]
  [T17: Columnas retenciones/IEPS en gastos/OS/invoices + cfdi-tax-extractor]
     └──► [T18: Retenciones ISR/IVA + IEPS en expense/OS adapters + guided-rules + plantilla] ◄── (T4, T16)
  [T13, T15, T16, T18] ──► [T19: tax-determination-service + API] ──► [T20: Pestaña "IVA y Retenciones" UI]

FASE 3 — Nómina Completa, Depreciaciones y Cierre Anual
  [T21: Desglose deducciones nómina (contract + snapshot + adapter)]
  [T22: Tabla accounting_employer_tax_facts + employer-tax-adapter + event-service]
     └──► [T23: API + guided-rules + UI carga patronal]  ◄── (depende también de T21)
  [T24: Tablas fixed_assets + depreciation_runs + depreciation-service]
     └──► [T25: API + cron Inngest DRAFT + UI activos y acción en cierre]
  [T26: generateAnnualClosingJournal + constraint ANNUAL_CLOSE]
     └──► [T27: Ajuste Balance General post-cierre + API + wizard UI]

FASE 4 — Multi-RFC y Consolidación
  [T28: Migración legal_entities + backfill legal_entity_id + is_intercompany_elimination]
     └──► [T29: legal-entity-service + API CRUD RFCs]
             └──► [T30: legalEntityId en journal-service, opening-service, close-service]
                     ├──► [T31: Propagación legalEntityId en adaptadores (ventas/liq/gastos/caja chica)]
                     ├──► [T32: Propagación legalEntityId en adaptadores (compras/OS/nómina/inv/patronal)]
                     ├──► [T33: Reportes, flujo y determinación fiscal (FISCAL vs CONSOLIDATED)]
                     └──► [T34: Aislamiento estricto por RFC en export-service SAT/CONTPAQi]  ◄── (T10)
  [T29, T33, T34] ──► [T35: UI Razones Sociales + selector Fiscal/Consolidado + flag intercompañía]
```

---

## Fase 1 — Adopción Rápida, Código Agrupador SAT y Entregables para Despacho

### Task 1: Esquema aditivo `satGroupCode` / `cashFlowRole` y CRUD en `account-service`

**Description:** Agrega las columnas opcionales `sat_group_code` (formato Anexo 24 `^\d{3}(\.\d{2})?$`) y `cash_flow_role` (`CASH | OPERATING | INVESTING | FINANCING | NONE`) a `accounting_accounts` mediante la migración aditiva `0203`, actualiza el esquema Drizzle y extiende `createAccount`, `updateAccount` y `readAccountingPreparation` en `account-service.ts`.

**Acceptance criteria:**
- [ ] La migración `0203_accounting_sat_cashflow_metadata.sql` agrega `sat_group_code` y `cash_flow_role` como columnas nullable con restricciones `CHECK` válidas sin afectar filas existentes.
- [ ] `createAccount` y `updateAccount` validan `satGroupCode` con `/^\d{3}(\.\d{2})?$/` y `cashFlowRole` contra el enum permitido, rechazando formatos inválidos con HTTP 400.
- [ ] `readAccountingPreparation` y `listAccounts` devuelven ambos campos para consumo de UI y exportadores.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/accounting-account-metadata.test.ts`
- [ ] Build/lint check: `pnpm exec eslint lib/db/schema/accounting.ts lib/services/accounting/account-service.ts`
- [ ] Manual check: verificar que una cuenta legada con ambos campos en `null` sigue listándose y editándose sin errores.

**Dependencies:** Ninguna

**Files likely touched:**
- `drizzle/0203_accounting_sat_cashflow_metadata.sql`
- `lib/db/schema/accounting.ts`
- `lib/services/accounting/account-service.ts`
- `components/finance/accounting-types.ts`
- `lib/services/__tests__/accounting-account-metadata.test.ts`

**Estimated scope:** Medium (5 files)

---

### Task 2: Clasificación explícita por `cashFlowRole` en `cash-flow-service` y alertas en UI

**Description:** Actualiza `isCashAccountCandidate()` y `classifyJournalActivity()` en `cash-flow-service.ts` para priorizar `account.cashFlowRole` sobre cualquier heurística de prefijo/nombre, manteniendo la heurística solo como fallback legado y emitiendo `warnings` explícitos en el reporte (y en `pnl-bridge-service.ts` / `accounting-cash-flow.tsx`) cuando existan cuentas usadas sin `cashFlowRole`.

**Acceptance criteria:**
- [ ] Si `account.cashFlowRole === "CASH"`, la cuenta se trata como efectivo aunque su código/nombre no coincida con heurísticas; si es `"OPERATING" | "INVESTING" | "FINANCING" | "NONE"`, nunca se clasifica como efectivo por prefijo/nombre.
- [ ] `classifyJournalActivity()` pondera líneas de contrapartida usando `cashFlowRole` explícito antes de recurrir a la heurística legada.
- [ ] El reporte incluye `warnings` con las cuentas usadas sin `cashFlowRole` y `accounting-cash-flow.tsx` muestra un aviso no bloqueante con enlace a Preparar contabilidad.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/accounting-cash-flow-role.test.ts`
- [ ] Lint check: `pnpm exec eslint lib/services/accounting/cash-flow-service.ts lib/services/accounting/pnl-bridge-service.ts components/finance/accounting-cash-flow.tsx`
- [ ] Manual check: abrir pestaña de Flujo de Efectivo con una cuenta sin `cashFlowRole` y comprobar la alerta y la conciliación exacta.

**Dependencies:** Task 1

**Files likely touched:**
- `lib/services/accounting/cash-flow-service.ts`
- `lib/services/accounting/pnl-bridge-service.ts`
- `components/finance/accounting-cash-flow.tsx`
- `lib/services/__tests__/accounting-cash-flow-role.test.ts`

**Estimated scope:** Medium (4 files)

---

### Task 3: Captura y edición de `satGroupCode` y `cashFlowRole` en UI de catálogo

**Description:** Expone los campos opcionales de Código Agrupador SAT (Anexo 24) y Rol de Flujo de Efectivo en el alta/edición y tabla del catálogo de cuentas dentro de `accounting-preparation.tsx`, conectándolos al flujo existente de `/api/finance/accounting/preparation`.

**Acceptance criteria:**
- [ ] El formulario de alta y edición de cuenta permite capturar `satGroupCode` (con validación inline de formato `XXX` o `XXX.XX`) y seleccionar `cashFlowRole`.
- [ ] La tabla del catálogo muestra visualmente el código SAT asignado y el rol de flujo (o indicador discreto "Sin clasificar" cuando está vacío).
- [ ] Las peticiones `POST /api/finance/accounting/preparation` (`action: "account"` y `"updateAccount"`) persisten correctamente ambos campos.

**Verification:**
- [ ] Lint check: `pnpm exec eslint components/finance/accounting-preparation.tsx app/api/finance/accounting/preparation/route.ts`
- [ ] Type check: `pnpm exec tsc --noEmit`
- [ ] Manual check: crear y editar una cuenta en `/dashboard/finance/results/accounting` (preparación) verificando persistencia tras recargar.

**Dependencies:** Task 1

**Files likely touched:**
- `components/finance/accounting-preparation.tsx`
- `app/api/finance/accounting/preparation/route.ts`

**Estimated scope:** Small (2 files)

---

### Checkpoint 1A: After Tasks 1–3
- [ ] Unit tests de Tasks 1–2 pasan en verde (`pnpm run test:unit`)
- [ ] `pnpm exec tsc --noEmit` y `pnpm run lint` limpios en archivos tocados
- [ ] Catálogo admite `satGroupCode` y `cashFlowRole` y el reporte de Flujo de Efectivo los respeta sin depender de prefijos
- [ ] Revisión breve con el responsable antes de avanzar a plantillas

---

### Task 4: Módulo puro de plantilla HORECA México (NIF + Anexo 24 + 17 reglas)

**Description:** Crea `lib/services/accounting/templates/horeca-mx-nif.ts` con la definición estructurada y versionada del catálogo base para restaurantes mexicanos (~65–80 cuentas afectables más cuentas acumulativas padre) con `code`, `name`, `kind`, `normalBalance`, `satGroupCode` y `cashFlowRole`, junto con el mapa sugerido para las 17 reglas de reconocimiento (`accounting_rules`).

**Acceptance criteria:**
- [ ] El catálogo cubre Activo (caja sucursales, caja chica, bancos, TPV/delivery por liquidar, inventario A&B y en tránsito CEDIS, IVA por acreditar/acreditable, equipo y depreciación acumulada), Pasivo (proveedores, facturas por recibir, propinas, nómina, retenciones ISR/IVA, IMSS/INFONAVIT/ISN, IVA trasladado no cobrado/cobrado, IEPS), Capital y Resultados (ventas 16%/bebidas/delivery, COGS, mermas, nómina, cargas sociales, comisiones, renta, energía/gas, mantenimiento OS, depreciaciones).
- [ ] Todas las cuentas tienen `code` único compatible con `accounting_accounts_code_check`, `satGroupCode` válido contra `^\d{3}(\.\d{2})?$`, `cashFlowRole` explícito y jerarquía `parentCode` acíclica.
- [ ] El mapa de reglas cubre los 17 `eventType` de `accountingOperations` apuntando exclusivamente a cuentas afectables (`postable: true`) definidas en la plantilla.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/horeca-mx-template.test.ts`
- [ ] Lint check: `pnpm exec eslint lib/services/accounting/templates/horeca-mx-nif.ts`
- [ ] Manual check: revisar cobertura de cuentas y códigos agrupadores SAT Anexo 24 contra la lista del spec.

**Dependencies:** Task 1

**Files likely touched:**
- `lib/services/accounting/templates/horeca-mx-nif.ts`
- `lib/services/__tests__/horeca-mx-template.test.ts`

**Estimated scope:** Small (2 files)

---

### Task 5: Servicio idempotente y endpoint `POST /api/finance/accounting/templates/apply`

**Description:** Implementa `template-service.ts` y el endpoint `POST /api/finance/accounting/templates/apply` con soporte para `dryRun: true` (devuelve vista previa de cuentas/reglas a crear vs existentes omitidas) y `dryRun: false` (creación transaccional idempotente en modo catálogo vacío o `merge` sin sobrescribir códigos ni reglas vigentes, aceptando personalizaciones editadas por el usuario).

**Acceptance criteria:**
- [ ] Requiere alcance `COMPANY` y permiso `settings:update`; opera dentro de `withCompanyContext` bajo el lock de catálogo (`505`).
- [ ] En `dryRun: true` no inserta filas y retorna conteo exacto de `accountsToCreate`, `accountsSkipped`, `rulesToCreate` y `rulesSkipped`.
- [ ] En `dryRun: false` crea padres antes que hijos, nunca sobrescribe cuentas por `code` ni reglas ya activas por `eventType`, y re-ejecutarlo produce 0 duplicados y 0 errores.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/accounting-template-apply.test.ts`
- [ ] Lint check: `pnpm exec eslint lib/services/accounting/template-service.ts app/api/finance/accounting/templates/apply/route.ts`
- [ ] Manual check: invocar `dryRun: true` y luego `dryRun: false` dos veces seguidas verificando idempotencia.

**Dependencies:** Task 4

**Files likely touched:**
- `lib/services/accounting/template-service.ts`
- `app/api/finance/accounting/templates/apply/route.ts`
- `lib/services/__tests__/accounting-template-apply.test.ts`

**Estimated scope:** Medium (3 files)

---

### Task 6: Vista previa editable y confirmación de plantilla en `accounting-preparation.tsx`

**Description:** Agrega el botón *"Cargar plantilla HORECA México (NIF + SAT)"* en `accounting-preparation.tsx` y un diálogo dedicado (`accounting-template-dialog.tsx`) que solicita el `dryRun`, permite al responsable contable revisar/editar nombres, códigos o desmarcar cuentas/reglas antes de confirmar, y recarga la preparación al finalizar.

**Acceptance criteria:**
- [ ] Ninguna cuenta ni regla se crea al abrir el diálogo; solo tras clic explícito en "Confirmar e importar".
- [ ] El usuario puede editar nombre/código SAT de cuentas propuestas, elegir modo `merge` si ya existen cuentas y elegir si aplicar también las 17 reglas sugeridas (con fecha `effectiveFrom` editable).
- [ ] Muestra resumen claro de cuentas/reglas creadas y omitidas sin recargar toda la página manualmente.

**Verification:**
- [ ] Lint check: `pnpm exec eslint components/finance/accounting-template-dialog.tsx components/finance/accounting-preparation.tsx`
- [ ] Type check: `pnpm exec tsc --noEmit`
- [ ] Manual check: flujo completo en navegador en empresa vacía y en empresa con cuentas previas (modo merge).

**Dependencies:** Task 5

**Files likely touched:**
- `components/finance/accounting-template-dialog.tsx`
- `components/finance/accounting-preparation.tsx`

**Estimated scope:** Small (2 files)

---

### Checkpoint 1B: After Tasks 4–6
- [ ] Tests de plantilla e idempotencia pasan en verde
- [ ] `pnpm exec tsc --noEmit` y `pnpm run lint` sin errores
- [ ] Flujo de onboarding "Cargar plantilla HORECA México" funciona de punta a punta con preview editable y confirmación explícita

---

### Task 7: Esquema `accounting_journal_cfdis` (RLS, N:M) y servicio de vinculación CFDI

**Description:** Crea la tabla `accounting_journal_cfdis` en migración aditiva `0204` con relación N:M respecto a `accounting_journals`, FK compuesta por `(company_id, journal_id)`, restricción única `(company_id, journal_id, cfdi_uuid)` y RLS multi-tenant, más el helper transaccional `journal-cfdi-service.ts`.

**Acceptance criteria:**
- [ ] Migración `0204_accounting_journal_cfdis.sql` crea la tabla con `company_id`, `journal_id`, `cfdi_uuid`, `rfc_emisor`, `rfc_receptor`, `total_cents`, `currency`, `source_table`, `source_record_id`, índices por `journal_id` y `cfdi_uuid`, y política RLS por `company_id`.
- [ ] `attachJournalCfdisIn(tx, companyId, journalId, items)` normaliza UUIDs a minúsculas, valida RFC/montos y usa `ON CONFLICT DO NOTHING` para idempotencia.
- [ ] `listJournalCfdisByJournalsIn(tx, companyId, journalIds)` retorna mapa `journalId -> CfdiLink[]` ordenado determinísticamente.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/accounting-journal-cfdis.test.ts`
- [ ] Lint check: `pnpm exec eslint lib/db/schema/accounting.ts lib/services/accounting/journal-cfdi-service.ts`
- [ ] Manual check: revisar que la FK compuesta impide ligar una póliza de otra empresa.

**Dependencies:** Ninguna (paralelizable con Tasks 1–6)

**Files likely touched:**
- `drizzle/0204_accounting_journal_cfdis.sql`
- `lib/db/schema/accounting.ts`
- `lib/services/accounting/journal-cfdi-service.ts`
- `lib/services/__tests__/accounting-journal-cfdis.test.ts`

**Estimated scope:** Medium (4 files)

---

### Task 8: Población automática de `accounting_journal_cfdis` en compras, gastos, OS y nómina

**Description:** Conecta `attachJournalCfdisIn` dentro de la misma transacción de publicación de pólizas en los adaptadores de compras (`purchase-adapter.ts`), gastos con CFDI (`expense-adapter.ts`), órdenes de servicio (`service-order-adapter.ts`) y nómina timbrada (`payroll-adapter.ts`).

**Acceptance criteria:**
- [ ] Al contabilizar `PURCHASE_INVOICED` / `INVOICE_PAID`, `EXPENSE_RECOGNIZED` (cuando `expense.invoiceId` existe), `SERVICE_ORDER_RECOGNIZED` / `SERVICE_ORDER_PAID` y `PAYROLL_RECOGNIZED` / `PAYROLL_PAID`, se inserta el vínculo en `accounting_journal_cfdis` dentro de la misma transacción.
- [ ] Gastos sin CFDI (ej. tickets menores) continúan contabilizándose sin fallar ni insertar vínculos vacíos.
- [ ] Para nómina, toma `cfdiUuid` del recibo congelado y completa `rfcEmisor`/`rfcReceptor`/`totalCents` desde `companies.taxId` y `cfdi_nomina_timbrados` / `payroll_payslips`.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/accounting-cfdi-attachment.test.ts`
- [ ] Regresión adaptadores: `pnpm run test:unit lib/services/__tests__/service-order-accounting.test.ts`
- [ ] Lint check: `pnpm exec eslint lib/services/accounting/purchase-adapter.ts lib/services/accounting/expense-adapter.ts lib/services/accounting/service-order-adapter.ts lib/services/accounting/payroll-adapter.ts`

**Dependencies:** Task 7

**Files likely touched:**
- `lib/services/accounting/purchase-adapter.ts`
- `lib/services/accounting/expense-adapter.ts`
- `lib/services/accounting/service-order-adapter.ts`
- `lib/services/accounting/payroll-adapter.ts`
- `lib/services/__tests__/accounting-cfdi-attachment.test.ts`

**Estimated scope:** Medium (5 files)

---

### Task 9: Generadores puros CONTPAQi TXT, Aspel COI CSV y XML SAT Anexo 24 v1.3

**Description:** Crea `lib/services/accounting/mexican-export-formatters.ts` con formateadores puros y determinísticos para entregar al despacho externo y al SAT: `contpaqi_txt` (encabezado `P`, movimientos `M` y asociación UUID), `coi_csv` (layout Aspel COI sanitizado contra inyección CSV) y XML Anexo 24 v1.3 (`CatalogoCuentas` y `BalanzaComprobacion` con `RFC`, `Mes`, `Anio`, `TipoEnvio: N|C`).

**Acceptance criteria:**
- [ ] `formatSatCatalogoXml` y `formatSatBalanzaXml` generan XML bien formado con namespaces oficiales Anexo 24 v1.3 (`http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/...`), escape XML estricto y validan que toda cuenta con movimiento/saldo tenga `satGroupCode` (lanzando error accionable listando las cuentas faltantes).
- [ ] `formatContpaqiTxt` emite bloques `P` (fecha `YYYYMMDD`, tipo póliza, folio, concepto) y `M` (cuenta, cargo/abono, referencia, concepto) con asociación de UUIDs CFDI cuando existan.
- [ ] `formatCoiCsv` genera layout tabular compatible con Aspel COI reutilizando `sanitizeCsvText` para neutralizar prefijos de fórmula.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/accounting-mexican-exports.test.ts`
- [ ] Lint check: `pnpm exec eslint lib/services/accounting/mexican-export-formatters.ts`
- [ ] Manual check: inspeccionar los XML/TXT generados en fixtures de test contra estructura Anexo 24 v1.3 y layout CONTPAQi.

**Dependencies:** Task 1, Task 7

**Files likely touched:**
- `lib/services/accounting/mexican-export-formatters.ts`
- `lib/services/__tests__/accounting-mexican-exports.test.ts`

**Estimated scope:** Small (2 files)

---

### Task 10: Integración de formatos mexicanos y enriquecimiento CSV en `export-service`, API y UI

**Description:** Enriquecer `CloseDossier` y el CSV actual en `export-service.ts` con `CodigoSAT` y `CfdiUUID`, extender `exportQuerySchema` con los 4 nuevos formatos (`contpaqi_txt`, `coi_csv`, `sat_catalogo_xml`, `sat_balanza_xml`) y `tipoEnvio` (`N | C`), actualizar el route handler y agregar el selector de formato de entrega en `accounting-export.tsx`.

**Acceptance criteria:**
- [ ] El CSV estándar existente incluye `CodigoSAT` en `[BALANZA_COMPROBACION]` y `CfdiUUID` en `[POLIZAS]` sin romper columnas previas.
- [ ] `GET /api/finance/accounting/export` sirve los 6 formatos con `Content-Type` y extensión de archivo correctos (`csv`, `pdf`, `txt`, `xml`) y `Cache-Control: private, no-store`, registrando auditoría `logDataAccess`.
- [ ] `accounting-export.tsx` ofrece selector de formato (CSV, PDF, CONTPAQi TXT, Aspel COI CSV, SAT Catálogo XML, SAT Balanza XML) y selector `Normal (N)` / `Complementaria (C)` cuando se elige Balanza SAT.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/accounting-export-service.test.ts`
- [ ] Lint check: `pnpm exec eslint lib/services/accounting/export-service.ts app/api/finance/accounting/export/route.ts components/finance/accounting-export.tsx`
- [ ] Manual check: descargar cada formato desde la UI y abrirlo en editor/hoja de cálculo verificando codificación UTF-8 y nombres de archivo.

**Dependencies:** Task 8, Task 9

**Files likely touched:**
- `lib/services/accounting/export-service.ts`
- `app/api/finance/accounting/export/route.ts`
- `components/finance/accounting-export.tsx`
- `lib/services/__tests__/accounting-export-service.test.ts`

**Estimated scope:** Medium (4 files)

---

### Checkpoint Fase 1: Adopción y Despacho MX Completo (After Tasks 7–10)
- [ ] Todos los tests unitarios de Fase 1 pasan (`pnpm run test:unit`)
- [ ] `pnpm run lint` y `pnpm run build` limpios sin errores
- [ ] Flujo E2E validado: aplicar plantilla HORECA MX → publicar pólizas con CFDI → consultar Flujo sin heurísticas → exportar XML Anexo 24 y CONTPAQi TXT
- [ ] **Revisión humana antes de iniciar Fase 2**

---

## Fase 2 — Motor Fiscal Mexicano: IVA por Flujo de Efectivo, IEPS y Retenciones

### Task 11: Esquema y contrato de ventas con tasas 16%/0%/Exento, IEPS e IVA cobrado vs pendiente

**Description:** Extiende `accounting_sales_documents` con columnas aditivas opcionales (`revenue_zero_rate_cents`, `revenue_exempt_cents`, `ieps_cents`, default `0`) en migración `0205` actualizando `accounting_sales_amounts_check`, y extiende `sales-contract.ts` para separar `taxCents` en `SALES_TAX_COLLECTED` (proporción en efectivo) y `SALES_TAX_PENDING` (proporción tarjeta/plataforma/otros) más ingresos 0%/exento e IEPS.

**Acceptance criteria:**
- [ ] Migración `0205_accounting_sales_tax_rates_ieps.sql` agrega las 3 columnas `NOT NULL DEFAULT 0` y actualiza `accounting_sales_amounts_check` preservando compatibilidad 100% con filas existentes (cuando las 3 son 0).
- [ ] `salesComponents()` separa proporcionalmente `taxCents` entre `SALES_TAX_COLLECTED` (porción `cashCents`) y `SALES_TAX_PENDING` (resto) conservando cada centavo (`collected + pending === taxCents`), y soporta `SALES_REVENUE_ZERO`, `SALES_REVENUE_EXEMPT` e `IEPS_PAYABLE`.
- [ ] Cuando la declaración omite los campos nuevos, sus defaults son `0` y la ecuación de cuadre sigue validando `totalCents === cash + card + platform + other === revenue16 + revenue0 + revenueExempt - discount + tax + ieps + tips`.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/accounting-sales-tax-contract.test.ts`
- [ ] Lint check: `pnpm exec eslint lib/db/schema.ts lib/services/accounting/sales-contract.ts`
- [ ] Manual check: validar que la suma de débitos y créditos es exactamente igual en casos con redondeo impar de efectivo/tarjeta.

**Dependencies:** Fase 1 completa

**Files likely touched:**
- `drizzle/0205_accounting_sales_tax_rates_ieps.sql`
- `lib/db/schema.ts`
- `lib/services/accounting/sales-contract.ts`
- `lib/services/__tests__/accounting-sales-tax-contract.test.ts`

**Estimated scope:** Medium (4 files)

---

### Task 12: Adaptador de ventas (`sales-adapter.ts`) con fallback de roles fiscales y devoluciones

**Description:** Actualiza `sales-adapter.ts` y `sales-cut-capture.ts` para persistir los nuevos campos de tasas/IEPS en `accounting_sales_documents`, resolver roles fiscales nuevos (`SALES_TAX_COLLECTED`, `SALES_TAX_PENDING`, `SALES_REVENUE_ZERO`, `SALES_REVENUE_EXEMPT`, `IEPS_PAYABLE`) con fallback automático a los roles legados (`SALES_TAX`, `SALES_REVENUE`) cuando la regla vigente aún no los separa, y mantener la invariante de devoluciones (`SALE_REFUNDED`).

**Acceptance criteria:**
- [ ] Empresas con regla nueva contabilizan IVA en efectivo directo a `SALES_TAX_COLLECTED` e IVA TPV/delivery a `SALES_TAX_PENDING`.
- [ ] Empresas legadas con regla que solo tiene `SALES_TAX` continúan contabilizando sin quedar pendientes (fallback limpio).
- [ ] Las devoluciones (`SALE_REFUNDED`) revierten exactamente las mismas cuentas (`SALES_TAX_COLLECTED`/`SALES_TAX_PENDING`/`IEPS_PAYABLE` o `SALES_TAX`) que usó la venta original.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/accounting-sales-adapter-tax.test.ts`
- [ ] Lint check: `pnpm exec eslint lib/services/accounting/sales-adapter.ts lib/services/accounting/sales-cut-capture.ts`
- [ ] Manual check: probar venta mixta efectivo + tarjeta + propinas y devolución parcial verificando cuadre.

**Dependencies:** Task 11

**Files likely touched:**
- `lib/services/accounting/sales-adapter.ts`
- `lib/services/accounting/sales-cut-capture.ts`
- `lib/services/__tests__/accounting-sales-adapter-tax.test.ts`

**Estimated scope:** Small (3 files)

---

### Task 13: Reclasificación automática de IVA trasladado y comisión en `settlement-adapter.ts`

**Description:** Actualiza `settlement-adapter.ts` para que al contabilizar `SETTLEMENT_RECOGNIZED` (depósito confirmado de TPV o plataforma), además de liquidar `CARD_RECEIVABLE`/`PLATFORM_RECEIVABLE`: (1) reclasifique el IVA correspondiente al bruto liquidado (`Cargo SALES_TAX_PENDING / Abono SALES_TAX_COLLECTED` cuando ambos roles están configurados en la regla), y (2) cargue `feeVatCents` directo a `RECOVERABLE_TAX_PAID` (con fallback a `RECOVERABLE_TAX`).

**Acceptance criteria:**
- [ ] Si la regla `SETTLEMENT_RECOGNIZED` incluye `SALES_TAX_PENDING` y `SALES_TAX_COLLECTED`, se agregan líneas balanceadas por el IVA trasladado correspondiente al bruto liquidado (usando el ratio fiscal efectivo de la cuenta/corte o tasa configurada, acotado al saldo pendiente de `SALES_TAX_PENDING`).
- [ ] `feeVatCents > 0` carga a `RECOVERABLE_TAX_PAID` si existe en la regla, o hace fallback a `RECOVERABLE_TAX` en reglas legadas.
- [ ] Si la regla es legada (sin roles de reclasificación de IVA trasladado), mantiene comportamiento anterior sin bloquear liquidaciones.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/accounting-settlement-vat.test.ts`
- [ ] Lint check: `pnpm exec eslint lib/services/accounting/settlement-adapter.ts`
- [ ] Manual check: liquidar un depósito de Clip/Uber Eats con comisión + IVA de comisión y confirmar cuadre exacto y reclasificación de IVA trasladado.

**Dependencies:** Task 12

**Files likely touched:**
- `lib/services/accounting/settlement-adapter.ts`
- `lib/services/__tests__/accounting-settlement-vat.test.ts`

**Estimated scope:** Small (2 files)

---

### Checkpoint 2A: After Tasks 11–13
- [ ] Tests de ventas mixtas, tasas 16%/0%/Exento, IEPS y liquidaciones pasan en verde
- [ ] `pnpm exec tsc --noEmit` y `pnpm run lint` limpios
- [ ] Validado que empresas con reglas legadas (`SALES_TAX`, `RECOVERABLE_TAX`) siguen contabilizando sin regresiones

---

### Task 14: Utilidad pura de prorrateo acumulado de IVA en pagos parciales (`tax-reclassification.ts`)

**Description:** Crea `lib/services/accounting/tax-reclassification.ts` con funciones puras usando aritmética `BigInt` para calcular el IVA a reclasificar en cada pago parcial (`amountPaid / totalPayable`), siguiendo exactamente el patrón acumulado de `proratedMovementValue` (`inventory-contract.ts`) para garantizar que el último pago salde el 100% del IVA sin perder ni sobrar 1 centavo.

**Acceptance criteria:**
- [ ] `proratedTaxReclassificationCents()` recibe `totalPayableCents`, `totalTaxCents`, `previouslyPaidCents`, `previouslyReclassifiedTaxCents`, `paymentAmountCents` y valida invariantes de rango y no sobrepago.
- [ ] Para cualquier partición válida de pagos parciales cuya suma iguale `totalPayableCents` (incluyendo divisiones irracionales como 3 pagos iguales de $333.33 + $333.33 + $333.34), la suma del IVA reclasificado es exactamente igual a `totalTaxCents`.
- [ ] Incluye helper `resolveTaxRoleEntry(entries, preferredRole, legacyRole)` compartido para garantizar fallback consistente entre adaptadores.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/accounting-tax-reclassification.test.ts`
- [ ] Lint check: `pnpm exec eslint lib/services/accounting/tax-reclassification.ts`
- [ ] Manual check: revisar casos límite (IVA = 0, pago único 100%, 3 pagos parciales, pago de 1 centavo).

**Dependencies:** Ninguna (paralelizable con Tasks 11–13)

**Files likely touched:**
- `lib/services/accounting/tax-reclassification.ts`
- `lib/services/__tests__/accounting-tax-reclassification.test.ts`

**Estimated scope:** Small (2 files)

---

### Task 15: IVA acreditable por flujo en Compras y Caja Chica

**Description:** Actualiza `purchase-contract.ts`, `purchase-adapter.ts` y `petty-cash-adapter.ts` para aplicar el flujo de IVA mexicano: devengo de compra (`PURCHASE_INVOICED`) y notas de crédito (`PURCHASE_CREDITED`) operan contra `RECOVERABLE_TAX_PENDING` (fallback `RECOVERABLE_TAX`); cada pago total o parcial (`INVOICE_PAID`) reclasifica proporcionalmente `RECOVERABLE_TAX_PENDING` → `RECOVERABLE_TAX_PAID`; caja chica (`PETTY_CASH_EXPENSE`) carga directo a `RECOVERABLE_TAX_PAID` (fallback `RECOVERABLE_TAX`).

**Acceptance criteria:**
- [ ] `PURCHASE_INVOICED` usa `RECOVERABLE_TAX_PENDING` (fallback `RECOVERABLE_TAX`) y conserva el anclaje de cuenta contra la obligación original en notas de crédito y pagos.
- [ ] `INVOICE_PAID` consulta pagos/notas publicados previos y usa `proratedTaxReclassificationCents` para agregar `Cargo RECOVERABLE_TAX_PAID / Abono RECOVERABLE_TAX_PENDING` (solo cuando la factura devengó IVA pendiente y la regla de pago define ambos roles).
- [ ] `PETTY_CASH_EXPENSE` carga `RECOVERABLE_TAX_PAID` (fallback `RECOVERABLE_TAX`) por tratarse de desembolso inmediato en efectivo.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/accounting-purchase-petty-cash-vat.test.ts`
- [ ] Lint check: `pnpm exec eslint lib/services/accounting/purchase-contract.ts lib/services/accounting/purchase-adapter.ts lib/services/accounting/petty-cash-adapter.ts`
- [ ] Manual check: simular factura de $1,160 pagada en 3 parcialidades y verificar saldo 0 en IVA por acreditar y $160.00 exactos en IVA acreditable.

**Dependencies:** Task 14

**Files likely touched:**
- `lib/services/accounting/purchase-contract.ts`
- `lib/services/accounting/purchase-adapter.ts`
- `lib/services/accounting/petty-cash-adapter.ts`
- `lib/services/__tests__/accounting-purchase-petty-cash-vat.test.ts`

**Estimated scope:** Medium (4 files)

---

### Task 16: IVA acreditable por flujo en Gastos Operativos y Órdenes de Servicio

**Description:** Actualiza `expense-adapter.ts` y `service-order-adapter.ts` para que el devengo (`EXPENSE_RECOGNIZED`, `SERVICE_ORDER_RECOGNIZED`) cargue el IVA a `RECOVERABLE_TAX_PENDING` (fallback `RECOVERABLE_TAX`), y los pagos totales o parciales (`EXPENSE_PAYMENT`, `SERVICE_ORDER_PAID`) reclasifiquen proporcionalmente `RECOVERABLE_TAX_PENDING` → `RECOVERABLE_TAX_PAID`.

**Acceptance criteria:**
- [ ] `EXPENSE_RECOGNIZED` y `SERVICE_ORDER_RECOGNIZED` resuelven `RECOVERABLE_TAX_PENDING` con fallback automático a `RECOVERABLE_TAX`.
- [ ] `EXPENSE_PAYMENT` calcula pagos previos confirmados/publicados del gasto y reclasifica el IVA exacto hasta el último centavo mediante `proratedTaxReclassificationCents`.
- [ ] `SERVICE_ORDER_PAID` reclasifica el IVA de la orden de servicio liquidada a `RECOVERABLE_TAX_PAID` respetando el importe pagado de la partida de tesorería.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/accounting-expense-os-vat.test.ts lib/services/__tests__/service-order-accounting.test.ts`
- [ ] Lint check: `pnpm exec eslint lib/services/accounting/expense-adapter.ts lib/services/accounting/service-order-adapter.ts`
- [ ] Manual check: verificar preview de gasto (`previewExpenseRecognition`) mostrando la cuenta "IVA por acreditar".

**Dependencies:** Task 14

**Files likely touched:**
- `lib/services/accounting/expense-adapter.ts`
- `lib/services/accounting/service-order-adapter.ts`
- `lib/services/__tests__/accounting-expense-os-vat.test.ts`

**Estimated scope:** Small (3 files)

---

### Checkpoint 2B: After Tasks 14–16
- [ ] Pruebas de pagos parciales en compras, gastos y OS cuadran IVA al centavo
- [ ] `pnpm exec tsc --noEmit` y `pnpm run lint` limpios
- [ ] Sin regresiones en empresas con reglas legadas (`RECOVERABLE_TAX`)

---

### Task 17: Columnas aditivas de retenciones (ISR/IVA) e IEPS + extractor fiscal CFDI 4.0

**Description:** Agrega columnas aditivas `isr_withheld_cents`, `iva_withheld_cents`, `ieps_cents` (`integer NOT NULL DEFAULT 0`, `CHECK >= 0`) a `operating_expenses`, `service_orders` e `invoices` en migración `0206`, y crea el módulo dedicado `lib/services/cfdi-tax-extractor.ts` para leer traslados (IVA `002`, IEPS `003`) y retenciones (ISR `001`, IVA `002`) de XML CFDI 4.0 sin romper `cfdi-parser-characterization.test.ts`.

**Acceptance criteria:**
- [ ] Migración `0206_tax_withholdings_ieps_columns.sql` agrega las 3 columnas con `DEFAULT 0` y `CHECK >= 0` a `operating_expenses`, `service_orders` e `invoices`.
- [ ] `extractCfdiTaxes(xml)` extrae `ivaTrasladadoCents`, `iepsTrasladadoCents`, `isrRetenidoCents`, `ivaRetenidoCents` y valida `subtotal + iva + ieps - isrRetenido - ivaRetenido === total` (con tolerancia explícita documentada o rechazo si no cuadra).
- [ ] `lib/services/__tests__/cfdi-parser-characterization.test.ts` sigue pasando 100% intacto.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/cfdi-tax-extractor.test.ts lib/services/__tests__/cfdi-parser-characterization.test.ts`
- [ ] Lint check: `pnpm exec eslint lib/db/schema.ts lib/db/schema/service-orders.ts lib/services/cfdi-tax-extractor.ts`
- [ ] Manual check: probar XML de recibo de arrendamiento (10% ISR + 2/3 IVA) y RESICO (1.25% ISR).

**Dependencies:** Ninguna (paralelizable con Tasks 14–16)

**Files likely touched:**
- `drizzle/0206_tax_withholdings_ieps_columns.sql`
- `lib/db/schema.ts`
- `lib/db/schema/service-orders.ts`
- `lib/services/cfdi-tax-extractor.ts`
- `lib/services/__tests__/cfdi-tax-extractor.test.ts`

**Estimated scope:** Medium (5 files)

---

### Task 18: Contabilización de retenciones ISR/IVA e IEPS en Gastos, OS, Reglas Guiadas y Plantilla

**Description:** Actualiza `expense-adapter.ts` y `service-order-adapter.ts` para validar `subtotal + iva + ieps - isrWithheld - ivaWithheld === totalPayable` y generar líneas de `IEPS_EXPENSE`, `ISR_WITHHELD_PAYABLE` e `IVA_WITHHELD_PAYABLE`; actualiza `accounting-guided-rules.tsx` y `horeca-mx-nif.ts` para exponer todos los nuevos roles fiscales opcionales de Fase 2.

**Acceptance criteria:**
- [ ] En `EXPENSE_RECOGNIZED` y `SERVICE_ORDER_RECOGNIZED`: Cargo `EXPENSE` (`subtotal`), Cargo `RECOVERABLE_TAX_PENDING` (`iva`), Cargo `IEPS_EXPENSE` (`ieps`, si > 0) = Abono `PAYABLE` (`totalPayable`), Abono `ISR_WITHHELD_PAYABLE` (`isrWithheld`, si > 0), Abono `IVA_WITHHELD_PAYABLE` (`ivaWithheld`, si > 0).
- [ ] Si el documento tiene retenciones o IEPS > 0 y la regla vigente no tiene asignado ese rol, el hecho queda `PENDING` con motivo accionable (nunca omite la línea ni descuadra).
- [ ] `accounting-guided-rules.tsx` y `horeca-mx-nif.ts` exponen los nuevos roles de IVA flujo, IEPS y retenciones como opcionales compatibles con configuraciones previas.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/accounting-withholdings.test.ts lib/services/__tests__/horeca-mx-template.test.ts`
- [ ] Lint check: `pnpm exec eslint lib/services/accounting/expense-adapter.ts lib/services/accounting/service-order-adapter.ts components/finance/accounting-guided-rules.tsx lib/services/accounting/templates/horeca-mx-nif.ts`
- [ ] Manual check: revisar selector de operaciones en Preparar contabilidad comprobando que las reglas nuevas aparecen agrupadas y claras.

**Dependencies:** Task 4, Task 16, Task 17

**Files likely touched:**
- `lib/services/accounting/expense-adapter.ts`
- `lib/services/accounting/service-order-adapter.ts`
- `components/finance/accounting-guided-rules.tsx`
- `lib/services/accounting/templates/horeca-mx-nif.ts`
- `lib/services/__tests__/accounting-withholdings.test.ts`

**Estimated scope:** Medium (5 files)

---

### Task 19: Servicio y API de Determinación de Impuestos (IVA y Retenciones)

**Description:** Crea `lib/services/accounting/tax-determination-service.ts` y `app/api/finance/accounting/tax-summary/route.ts` para calcular, estrictamente desde pólizas `POSTED` y cuentas asociadas a roles fiscales (o código SAT), la determinación mensual de IVA (trasladado cobrado vs acreditable pagado = IVA a cargo / a favor), saldos puente pendientes y resumen de retenciones por enterar.

**Acceptance criteria:**
- [ ] Calcula desde pólizas `POSTED` del periodo `[fromDate, toDate]`: `ivaTrasladadoCobradoCents`, `ivaAcreditablePagadoCents`, `ivaNetoCents` (y clasificación `A_CARGO | A_FAVOR | CERO`).
- [ ] Reporta saldos al corte (`<= toDate`) de cuentas puente: `ivaTrasladadoNoCobradoCents` e `ivaPorAcreditarCents`.
- [ ] Desglosa retenciones por enterar del periodo (`isrNominaCents`, `isrServiciosArrendamientoCents`, `ivaRetenidoCents`, `iepsPorPagarCents`) respetando `resolveBranchScope` y permiso `accounting:read`.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/accounting-tax-determination.test.ts`
- [ ] Lint check: `pnpm exec eslint lib/services/accounting/tax-determination-service.ts app/api/finance/accounting/tax-summary/route.ts`
- [ ] Manual check: verificar que los importes de la API coinciden exactamente con los auxiliares de las cuentas de IVA y retenciones.

**Dependencies:** Task 13, Task 15, Task 16, Task 18

**Files likely touched:**
- `lib/services/accounting/tax-determination-service.ts`
- `app/api/finance/accounting/tax-summary/route.ts`
- `lib/services/__tests__/accounting-tax-determination.test.ts`

**Estimated scope:** Small (3 files)

---

### Task 20: Pestaña "IVA y Retenciones" en `accounting-statements.tsx`

**Description:** Crea `components/finance/accounting-tax-summary.tsx` y lo integra como nueva pestaña **"IVA y Retenciones"** dentro de `accounting-statements.tsx` respetando los filtros de rango de fechas y sucursal, siguiendo el sistema de diseño de Pulso (plano con capas tonales, Geist, tabular-nums).

**Acceptance criteria:**
- [ ] Muestra resumen ejecutivo de IVA del periodo (Trasladado Cobrado − Acreditable Pagado = A Cargo / A Favor) y tabla de saldos puente pendientes.
- [ ] Muestra tabla de retenciones por enterar (ISR sueldos, ISR arrendamiento/honorarios/RESICO, IVA retenido, IEPS) con estado vacío claro si no hay cuentas fiscales configuradas.
- [ ] Reacciona automáticamente a cambios de `fromDate`, `toDate` y `branchId` en `accounting-statements.tsx`.

**Verification:**
- [ ] Lint check: `pnpm exec eslint components/finance/accounting-tax-summary.tsx components/finance/accounting-statements.tsx`
- [ ] Type check: `pnpm exec tsc --noEmit`
- [ ] Manual check: navegar a `/dashboard/finance/results/accounting`, abrir la pestaña "IVA y Retenciones" y confirmar consistencia contra la Balanza.

**Dependencies:** Task 19

**Files likely touched:**
- `components/finance/accounting-tax-summary.tsx`
- `components/finance/accounting-statements.tsx`

**Estimated scope:** Small (2 files)

---

### Checkpoint Fase 2: Motor Fiscal Mexicano Completo (After Tasks 17–20)
- [ ] Toda la suite de Fase 2 (ventas 16%/0%/Exento/IEPS, liquidaciones, pagos parciales IVA, retenciones, determinación fiscal) pasa en verde
- [ ] `pnpm run lint` y `pnpm run build` limpios
- [ ] Comparativa manual de determinación de IVA contra papel de trabajo real de 1 mes en modo `COMPARISON`
- [ ] **Revisión humana antes de iniciar Fase 3**

---

## Fase 3 — Nómina Mexicana Completa, Depreciaciones y Cierre Anual

### Task 21: Desglose granular de deducciones de nómina (`payroll-contract`, snapshot y `payroll-adapter`)

**Description:** Extiende `PayrollPlanInput` (`RECOGNITION`), `PayrollSnapshotReceipt` (`lib/treasury/payroll-snapshot.ts` y `payroll-payment-source.ts`) y `payroll-adapter.ts` para aceptar el desglose opcional de deducciones (`isrWithheldCents`, `imssEmployeeCents`, `infonavitEmployeeCents`, `otherDeductionsCents` validando suma === `totalDeduccionesCents`) y mapear a roles granulares con fallback automático a `PAYROLL_DEDUCTIONS`.

**Acceptance criteria:**
- [ ] `payrollPlan` valida que si se provee desglose granular, `isr + imss + infonavit + other === totalDeduccionesCents`, lanzando `RangeError` si difiere.
- [ ] `parsePayrollSnapshot` mantiene retrocompatibilidad con snapshots ya congelados en `payment_run_items` (campos granulares opcionales).
- [ ] `payroll-adapter.ts` resuelve `PAYROLL_ISR_WITHHELD`, `PAYROLL_IMSS_EMPLOYEE`, `PAYROLL_INFONAVIT_EMPLOYEE`, `PAYROLL_OTHER_DEDUCTIONS` y hace fallback por cada rol faltante a `PAYROLL_DEDUCTIONS`.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/accounting-payroll-breakdown.test.ts`
- [ ] Lint check: `pnpm exec eslint lib/services/accounting/payroll-contract.ts lib/services/accounting/payroll-adapter.ts lib/treasury/payroll-snapshot.ts lib/treasury/payroll-payment-source.ts`
- [ ] Manual check: confirmar que recibos con propinas + ISR + IMSS obrero + INFONAVIT cuadran sin generar gasto duplicado de propinas.

**Dependencies:** Fase 2 completa

**Files likely touched:**
- `lib/services/accounting/payroll-contract.ts`
- `lib/services/accounting/payroll-adapter.ts`
- `lib/treasury/payroll-snapshot.ts`
- `lib/treasury/payroll-payment-source.ts`
- `lib/services/__tests__/accounting-payroll-breakdown.test.ts`

**Estimated scope:** Medium (5 files)

---

### Task 22: Esquema y adaptador de Carga Social Patronal documentada (`PAYROLL_EMPLOYER_PROVISION` / `EMPLOYER_TAX_PAID`)

**Description:** Crea la tabla `accounting_employer_tax_facts` en migración `0207` (junto con ampliación de `accounting_events_source_check`) para registrar montos mensuales **documentados** (SUA/IDSE/declaración estatal ISN) por sucursal y `imssRegistroPatronal`, e implementa `employer-tax-adapter.ts` conectado a `event-service.ts`.

**Acceptance criteria:**
- [ ] Migración `0207_accounting_employer_tax_facts.sql` crea `accounting_employer_tax_facts` (IMSS patronal, RCV, INFONAVIT 5%, ISN estatal, `source_document_ref`, `branch_id`, `imss_registro_patronal`, `year`, `month`, RLS) y agrega `EMPLOYER_TAX_PROVISION`/`PAYROLL_EMPLOYER_PROVISION` y `EMPLOYER_TAX_PAYMENT`/`EMPLOYER_TAX_PAID` a `accounting_events_source_check`.
- [ ] La provisión publica: Cargo `IMSS_EMPLOYER_EXPENSE`, `INFONAVIT_EXPENSE`, `ISN_EXPENSE` / Abono `IMSS_PAYABLE`, `INFONAVIT_PAYABLE`, `ISN_PAYABLE`; el pago desde tesorería liquida los pasivos contra el banco vinculado.
- [ ] Rechaza montos negativos, cero total, o periodos cerrados; idempotente por `(companyId, branchId, year, month, sourceDocumentRef)`.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/accounting-employer-tax.test.ts`
- [ ] Lint check: `pnpm exec eslint lib/db/schema/accounting.ts lib/services/accounting/employer-tax-adapter.ts lib/services/accounting/event-service.ts`
- [ ] Manual check: verificar que `event-service.ts` despacha reintentos de ambos eventos sin error.

**Dependencies:** Task 21

**Files likely touched:**
- `drizzle/0207_accounting_employer_tax_facts.sql`
- `lib/db/schema/accounting.ts`
- `lib/services/accounting/employer-tax-adapter.ts`
- `lib/services/accounting/event-service.ts`
- `lib/services/__tests__/accounting-employer-tax.test.ts`

**Estimated scope:** Medium (5 files)

---

### Task 23: API, reglas guiadas y UI de Carga Social Patronal

**Description:** Crea el endpoint `/api/finance/accounting/employer-taxes` para capturar provisiones SUA/IDSE/ISN y confirmar su pago, agrega los nuevos eventos/roles de nómina a `accounting-guided-rules.tsx` y añade el panel operativo `accounting-employer-taxes.tsx` en la vista de contabilidad.

**Acceptance criteria:**
- [ ] `GET` lista provisiones por periodo/sucursal; `POST` registra provisión documentada (exigiendo folio SUA/IDSE/ISN); `PATCH` registra pago vinculado a cuenta bancaria propia.
- [ ] `accounting-guided-rules.tsx` incluye los roles granulares de `PAYROLL_RECOGNIZED` y las operaciones `PAYROLL_EMPLOYER_PROVISION` y `EMPLOYER_TAX_PAID`.
- [ ] La UI muestra el `imssRegistroPatronal` de la sucursal seleccionada y el estado de la póliza (publicada / pendiente).

**Verification:**
- [ ] Lint check: `pnpm exec eslint app/api/finance/accounting/employer-taxes/route.ts components/finance/accounting-employer-taxes.tsx components/finance/accounting-guided-rules.tsx`
- [ ] Type check: `pnpm exec tsc --noEmit`
- [ ] Manual check: capturar una provisión mensual SUA + ISN, verificar póliza publicada y luego registrar su pago.

**Dependencies:** Task 22

**Files likely touched:**
- `app/api/finance/accounting/employer-taxes/route.ts`
- `components/finance/accounting-employer-taxes.tsx`
- `components/finance/accounting-guided-rules.tsx`
- `lib/services/accounting/templates/horeca-mx-nif.ts`

**Estimated scope:** Medium (4 files)

---

### Checkpoint 3A: After Tasks 21–23
- [ ] Tests de nómina granular y carga patronal pasan en verde
- [ ] `pnpm exec tsc --noEmit` y `pnpm run lint` limpios
- [ ] Pólizas de nómina + propinas + SUA/ISN cuadran y aparecen en la pestaña "IVA y Retenciones" (ISR sueldos)

---

### Task 24: Esquema `accounting_fixed_assets` y servicio de depreciación mensual idempotente

**Description:** Crea las tablas `accounting_fixed_assets` y `accounting_depreciation_runs` en migración `0208` con RLS multi-tenant y unicidad `(company_id, asset_id, year, month)`, e implementa `depreciation-service.ts` para administrar el catálogo de activos y generar pólizas mensuales de depreciación por sucursal sin exceder nunca el costo de adquisición.

**Acceptance criteria:**
- [ ] Migración `0208_accounting_fixed_assets.sql` crea ambas tablas con categorías `KITCHEN_EQUIPMENT | FURNITURE | LEASEHOLD_IMPROVEMENTS | POS_IT`, FKs compuestas a `accounting_accounts` y política RLS por `company_id`.
- [ ] `generateMonthlyDepreciationJournals(ctx, { year, month, mode: "DRAFT" | "POSTED" })` agrupa por `branchId`, calcula el último mes residual sin pasarse de `acquisitionCostCents`, ignora activos inactivos o con `acquisitionDate` posterior al mes, y es 100% idempotente por `(companyId, assetId, year, month)`.
- [ ] Valida que `assetAccountId` y `accumulatedDepAccountId` sean `ASSET` y `expenseAccountId` sea `EXPENSE`, activos y vigentes.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/accounting-depreciation.test.ts`
- [ ] Lint check: `pnpm exec eslint lib/db/schema/accounting.ts lib/services/accounting/depreciation-service.ts`
- [ ] Manual check: verificar que correr depreciación dos veces para el mismo mes retorna `alreadyGenerated` y no crea una segunda póliza.

**Dependencies:** Ninguna (paralelizable con Tasks 21–23)

**Files likely touched:**
- `drizzle/0208_accounting_fixed_assets.sql`
- `lib/db/schema/accounting.ts`
- `lib/services/accounting/depreciation-service.ts`
- `lib/services/__tests__/accounting-depreciation.test.ts`

**Estimated scope:** Medium (4 files)

---

### Task 25: API, cron Inngest de borrador mensual y UI de Activos Fijos / Depreciaciones

**Description:** Crea los endpoints `/api/finance/accounting/fixed-assets` y `/api/finance/accounting/fixed-assets/depreciate`, agrega la función cron mensual en Inngest (`accounting-depreciation.ts`, registrada en `lib/inngest/functions/index.ts`) que genera únicamente borradores `DRAFT` al cierre de mes, y agrega la UI de catálogo de activos + acción explícita en `period-close-dialog.tsx`.

**Acceptance criteria:**
- [ ] `GET`/`POST`/`PATCH` en `/api/finance/accounting/fixed-assets` administran activos con permiso `accounting:create` / `settings:update` y alcance `COMPANY`.
- [ ] El cron Inngest solo crea pólizas en estado `DRAFT` para empresas con contabilidad activa (`postingEnabled = true`), nunca publica automáticamente.
- [ ] `period-close-dialog.tsx` ofrece acción explícita "Generar depreciaciones del mes" antes de ejecutar el cierre mensual si hay activos pendientes de depreciar en ese periodo.

**Verification:**
- [ ] Lint check: `pnpm exec eslint app/api/finance/accounting/fixed-assets/route.ts app/api/finance/accounting/fixed-assets/depreciate/route.ts lib/inngest/functions/accounting-depreciation.ts components/finance/accounting-fixed-assets.tsx components/finance/period-close-dialog.tsx`
- [ ] Type check: `pnpm exec tsc --noEmit`
- [ ] Manual check: registrar un horno de cocina ($120,000, 120 meses), generar borrador mensual y publicarlo.

**Dependencies:** Task 24

**Files likely touched:**
- `app/api/finance/accounting/fixed-assets/route.ts`
- `app/api/finance/accounting/fixed-assets/depreciate/route.ts`
- `lib/inngest/functions/accounting-depreciation.ts`
- `lib/inngest/functions/index.ts`
- `components/finance/accounting-fixed-assets.tsx`

**Estimated scope:** Medium (5 files) *(Nota: si el botón en `period-close-dialog.tsx` suma un 6.º archivo, extraer el botón al propio `accounting-fixed-assets.tsx` o integrarlo en Task 27 junto al cierre anual para mantener ≤5 archivos por tarea).*

---

### Checkpoint 3B: After Tasks 24–25
- [ ] Tests de depreciación idempotente y tope residual pasan en verde
- [ ] `pnpm exec tsc --noEmit` y `pnpm run lint` limpios
- [ ] Cron Inngest registrado correctamente en `lib/inngest/functions/index.ts`

---

### Task 26: Servicio `generateAnnualClosingJournal` en `close-service.ts`

**Description:** Agrega la migración aditiva `0209` (permitiendo `sourceType = 'ANNUAL_CLOSE'` limpio e índice único anual por empresa) e implementa `generateAnnualClosingJournal(ctx, { year, retainedEarningsAccountId, dryRun })` en `close-service.ts` para saldar todas las cuentas `INCOME` y `EXPENSE` del ejercicio contra `EQUITY` al `YYYY-12-31`.

**Acceptance criteria:**
- [ ] Exige que los 12 meses del año (`1..12`) tengan cierre `ACTIVE` en `accounting_period_closes`; si falta alguno, rechaza con HTTP 409 listando los meses abiertos.
- [ ] Valida que `retainedEarningsAccountId` sea cuenta `EQUITY`, activa, afectable y vigente al `YYYY-12-31`.
- [ ] Publica póliza cuadrada al `YYYY-12-31` con `sourceType = 'ANNUAL_CLOSE'`, dejando el saldo neto anual de todas las cuentas `INCOME` y `EXPENSE` exactamente en `0` y trasladando la utilidad/pérdida neta a `retainedEarningsAccountId`; idempotente si el año ya fue cerrado.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/accounting-annual-close.test.ts`
- [ ] Lint check: `pnpm exec eslint lib/services/accounting/close-service.ts`
- [ ] Manual check: confirmar que la póliza de cierre anual no duplica resultados si se intenta generar una segunda vez.

**Dependencies:** Ninguna (puede ejecutarse tras Fase 2; verificar contra depreciaciones de Task 24 en integración)

**Files likely touched:**
- `drizzle/0209_accounting_annual_close.sql`
- `lib/db/schema/accounting.ts`
- `lib/services/accounting/close-service.ts`
- `lib/services/__tests__/accounting-annual-close.test.ts`

**Estimated scope:** Medium (4 files)

---

### Task 27: Ajuste de Balance General post-cierre anual, API y asistente UI de Cierre Anual

**Description:** Verifica y ajusta `report-service.ts` para que el Balance General y el Estado de Resultados manejen correctamente la póliza `ANNUAL_CLOSE` (sin duplicar resultados acumulados en ejercicios ya cerrados y permitiendo consultar el Estado de Resultados del ejercicio excluyendo la póliza de cancelación `ANNUAL_CLOSE`), crea `/api/finance/accounting/annual-close` y construye el asistente `annual-close-dialog.tsx` (+ botón de depreciación mensual en `period-close-dialog.tsx`).

**Acceptance criteria:**
- [ ] En `report-service.ts`: (a) el Balance General sigue cuadrando (`isBalanced === true`) antes y después de ejecutar `ANNUAL_CLOSE` sin doble conteo en `retainedEarningsPriorYearsCents`; (b) el Estado de Resultados del año cerrado excluye las líneas de `sourceType = 'ANNUAL_CLOSE'` para seguir mostrando ingresos/gastos reales del ejercicio.
- [ ] `POST /api/finance/accounting/annual-close` soporta `dryRun: true` (preview de líneas y resultado neto) y `dryRun: false` (publicación).
- [ ] `annual-close-dialog.tsx` muestra checklist de los 12 meses cerrados, selector de cuenta de `EQUITY`, vista previa de la póliza y confirmación explícita.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/accounting-balance-after-annual-close.test.ts`
- [ ] Lint check: `pnpm exec eslint lib/services/accounting/report-service.ts app/api/finance/accounting/annual-close/route.ts components/finance/annual-close-dialog.tsx components/finance/period-close-dialog.tsx`
- [ ] Manual check: ejecutar cierre anual en preview y confirmación, luego abrir Estado de Resultados y Balance General del 31 de diciembre y 1 de enero siguiente.

**Dependencies:** Task 25, Task 26

**Files likely touched:**
- `lib/services/accounting/report-service.ts`
- `app/api/finance/accounting/annual-close/route.ts`
- `components/finance/annual-close-dialog.tsx`
- `components/finance/period-close-dialog.tsx`
- `lib/services/__tests__/accounting-balance-after-annual-close.test.ts`

**Estimated scope:** Medium (5 files)

---

### Checkpoint Fase 3: Nómina Completa, Depreciaciones y Cierre Anual (After Tasks 26–27)
- [ ] Toda la suite de Fase 3 pasa en verde (`pnpm run test:unit`)
- [ ] `pnpm run lint` y `pnpm run build` limpios
- [ ] Estados financieros bajo NIF (Balanza, Resultados, Balance, Flujo, IVA y Retenciones) completos sin hojas de cálculo paralelas
- [ ] **Revisión humana antes de iniciar Fase 4**

---

## Fase 4 — Multi-RFC (Múltiples Razones Sociales) y Consolidación de Grupo

### Task 28: Migración aditiva `legal_entities` + backfill seguro de `legal_entity_id` y bandera intercompañía

**Description:** Crea la tabla `legal_entities` en migración `0210`, hace backfill automático de 1 entidad default por cada `company` existente (desde `companies.tax_id` y `companies.name`), agrega `legal_entity_id` (nullable con backfill al default y FK compuesta) en `branches`, `company_bank_accounts`, `accounting_journals`, `accounting_openings` y `accounting_period_closes`, agrega `is_intercompany_elimination` en `accounting_journals`, y migra los índices únicos de aperturas y cierres para permitir 1 por `(company_id, legal_entity_id)`.

**Acceptance criteria:**
- [ ] Migración `0210_legal_entities_multi_rfc.sql` es 100% aditiva y segura con datos en producción: toda fila existente queda ligada a la entidad default de su `company_id` sin pérdida de datos.
- [ ] `legal_entities` incluye RLS por `company_id`, índice único `(company_id, rfc)` (cuando `rfc` no es placeholder) e índice único parcial `(company_id) WHERE is_default = true`.
- [ ] Los índices únicos `accounting_openings_company_unique`, `accounting_period_closes_version_unique` y `accounting_period_closes_active_unique` pasan a incluir `legal_entity_id`.

**Verification:**
- [ ] Tests pass: `pnpm run test:integration tests/integration/accounting-legal-entities-migration.test.ts` (o prueba SQL equivalente contra Postgres aislado)
- [ ] Lint check: `pnpm exec eslint lib/db/schema/core.ts lib/db/schema/treasury.ts lib/db/schema/accounting.ts`
- [ ] Manual check: revisar el SQL generado línea por línea confirmando ausencia de `DROP COLUMN` o truncados.

**Dependencies:** Fase 3 completa

**Files likely touched:**
- `drizzle/0210_legal_entities_multi_rfc.sql`
- `lib/db/schema/core.ts`
- `lib/db/schema/treasury.ts`
- `lib/db/schema/accounting.ts`
- `tests/integration/accounting-legal-entities-migration.test.ts`

**Estimated scope:** Medium (5 files)

---

### Task 29: Servicio CRUD de Entidades Legales (`legal-entity-service.ts`) y API

**Description:** Implementa `legal-entity-service.ts` para crear, editar y listar razones sociales del grupo (`legal_entities`), asignar `legalEntityId` a sucursales (`branches`) y cuentas bancarias (`company_bank_accounts`), y exponer helpers transaccionales `resolveLegalEntityForBranchIn` y `resolveDefaultLegalEntityIn`, junto con los endpoints `/api/finance/accounting/legal-entities`.

**Acceptance criteria:**
- [ ] Valida formato de RFC mexicano (persona moral 12 chars / física 13 chars), clave de régimen fiscal SAT (3 dígitos) y código postal (5 dígitos).
- [ ] Garantiza que cada empresa conserva siempre exactamente 1 entidad default activa y rechaza cruzar `legalEntityId` entre tenants distintos.
- [ ] Permite reasignar `branches.legalEntityId` y `company_bank_accounts.legalEntityId` sin alterar pólizas `POSTED` históricas.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/accounting-legal-entities.test.ts`
- [ ] Lint check: `pnpm exec eslint lib/services/accounting/legal-entity-service.ts app/api/finance/accounting/legal-entities/route.ts app/api/finance/accounting/legal-entities/[id]/route.ts`
- [ ] Manual check: crear una segunda razón social (ej. CEDIS S.A. de C.V.) y asignarle la sucursal tipo `CEDIS`.

**Dependencies:** Task 28

**Files likely touched:**
- `lib/services/accounting/legal-entity-service.ts`
- `app/api/finance/accounting/legal-entities/route.ts`
- `app/api/finance/accounting/legal-entities/[id]/route.ts`
- `lib/services/__tests__/accounting-legal-entities.test.ts`

**Estimated scope:** Medium (4 files)

---

### Task 30: Soporte Multi-RFC en `journal-service`, `opening-service` y `close-service`

**Description:** Extiende la captura de pólizas manuales (`journal-service.ts`), apertura contable (`opening-service.ts`) y cierres mensuales/anuales (`close-service.ts`) para operar por `legalEntityId`, derivando la razón social desde `branchId` cuando corresponda, rechazando inconsistencias sucursal↔RFC, y habilitando el campo `isIntercompanyElimination` en pólizas manuales.

**Acceptance criteria:**
- [ ] `createJournalDraft` / `updateJournalDraft` derivan `legalEntityId` desde `branchId` (o default de la empresa si es corporativo), rechazan con HTTP 409 si `branchId` pertenece a otro RFC, y persisten `isIntercompanyElimination`.
- [ ] Dos razones sociales de la misma empresa pueden publicar su propia póliza de apertura (`accounting_openings`), sus cierres mensuales (`accounting_period_closes`) y su cierre anual (`ANNUAL_CLOSE`) de forma independiente.
- [ ] Una empresa con 1 sola razón social continúa funcionando sin necesidad de enviar `legalEntityId` explícito (default automático).

**Verification:**
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/accounting-multi-rfc-core.test.ts`
- [ ] Lint check: `pnpm exec eslint lib/services/accounting/journal-service.ts lib/services/accounting/opening-service.ts lib/services/accounting/close-service.ts`
- [ ] Manual check: abrir 2 RFCs en la misma empresa y cerrar un mes en RFC A dejando abierto RFC B.

**Dependencies:** Task 29

**Files likely touched:**
- `lib/services/accounting/journal-service.ts`
- `lib/services/accounting/opening-service.ts`
- `lib/services/accounting/close-service.ts`
- `lib/services/__tests__/accounting-multi-rfc-core.test.ts`

**Estimated scope:** Medium (4 files)

---

### Task 31: Propagación de `legalEntityId` en adaptadores (Ventas, Liquidaciones, Gastos y Caja Chica)

**Description:** Estampa `legalEntityId` (resuelto desde la sucursal mediante `resolveLegalEntityForBranchIn`) al crear pólizas en `sales-adapter.ts`, `settlement-adapter.ts`, `expense-adapter.ts` y `petty-cash-adapter.ts`, validando que la cuenta bancaria del pago/depósito pertenezca a la misma razón social (o emitiendo bloqueo claro si hay cruce de RFC).

**Acceptance criteria:**
- [ ] Toda póliza generada por ventas, devoluciones, liquidaciones, gastos, pagos de gastos y caja chica registra `legalEntityId` consistente con `branchId`.
- [ ] Las verificaciones de periodo cerrado y apertura respetan el `legalEntityId` de la operación.
- [ ] Si un banco pertenece a un RFC distinto al de la sucursal del gasto/liquidación, el hecho queda `PENDING` con motivo explícito en lugar de mezclar contabilidades fiscales.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/accounting-multi-rfc-adapters-a.test.ts`
- [ ] Lint check: `pnpm exec eslint lib/services/accounting/sales-adapter.ts lib/services/accounting/settlement-adapter.ts lib/services/accounting/expense-adapter.ts lib/services/accounting/petty-cash-adapter.ts`
- [ ] Manual check: verificar que ventas de Sucursal A (RFC 1) y Sucursal B (RFC 2) se estampan con su respectivo `legalEntityId`.

**Dependencies:** Task 30

**Files likely touched:**
- `lib/services/accounting/sales-adapter.ts`
- `lib/services/accounting/settlement-adapter.ts`
- `lib/services/accounting/expense-adapter.ts`
- `lib/services/accounting/petty-cash-adapter.ts`
- `lib/services/__tests__/accounting-multi-rfc-adapters-a.test.ts`

**Estimated scope:** Medium (5 files)

---

### Task 32: Propagación de `legalEntityId` en adaptadores (Compras, OS, Nómina, Inventario y Carga Patronal)

**Description:** Estampa `legalEntityId` al crear pólizas en `purchase-adapter.ts`, `service-order-adapter.ts`, `payroll-adapter.ts`, `inventory-adapter.ts` y `employer-tax-adapter.ts` (y `depreciation-service.ts` si se agrupa por sucursal/RFC; las depreciaciones heredan el `legalEntityId` de `branchId`).

**Acceptance criteria:**
- [ ] Compras, OS, nómina, inventario y carga patronal estampan `legalEntityId` desde `branchId` (o entidad default para recibos corporativos sin sucursal).
- [ ] Compras y transferencias de inventario entre CEDIS (RFC 1) y Sucursal (RFC 2) no mezclan saldos de `IN_TRANSIT` ni `PAYABLE` entre RFCs en la vista fiscal.
- [ ] Todas las pruebas existentes de estos adaptadores siguen en verde.

**Verification:**
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/accounting-multi-rfc-adapters-b.test.ts lib/services/__tests__/service-order-accounting.test.ts`
- [ ] Lint check: `pnpm exec eslint lib/services/accounting/purchase-adapter.ts lib/services/accounting/service-order-adapter.ts lib/services/accounting/payroll-adapter.ts lib/services/accounting/inventory-adapter.ts lib/services/accounting/employer-tax-adapter.ts`
- [ ] Manual check: confirmar que ninguna póliza nueva queda con `legal_entity_id IS NULL`.

**Dependencies:** Task 30

**Files likely touched:**
- `lib/services/accounting/purchase-adapter.ts`
- `lib/services/accounting/service-order-adapter.ts`
- `lib/services/accounting/payroll-adapter.ts`
- `lib/services/accounting/inventory-adapter.ts`
- `lib/services/accounting/employer-tax-adapter.ts`

**Estimated scope:** Medium (5 files) *(Tests nuevos en archivo separado `accounting-multi-rfc-adapters-b.test.ts` o cubiertos en verificación de Task 33).*

---

### Checkpoint 4A: After Tasks 28–32
- [ ] Migración `0210`, CRUD de RFCs y propagación de `legalEntityId` en todos los adaptadores pasan tests en verde
- [ ] `pnpm exec tsc --noEmit` y `pnpm run lint` limpios
- [ ] Comprobado que ninguna póliza nueva nace sin `legalEntityId`

---

### Task 33: Vista Fiscal por RFC y Vista Consolidada con eliminaciones intercompañía en reportes

**Description:** Actualiza `report-service.ts`, `cash-flow-service.ts`, `tax-determination-service.ts` y sus API routes (`reports/route.ts`, `cash-flow/route.ts`) para soportar `legalEntityId` y `viewMode: "FISCAL" | "CONSOLIDATED"`: la vista fiscal aísla estrictamente un RFC (manteniendo su contabilidad individual intacta) y la vista consolidada suma todas las razones sociales excluyendo las pólizas marcadas con `isIntercompanyElimination = true`.

**Acceptance criteria:**
- [ ] En `viewMode: "FISCAL"` se filtra estrictamente `j.legal_entity_id = legalEntityId` y se incluyen todas las pólizas `POSTED` de ese RFC (incluidas ventas/gastos hacia otro RFC del grupo).
- [ ] En `viewMode: "CONSOLIDATED"` se suman todos los RFCs del `companyId` y se excluyen las pólizas con `j.is_intercompany_elimination = true`, manteniendo balance exacto en Balance General y Flujo de Efectivo.
- [ ] La determinación fiscal (`tax-determination-service.ts`) exige siempre una sola razón social en empresas multi-RFC (el IVA se declara por RFC ante el SAT, nunca consolidado).

**Verification:**
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/accounting-multi-rfc-consolidation.test.ts`
- [ ] Lint check: `pnpm exec eslint lib/services/accounting/report-service.ts lib/services/accounting/cash-flow-service.ts lib/services/accounting/tax-determination-service.ts app/api/finance/accounting/reports/route.ts app/api/finance/accounting/cash-flow/route.ts`
- [ ] Manual check: verificar con 2 RFCs + 1 póliza intercompañía (venta CEDIS→Sucursal) que cada RFC ve su operación y el consolidado la elimina limpiamente.

**Dependencies:** Task 31, Task 32

**Files likely touched:**
- `lib/services/accounting/report-service.ts`
- `lib/services/accounting/cash-flow-service.ts`
- `lib/services/accounting/tax-determination-service.ts`
- `app/api/finance/accounting/reports/route.ts`
- `lib/services/__tests__/accounting-multi-rfc-consolidation.test.ts`

**Estimated scope:** Medium (5 files)

---

### Task 34: Aislamiento estricto por RFC en exportaciones SAT Anexo 24 y CONTPAQi/COI

**Description:** Actualiza `export-service.ts` y `app/api/finance/accounting/export/route.ts` para aceptar `legalEntityId`, usar `legal_entities.rfc` y `legal_entities.razonSocial` en los encabezados y XML Anexo 24, y **bloquear explícitamente** cualquier exportación SAT/CONTPAQi/COI sin `legalEntityId` cuando la empresa tenga >1 razón social activa.

**Acceptance criteria:**
- [ ] Para `sat_catalogo_xml`, `sat_balanza_xml`, `contpaqi_txt` y `coi_csv`: si la empresa tiene >1 `legal_entities` activas y no se envía `legalEntityId`, responde HTTP 400 ("Selecciona una razón social para exportar archivos fiscales").
- [ ] El XML Anexo 24 usa estrictamente el `rfc` de `legal_entities` y únicamente pólizas/saldos de ese `legalEntityId` (cero mezcla entre RFCs).
- [ ] Los formatos gerenciales (`csv`, `pdf`) soportan tanto exportación por RFC como consolidada (con `scopeLabel` explícito).

**Verification:**
- [ ] Tests pass: `pnpm run test:unit lib/services/__tests__/accounting-export-multi-rfc.test.ts`
- [ ] Lint check: `pnpm exec eslint lib/services/accounting/export-service.ts app/api/finance/accounting/export/route.ts`
- [ ] Manual check: intentar descargar `sat_balanza_xml` sin `legalEntityId` en empresa con 2 RFCs y confirmar bloqueo 400; seleccionar RFC 1 y confirmar aislamiento total.

**Dependencies:** Task 10, Task 30

**Files likely touched:**
- `lib/services/accounting/export-service.ts`
- `app/api/finance/accounting/export/route.ts`
- `lib/services/__tests__/accounting-export-multi-rfc.test.ts`

**Estimated scope:** Small (3 files)

---

### Task 35: UI de Razones Sociales, selector Fiscal/Consolidado y marca intercompañía

**Description:** Crea `components/finance/accounting-legal-entities.tsx` para administrar razones sociales y asignar sucursales/bancos desde `accounting-preparation.tsx`; agrega selector de razón social y alternador **Vista Fiscal (por RFC)** vs **Consolidado de Marca** en `accounting-statements.tsx` y `accounting-export.tsx`, y casilla *"Póliza intercompañía (excluir del consolidado)"* en `accounting-journal-editor.tsx`.

**Acceptance criteria:**
- [ ] En Preparar contabilidad, empresas con 1 RFC ven configuración compacta sin fricción y pueden dar de alta razones sociales adicionales y mapear sucursales/bancos.
- [ ] En Estados Financieros y Exportar, cuando existen ≥2 RFCs, se muestra selector de RFC y toggle Fiscal/Consolidado; en pestaña "IVA y Retenciones" y formatos SAT XML siempre se exige seleccionar 1 RFC concreto.
- [ ] En el editor de pólizas manuales (`accounting-journal-editor.tsx`) se puede elegir RFC y marcar `isIntercompanyElimination`.

**Verification:**
- [ ] Lint check: `pnpm exec eslint components/finance/accounting-legal-entities.tsx components/finance/accounting-preparation.tsx components/finance/accounting-statements.tsx components/finance/accounting-export.tsx components/finance/accounting-journal-editor.tsx`
- [ ] Type check: `pnpm exec tsc --noEmit`
- [ ] Manual check: alternar entre RFC 1, RFC 2 y Consolidado en navegador comprobando actualización de Balanza, Resultados, Balance, Flujo y Exportación.

**Dependencies:** Task 29, Task 33, Task 34

**Files likely touched:**
- `components/finance/accounting-legal-entities.tsx`
- `components/finance/accounting-preparation.tsx`
- `components/finance/accounting-statements.tsx`
- `components/finance/accounting-export.tsx`
- `components/finance/accounting-journal-editor.tsx`

**Estimated scope:** Medium (5 files)

---

### Checkpoint Fase 4 y Cierre Final (After Tasks 33–35)
- [ ] Suite completa unitaria (`pnpm run test:unit`) e integración (`pnpm run test:integration`) pasan en verde
- [ ] `pnpm run lint` y `pnpm run build` limpios sin errores ni warnings bloqueantes
- [ ] Verificación de aislamiento Multi-RFC: XML SAT jamás mezcla RFCs; eliminaciones intercompañía cuadran en Consolidado sin alterar vista fiscal
- [ ] **Piloto en modo `COMPARISON`:** 1 cierre mensual completo comparado peso por peso (Balanza + Determinación de IVA) contra despacho externo del cliente piloto antes de activar `ACTIVE`

---

## Parallelization Opportunities

| Ventana | Tareas seguras en paralelo | Notas de coordinación |
|---|---|---|
| Fase 1 (inicio) | **Task 2 + Task 3 + Task 4** (tras Task 1) y **Task 7** en paralelo desde el día 1 | Task 1 y Task 7 tienen migraciones independientes (`0203` y `0204`); coordinar numeración antes de merge |
| Fase 2 (núcleo) | **Rama Ventas (Tasks 11→13)** ∥ **Rama IVA Acreditable (Tasks 14→16)** ∥ **Task 17** | Sincronizan en Task 18 y Task 19; `0205` y `0206` deben aplicarse en orden |
| Fase 3 | **Rama Nómina (Tasks 21→23)** ∥ **Rama Activos/Depreciación (Tasks 24→25)** ∥ **Rama Cierre Anual (Task 26)** | Son tres subsistemas independientes que solo convergen en `accounting_events_source_check` (`0207`) y `period-close-dialog.tsx` (Task 27) |
| Fase 4 | **Task 31** ∥ **Task 32** (tras Task 30), y **Task 33** ∥ **Task 34** | Task 28 (`0210`) y Task 29–30 deben ejecutarse estrictamente en serie |

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| **Incompatibilidad con empresas ya en piloto/producción** (reglas con roles legados `SALES_TAX`, `RECOVERABLE_TAX`, `PAYROLL_DEDUCTIONS`) | High | Fallback explícito en todos los adaptadores + pruebas unitarias dedicadas para empresas legadas en cada fase; nuevas reglas solo se aplican por `effectiveFrom`. |
| **Descuadre de centavos en IVA de pagos parciales o liquidaciones TPV** | High | Aritmética `BigInt` con prorrateo acumulado (`tax-reclassification.ts`, patrón `proratedMovementValue`) + tests de propiedades con divisiones en tercios/séptimos. |
| **Liquidaciones TPV/delivery sin relación 1:1 con un solo corte** (¿cómo determinar la proporción exacta de IVA 16% vs 0%/Exento/Propinas en `settlement-adapter.ts`?) | High | Documentar política explícita en Task 13 (ver Pregunta Abierta #1) y acotar la reclasificación al saldo disponible de `SALES_TAX_PENDING` para nunca crear saldo negativo silencioso. |
| **Modificación de CHECK constraints en Postgres (`accounting_sales_amounts_check`, `accounting_events_source_check`, índices únicos de cierres)** | High | Cada migración valida compatibilidad con filas existentes antes de recrear constraints; verificación obligatoria en integración con Postgres real. |
| **Eliminación intercompañía a nivel póliza completa (`isIntercompanyElimination`)** | Med | Funciona limpio para facturas/pólizas 100% intercompañía (CEDIS→Sucursal, management fee); alertar en UI que solo se marquen pólizas íntegramente intercompañía (pólizas mixtas requieren póliza de eliminación dedicada). |
| **Cambio de `CFDIParserService` rompe tests de caracterización** | Med | Aislar extracción de impuestos/retenciones en `lib/services/cfdi-tax-extractor.ts` sin alterar el contrato existente de `CFDIParserService.parse`. |

## Open Questions

Todas las decisiones iniciales quedaron cerradas y registradas en **Architecture Decisions §8** el 2026-12-14. Cualquier duda nueva durante la ejecución se anotará aquí antes de modificar alcance.
