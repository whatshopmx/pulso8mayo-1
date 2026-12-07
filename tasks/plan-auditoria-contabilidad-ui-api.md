# Plan Detallado: Remediación y Completitud de las 3 Pantallas Contables

**Alcance:**
1. `/dashboard/finance/results/accounting` — Balanza, Estado de Resultados Contable, Balance General, Auxiliar de Mayor, Flujo Realizado + Puente P&L→Caja y Exportación CSV/PDF.
2. `/dashboard/finance/control-interno/polizas` — Pólizas de partida doble, editor/borradores, reversas, trazabilidad y cola de hechos pendientes (outbox).
3. `/dashboard/finance/settings/accounting` — Preparación contable, catálogo de cuentas, 15 operaciones contables, pasarelas (`gateway-links`), apertura con renglones y gestión de modo (`DISABLED | COMPARISON | ACTIVE`).

**Origen:** Auditoría de código + verificación en vivo contra `https://pulso-horeca.netlify.app/` y Neon (`neondb`) del 2026-12-07.

---

## Fase 1 — Correcciones Críticas de Producción (Bugs Rotos y Determinismo)

### Task 1: Reparar exportación CSV y PDF (`HTTP 400` en 100% de descargas)
- **Problema:** `app/api/finance/accounting/export/route.ts` parsea `parsed` con `exportQuerySchema` (que incluye `format`) y pasa `parsed` completo a `exportCloseCsv(ctx, parsed)` y `exportClosePdf(ctx, parsed)`. Dentro de `buildCloseDossier` (`lib/services/accounting/export-service.ts`), `exportQuerySchema.omit({ format: true }).parse(input)` en modo `.strict()` rechaza la clave `format` y responde `400 Unrecognized key: "format"`.
- **Archivos:**
  - `app/api/finance/accounting/export/route.ts`: destructurar `const { format, ...dossierInput } = parsed;` y pasar `dossierInput` a `exportClosePdf` / `exportCloseCsv`.
  - `tests/unit/finance/accounting-export-http.test.ts` (nuevo): probar `GET /api/finance/accounting/export?year=2026&month=12&format=csv` y `format=pdf` devolviendo `200`, `Content-Type` correcto, `Content-Disposition` y `Cache-Control: private, no-store` (sin `Unrecognized key: "format"`).
- **Verificación:** unit test HTTP en verde + descarga real CSV y PDF con estado `200`.

### Task 2: Determinismo en `resolveRuleIn` y limpieza de reglas duplicadas/obsoletas
- **Problema:**
  - En `lib/services/accounting/mapping-service.ts`, `resolveRuleIn` ordena solo por `effectiveFrom DESC, version DESC LIMIT 1` sin desempate ni preferencia por reglas activas cuando coexisten dos códigos distintos para el mismo `(eventType, effectiveFrom, version)`.
  - En Neon coexisten activas `DEMO_DAILY_SALES_CUT` (rol roto `CASH_ASSET`) y `DEMO_SALE_RECOGNIZED_V2` (`CASH`) sobre `SALE_RECOGNIZED`; lo mismo para `DEMO_PETTY_CASH_EXPENSE` vs `DEMO_PETTY_CASH_EXPENSE_V2`, además de 4 reglas con `eventType` inexistente (`GATEWAY_SETTLED`, `PAYROLL_APPROVED`, `RECEIVING_ACCRUED`, `SUPPLIER_INVOICE_MATCHED`).
- **Archivos:**
  - `lib/services/accounting/mapping-service.ts`:
    - En `resolveRuleIn`, agregar desempate determinista `desc(accountingRules.effectiveFrom), desc(accountingRules.version), desc(accountingRules.createdAt), desc(accountingRules.id)`.
    - Al filtrar para resolución, ignorar reglas retiradas solo cuando exista otra regla activa con igual o posterior `effectiveFrom` (conservando el comportamiento donde retirar explícitamente la única regla vigente bloquea con `RULE_RETIRED`).
  - `scripts/seed-18-finance.ts`:
    - Antes de insertar/reusar `DEMO_RULES`, desactivar (`active = false`, `updatedAt = now`) los códigos legados conocidos (`DEMO_DAILY_SALES_CUT`, `DEMO_PETTY_CASH_EXPENSE`, `DEMO_GATEWAY_SETTLEMENT`, `DEMO_PAYROLL_APPROVED`, `DEMO_RECEIVING_ACCRUED`, `DEMO_SUPPLIER_INVOICE_MATCHED`) cuando existan en la empresa demo.
  - `lib/services/__tests__/accounting-rule-resolution.test.ts` (nuevo): validar orden determinista y prioridad ante reglas legadas desactivadas.
