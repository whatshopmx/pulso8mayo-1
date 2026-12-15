# Checklist: Contabilidad Mexicana (SAT / NIF / HORECA)

Plan detallado: [plan.md](plan.md)
Plan previo preservado (2026-12-09): [plan-reconciliacion-consolidado-2026-12-09.md](plan-reconciliacion-consolidado-2026-12-09.md) · [todo-reconciliacion-consolidado-2026-12-09.md](todo-reconciliacion-consolidado-2026-12-09.md)

## Fase 1 — Adopción Rápida, Código Agrupador SAT y Entregables para Despacho

- [x] **Task 1 (M):** Migración `0203` (`sat_group_code`, `cash_flow_role`), esquema Drizzle y CRUD en `account-service.ts` *(dep: Ninguna)*
- [x] **Task 2 (S):** Clasificación explícita por `cashFlowRole` y alertas de cuentas legadas en `cash-flow-service.ts` + UI *(dep: Task 1)*
- [x] **Task 3 (S):** Captura y edición de `satGroupCode` y `cashFlowRole` en `accounting-preparation.tsx` *(dep: Task 1)*
- [x] **Checkpoint 1A:** Tests unitarios Tasks 1–2 en verde, `tsc --noEmit` y `eslint` limpios, revisión humana
- [x] **Task 4 (S):** Plantilla pura HORECA México (`horeca-mx-nif.ts`, ~65–80 cuentas NIF/SAT + 17 reglas) *(dep: Task 1)*
- [x] **Task 5 (M):** Servicio idempotente `template-service.ts` y endpoint `POST /api/finance/accounting/templates/apply` (`dryRun` + `merge`) *(dep: Task 4)*
- [x] **Task 6 (S):** Diálogo editable de vista previa y confirmación de plantilla en `accounting-preparation.tsx` *(dep: Task 5)*
- [x] **Checkpoint 1B:** Tests de plantilla/idempotencia en verde, flujo preview → confirmación validado
- [x] **Task 7 (M):** Migración `0204` (`accounting_journal_cfdis` N:M + RLS) y helper `journal-cfdi-service.ts` *(dep: Ninguna)*
- [x] **Task 8 (M):** Población automática de `accounting_journal_cfdis` en compras, gastos, OS y nómina *(dep: Task 7)*
- [x] **Task 9 (S):** Generadores puros CONTPAQi TXT, Aspel COI CSV y XML SAT Anexo 24 v1.3 (`mexican-export-formatters.ts`) *(dep: Task 1, Task 7)*
- [x] **Task 10 (M):** Enriquecimiento CSV (`CodigoSAT`, `CfdiUUID`), nuevos formatos en `export-service.ts`, API y selector en `accounting-export.tsx` *(dep: Task 8, Task 9)*
- [x] **Checkpoint Fase 1:** Suite unitaria Fase 1 verde, `pnpm run lint` y `pnpm run build` limpios, revisión humana antes de Fase 2

## Fase 2 — Motor Fiscal Mexicano: IVA por Flujo de Efectivo, IEPS y Retenciones

- [x] **Task 11 (M):** Migración `0205` (tasas 0%/Exento e IEPS en `accounting_sales_documents`) y contrato de ventas con IVA cobrado/pendiente (`sales-contract.ts`) *(dep: Fase 1)*
- [x] **Task 12 (S):** Adaptador de ventas (`sales-adapter.ts`) con fallback de roles legados y soporte de devoluciones *(dep: Task 11)*
- [x] **Task 13 (S):** Reclasificación automática de IVA trasladado y `RECOVERABLE_TAX_PAID` en `settlement-adapter.ts` *(dep: Task 12)*
- [x] **Checkpoint 2A:** Tests de ventas mixtas y liquidaciones en verde, retrocompatibilidad con `SALES_TAX` verificada
- [x] **Task 14 (S):** Utilidad pura de prorrateo acumulado de IVA en pagos parciales (`tax-reclassification.ts`) *(dep: Ninguna)*
- [x] **Task 15 (M):** IVA por acreditar → acreditable en Compras (`purchase-adapter.ts`) y directo en Caja Chica (`petty-cash-adapter.ts`) *(dep: Task 14)*
- [x] **Task 16 (S):** IVA por acreditar → acreditable en Gastos Operativos (`expense-adapter.ts`) y OS (`service-order-adapter.ts`) *(dep: Task 14)*
- [x] **Checkpoint 2B:** Tests de pagos parciales cuadran IVA al último centavo, `tsc` y `eslint` limpios
- [x] **Task 17 (M):** Migración `0206` (retenciones ISR/IVA e IEPS en gastos/OS/invoices) y extractor `cfdi-tax-extractor.ts` *(dep: Ninguna)*
- [x] **Task 18 (M):** Contabilización de retenciones ISR/IVA e IEPS en gastos/OS + exposición en `accounting-guided-rules.tsx` y plantilla *(dep: Task 4, Task 16, Task 17)*
- [x] **Task 19 (S):** Servicio `tax-determination-service.ts` y endpoint `/api/finance/accounting/tax-summary` *(dep: Tasks 13, 15, 16, 18)*
- [x] **Task 20 (S):** Pestaña "IVA y Retenciones" (`accounting-tax-summary.tsx`) en `accounting-statements.tsx` *(dep: Task 19)*
- [x] **Checkpoint Fase 2:** Suite Fase 2 verde, `pnpm run lint` y `pnpm run build` limpios, comparativa de IVA en modo `COMPARISON`, revisión humana antes de Fase 3