- **Verificación:** tests unitarios + `pnpm seed:18 -- --reset` dejando 1 sola regla activa por `eventType` en Neon.

### Task 3: Unificar el gate de habilitación contable (`mode` en BD ↔ `ACCOUNTING_REVIEW_ENABLED`)
- **Problema:** `FinanceSubnav` lee `accounting_company_settings.mode` vía `/api/finance/accounting/mode`, mientras `journalPrincipal()` solo revisa `process.env.ACCOUNTING_REVIEW_ENABLED !== "1"`. Resultado: menús visibles que devuelven `503` cuando falta la env var, o endpoints accesibles directamente cuando `mode === "DISABLED"`.
- **Archivos:**
  - `app/api/finance/accounting/mode/route.ts`: devolver `{ mode, reviewEnabled, postingEnabled, envReviewEnabled, envPostingEnabled }` y un booleano consolidado `uiVisible: (mode === "COMPARISON" || mode === "ACTIVE") && envReviewEnabled` (manteniendo `mode` por compatibilidad).
  - `components/finance/finance-subnav.tsx`: usar `Boolean(json?.data?.uiVisible ?? (mode === "COMPARISON" || mode === "ACTIVE"))` para no mostrar pestañas que responderán `503`.
  - `lib/services/accounting/journal-http.ts`:
    - Mantener `if (process.env.ACCOUNTING_REVIEW_ENABLED !== "1") throw new ApiError(..., 503)` intacto (preserva 100% compatibilidad con `tests/unit/finance/accounting-http.test.ts`).
    - Agregar opción `{ allowDisabledMode?: boolean }` a `journalPrincipal` (por defecto `false`, pero `true` en `/preparation`, `/settings`, `/openings`, `/accounts`, `/gateway-links`, `/mode` para que una empresa pueda preparar su contabilidad ANTES de activar `COMPARISON`). Cuando `!allowDisabledMode` y `db.select` existe (en runtime real), verificar si `accounting_company_settings` tiene `mode === "DISABLED"` explícito y devolver `409` con mensaje claro apuntando a `/dashboard/finance/settings/accounting`.
- **Verificación:** `tests/unit/finance/accounting-http.test.ts` + tests nuevos para ambos escenarios (`DISABLED` bloquea reportes/pólizas pero permite preparación).

### Task 4: Blindar reversa manual de Órdenes de Servicio + alinear botones en UI
- **Problema:**
  - `lib/services/accounting/journal-service.ts` bloquea reversa manual para ventas, compras, inventario, nómina y caja chica, pero omitió `SERVICE_ORDER` y `SERVICE_ORDER_PAYMENT`.
  - `components/finance/accounting-journals.tsx` sigue mostrando `"Revertir póliza"` y `"Corregir con reemplazo"` en pólizas con origen operativo bloqueado, causando errores `409` evitables.
- **Archivos:**
  - `lib/services/accounting/journal-service.ts`: agregar guard para `["SERVICE_ORDER", "SERVICE_ORDER_PAYMENT"]` y exportar/retornar `canReverseManually: boolean` + `reverseBlockReason: string | null` en `getJournal` (o helper compartido `getManualReversalBlockReason(sourceType)`).
  - `components/finance/accounting-journals.tsx` y `components/finance/accounting-types.ts`: ocultar/deshabilitar `"Revertir póliza"` y `"Corregir con reemplazo"` cuando `reverseBlockReason` exista y mostrar la explicación clara al usuario.
- **Verificación:** tests de contrato en `service-order-accounting.test.ts` + unit test de `getManualReversalBlockReason`.

---

## Fase 2 — Completitud de `/dashboard/finance/results/accounting`

### Task 5: Montar Flujo Realizado + Puente P&L Operativo→Contable→Caja y sincronizar `useBranch()` + `AccountingExport`
- **Problema:**
  - `components/finance/accounting-cash-flow.tsx` está huérfano (nunca montado), aunque `/api/finance/accounting/cash-flow` funciona en vivo.
  - `app/dashboard/finance/results/accounting/page.tsx` no usa `useBranch()`, `<AccountingExport />` no recibe `branchId`, y `<AccountingStatements />` mantiene un selector de sucursal desconectado del header global y del exportador.
  - `lib/services/accounting/pnl-bridge-service.ts` omite `serviceOrders` y `pettyCash` en las líneas `ESTIMACION`.
  - `currentMonthBounds()` en `accounting-statements.tsx` y `accounting-cash-flow.tsx` usa UTC en vez de `America/Mexico_City`.
- **Archivos:**
  - `components/finance/accounting-types.ts`: agregar `ledgerCurrentMonthBounds()` usando `America/Mexico_City` (coherente con `ledgerToday()`).
  - `app/dashboard/finance/results/accounting/page.tsx`: convertir a cliente ligero con `useBranch()` (igual que `/polizas`) o envolver en `AccountingResultsShell` para compartir `selectedBranchId` entre `<AccountingStatements />`, `<AccountingCashFlow />` y `<AccountingExport branchId={effectiveBranchId} />`.
  - `components/finance/accounting-statements.tsx`:
    - Agregar 4ta pestaña: **"Flujo Realizado y Puente P&L"** montando `<AccountingCashFlow />` sincronizado con las mismas fechas (`fromDate`/`toDate`) y `branchId` seleccionados (o recibiéndolos como props controladas).
    - Manejar errores en `openLedger()` con estado `ledgerError` visible (sin tragar fallos silenciosamente).
    - Convertir el folio `#N` del auxiliar de mayor en `<Link href={`/dashboard/finance/control-interno/polizas?journalId=${e.journalId}`}>#{e.journalNumber}</Link>`.
    - Usar `ledgerCurrentMonthBounds()`.
  - `components/finance/accounting-cash-flow.tsx`: aceptar props opcionales `fromDate`/`toDate`/`branchId` controlados (manteniendo fallback propio) y usar `ledgerCurrentMonthBounds()`.
  - `lib/services/accounting/pnl-bridge-service.ts`: agregar `serviceOrders` y `pettyCash` a la lista `candidates` cuando existan en `BranchPnL`.
- **Verificación:** tests de `ledgerCurrentMonthBounds` + verificación de puente P&L con OS/caja chica + `tsc` limpio.

---

## Fase 3 — Completitud de `/dashboard/finance/control-interno/polizas`

### Task 6: Visibilidad y reintento de Hechos Contables Pendientes (Outbox)
- **Problema:** Existe un evento atascado en vivo (`INVOICE_PAYMENT / INVOICE_PAID`) en `GET /api/finance/accounting/pending`, y `POST /api/finance/accounting/pending` permite reintentarlo, pero ninguna pantalla lo muestra.
- **Archivos:**
  - `components/finance/accounting-pending-panel.tsx` (nuevo): componente con contador/badge de pendientes, tabla (origen legible, fecha contable, sucursal, intentos, último error, antigüedad), botón **"Reintentar"** (solo si `capabilities.publish`) que invoca `POST /api/finance/accounting/pending` y refresca la lista de pólizas al resolverse.
  - `components/finance/accounting-journals.tsx`: integrar pestañas o sección superior colapsable con badge de alerta cuando `pendingTotal > 0` ("Pólizas" | "Hechos pendientes (N)").
- **Verificación:** unit test del contrato de consulta/reintento + validación en UI.

### Task 7: Filtros, borrado de borradores manuales, centros de costo y trazabilidad legible
- **Problema:**
  - No se puede filtrar por rango de fechas, texto/folio ni `sourceType`.
  - No existe `DELETE` HTTP ni botón en UI para descartar borradores manuales (`deleteDraft` ya existe en `journal-service.ts`).
  - El detalle muestra UUIDs crudos (`Actor u0000001-...`, `OPERATING_EXPENSE · <uuid>`) sin nombre de usuario ni enlace al documento origen.
  - `ADMIN` no ve mensaje explicativo de por qué no puede publicar (requiere `OWNER`/`SUPER_ADMIN`).
  - `AccountingJournalEditor` no permite elegir centro de costo por renglón y `/polizas` no soporta `?journalId=<uuid>` para abrir directo desde el auxiliar de mayor.