## Fase 3 — Nómina Mexicana Completa, Depreciaciones y Cierre Anual

- [x] **Task 21 (M):** Desglose granular de deducciones (ISR/IMSS/INFONAVIT/Otros) en `payroll-contract.ts`, snapshot de tesorería y `payroll-adapter.ts` *(dep: Fase 2)*
- [x] **Task 22 (M):** Migración `0207` (`accounting_employer_tax_facts` + `accounting_events_source_check`) y `employer-tax-adapter.ts` *(dep: Task 21)*
- [x] **Task 23 (M):** API `/api/finance/accounting/employer-taxes`, reglas guiadas y UI de Carga Social Patronal *(dep: Task 22)*
- [x] **Checkpoint 3A:** Tests de nómina completa y carga patronal SUA/IDSE/ISN en verde
- [x] **Task 24 (M):** Migración `0208` (`accounting_fixed_assets`, `accounting_depreciation_runs`) y `depreciation-service.ts` idempotente *(dep: Ninguna)*
- [x] **Task 25 (M):** API de activos fijos/depreciación, cron Inngest de borradores mensuales (`DRAFT`) y UI de catálogo de activos *(dep: Task 24)*
- [x] **Checkpoint 3B:** Tests de depreciación mensual/residual en verde, cron registrado en `lib/inngest/functions/index.ts`
- [x] **Task 26 (M):** Migración `0209` (`ANNUAL_CLOSE`) y `generateAnnualClosingJournal` en `close-service.ts` *(dep: Fase 2)*
- [x] **Task 27 (M):** Ajuste Balance General / Resultados post-cierre anual (`report-service.ts`), API `/annual-close`, asistente `annual-close-dialog.tsx` y acción de depreciación en `period-close-dialog.tsx` *(dep: Task 25, Task 26)*
- [x] **Checkpoint Fase 3:** Suite Fase 3 verde, `pnpm run lint` y `pnpm run build` limpios, estados financieros NIF completos, revisión humana antes de Fase 4

## Fase 4 — Multi-RFC (Múltiples Razones Sociales) y Consolidación de Grupo

- [x] **Task 28 (M):** Migración `0210` (`legal_entities`, backfill `legal_entity_id`, `is_intercompany_elimination` e índices únicos por RFC) *(dep: Fase 3)*
- [x] **Task 29 (M):** `legal-entity-service.ts` y API CRUD `/api/finance/accounting/legal-entities` *(dep: Task 28)*
- [x] **Task 30 (M):** Soporte Multi-RFC en `journal-service.ts`, `opening-service.ts` y `close-service.ts` *(dep: Task 29)*
- [x] **Task 31 (M):** Propagación de `legalEntityId` en adaptadores (ventas, liquidaciones, gastos, caja chica) *(dep: Task 30)*
- [x] **Task 32 (M):** Propagación de `legalEntityId` en adaptadores (compras, OS, nómina, inventario, carga patronal) *(dep: Task 30)*
- [x] **Checkpoint 4A:** Tests de migración, CRUD de RFCs y propagación en todos los adaptadores en verde
- [x] **Task 33 (M):** Vista Fiscal (por RFC) vs Vista Consolidada (excluyendo `isIntercompanyElimination`) en `report-service.ts`, `cash-flow-service.ts` y `tax-determination-service.ts` *(dep: Task 31, Task 32)*
- [x] **Task 34 (S):** Aislamiento estricto por RFC en `export-service.ts` (bloqueo 400 en XML SAT / CONTPAQi si multi-RFC sin `legalEntityId`) *(dep: Task 10, Task 30)*
- [x] **Task 35 (M):** UI de Razones Sociales, selector Fiscal/Consolidado y casilla intercompañía en editor de pólizas *(dep: Tasks 29, 33, 34)*
- [x] **Checkpoint Fase 4 y Cierre Final:** Suite unitaria + lint + type-check + build en verde *(pendiente únicamente validación piloto de 1 mes en `COMPARISON` con cliente piloto real antes de activar `ACTIVE`)*