- **Archivos:**
  - `lib/services/accounting/journal-http.ts` & `lib/services/accounting/journal-service.ts`:
    - Extender `journalQuerySchema` y `listJournals` con `fromDate`, `toDate`, `sourceType`, `search` (ilike en `description` o coincidencia exacta con `number`), y retornar `totalCount` además de `hasMore`.
    - En `getJournal`, resolver `createdByName` y `postedByName` desde `users` (LEFT JOIN seguro) para mostrar nombres legibles en lugar de UUIDs crudos.
  - `app/api/finance/accounting/journals/[id]/route.ts`: agregar handler `DELETE` validando `journalPrincipal(req, "delete")` + `expectedVersion` y llamando `deleteDraft(ctx, id, { expectedVersion })`.
  - `components/finance/accounting-journals.tsx`:
    - Leer `?journalId=...` al montar (`useSearchParams`) para abrir automáticamente la póliza enlazada desde el Auxiliar de Mayor.
    - Agregar barra de filtros (`status`, `sourceType`, `fromDate`, `toDate`, búsqueda por folio/concepto) y mostrar conteo total.
    - Mostrar `createdByName`/`postedByName` (fallback seguro si falta), etiqueta humana de `sourceType` + enlace directo al módulo origen (Gastos, CxP, Ventas, OS, Nómina, Caja Chica).
    - Agregar botón **"Eliminar borrador"** en `DRAFT` manual cuando `capabilities.delete` es `true` (con confirmación explícita).
    - Mostrar aviso claro cuando un usuario tiene `capabilities.create` pero NO `capabilities.publish` (caso `ADMIN`).
  - `components/finance/accounting-journal-editor.tsx`: cargar centros de costo activos (desde `/api/cost-centers` o incluirlos en `/api/finance/accounting/accounts?includeCostCenters=1`) y agregar selector opcional de Centro de Costo por renglón.
- **Verificación:** ampliar `tests/unit/finance/accounting-http.test.ts` cubriendo `DELETE`, nuevos query params y nombres de actor.

---

## Fase 4 — Completitud de `/dashboard/finance/settings/accounting`

### Task 8: Exponer las 15 operaciones contables, gestión de pasarelas (`gateway-links`) y edición de cuentas
- **Problema:**
  - `accounting-guided-rules.tsx` solo expone 4 de 15 eventos contables.
  - `/api/finance/accounting/gateway-links` no tiene UI.
  - No existe forma de editar/desactivar una cuenta contable desde la UI aunque `updateAccount` existe en `account-service.ts`.
  - `SourceMapping` no resincroniza `selected` cuando `current` cambia tras recarga.
  - Copy obsoleto en `accounting-preparation.tsx` línea 91 ("Compras, inventarios, nómina y cierre contable integral tienen entregas pendientes").
- **Archivos:**
  - `components/finance/accounting-guided-rules.tsx`: ampliar `accountingOperations` agrupado por módulo (Gastos, Ventas y Liquidaciones, Compras y CxP, Órdenes de Servicio, Nómina, Caja Chica e Inventario) cubriendo los **15 `eventType`** con sus roles exactos y etiquetas en español.
  - `components/finance/accounting-preparation.tsx`:
    - Agregar sección **"Pasarelas y terminales (TPV / Apps)"** conectada a `GET`/`POST /api/finance/accounting/gateway-links`.
    - Agregar `useEffect(() => { setSelected(current?.id ?? ""); }, [current?.id]);` en `SourceMapping`.
    - Actualizar el banner de estado para reflejar el modo contable real (`DISABLED | COMPARISON | ACTIVE`) y eliminar el copy obsoleto.
    - Permitir activar/desactivar o renombrar cuentas existentes en la sección de catálogo.
  - `app/api/finance/accounting/preparation/route.ts`: soportar `action: "updateAccount"` llamando a `updateAccount(ctx, id, patch)` (reusando las mismas validaciones de `account-service.ts`).

### Task 9: Panel de Modo Contable (`DISABLED | COMPARISON | ACTIVE`) y Renglones en `OpeningSummary`
- **Problema:**
  - `activation-service.ts` tiene `getCompanyPilotStatus`, `activateCompanyPilot` y `disableCompanyPilot`, pero no hay ruta HTTP ni UI para activar/pausar o pasar de `COMPARISON` a `ACTIVE`.
  - `OpeningSummary` en `accounting-settings.tsx` muestra documentos y totales pero oculta `opening.lines` (las cuentas y montos del asiento de apertura) y no enlaza a la póliza `#1`.
- **Archivos:**
  - `app/api/finance/accounting/mode/route.ts`: agregar `POST` autorizado con `journalPrincipal(req, "publish")` + `hasPermission(role, "settings", "update")` + `COMPANY` scope que invoque `activateCompanyPilot` o `disableCompanyPilot` según `{ action: "ACTIVATE" | "DISABLE", ... }`, y enriquecer `GET` con `getCompanyPilotStatus` para admins.
  - `components/finance/accounting-preparation.tsx`: agregar tarjeta **"Estado del módulo contable"** mostrando el modo actual (`Desactivado`, `Comparación paralela`, `Activo`), fecha de activación, estado de apertura y controles para cambiar entre `DISABLED` (con motivo obligatorio >= 5 caracteres), `COMPARISON` y `ACTIVE` (solo para roles con permiso `settings:update` + `accounting:publish`).
  - `components/finance/accounting-settings.tsx` & `lib/services/accounting/opening-service.ts`:
    - En `getOpening()`, incluir `accountCode` y `accountName` en cada renglón de `lines` (JOIN con `accountingAccounts`).
    - En `OpeningSummary`, renderizar la tabla de **Asiento de apertura** (Cuenta, Nota, Cargo MXN, Abono MXN, Totales) y enlazar `#N` a `/dashboard/finance/control-interno/polizas?journalId=...`.
    - Evitar el doble fetch de `/api/finance/accounting/openings` pasando la apertura ya consultada desde `AccountingPreparation`.

---

## Fase 5 — Verificación Integral y Despliegue Seguro

### Task 10: Pruebas, Typecheck, Build y Sincronización Neon
1. Ejecutar toda la suite unitaria contable (`tests/unit/finance/accounting-*.test.ts` + tests nuevos).
2. Ejecutar `node --max-old-space-size=6144 ./node_modules/typescript/bin/tsc --noEmit` (0 errores).
3. Ejecutar `node --max-old-space-size=6144 ./node_modules/next/dist/bin/next build` limpio.
4. Re-correr `pnpm seed:18 -- --reset` contra Neon para desactivar las 6 reglas legadas/duplicadas y verificar que quede exactamente 1 regla activa por `eventType`.
5. Verificar manualmente en local o tras deploy que CSV/PDF exportan `200`, los pendientes aparecen en `/polizas`, las 15 operaciones + modo contable aparecen en `/settings/accounting`, y las 4 pestañas + enlace al auxiliar funcionan en `/results/accounting`.

---

## Decisiones recomendadas antes de ejecutar
1. **Alcance del gate `mode === "DISABLED"` en `journalPrincipal`:**
   - *(Recomendado)* Permitir siempre `/preparation`, `/settings`, `/openings`, `/accounts`, `/gateway-links` y `/mode` (para configurar y activar), y bloquear con `409` `/journals`, `/reports`, `/cash-flow`, `/export` y `/pending` cuando `mode === "DISABLED"`.
2. **Cambio de modo `COMPARISON` ↔ `ACTIVE` ↔ `DISABLED` en UI:**
   - *(Recomendado)* Habilitarlo solo para `OWNER` y `SUPER_ADMIN` (quienes tienen `settings:update` + `accounting:publish`), con confirmación explícita y motivo obligatorio al desactivar (preservando todo el histórico sin borrar nada).
3. **Prioridad de ejecución:**
   - *(Recomendado)* Ejecutar las **5 fases completas (Tasks 1–10)** en orden para dejar el módulo contable 100% operativo, coherente y sin funciones huérfanas.
