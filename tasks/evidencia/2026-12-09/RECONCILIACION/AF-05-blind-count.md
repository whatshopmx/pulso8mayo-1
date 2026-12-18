# AF-05.e4d2 — Conteo físico ciego: motivo humano, FOR UPDATE y auditoría canónica

Cierre técnico aislado de **AF-05.e4d2** (y con él **AF-05.e4d**), código y pruebas **91af1551**, cuatro archivos. Continúa [AF-05.e4d1](AF-05-costing-config.md). **AF-05** y **01.06** permanecen parciales (pendientes `e4e`, `e4f`, `e5` y aceptación operativa).

## Reproducción (RED)

`updateBlindStockCountSetting` no exigía motivo humano (generaba un texto fijo), leía `companies.blindStockCount` con `.limit(1)` sin `FOR UPDATE`, no verificaba pertenencia del `actorId` a `companyId` y delegaba a `AuditService.logCriticalConfigChange`, que dejaba `config_change_logs.reason` en `NULL`.

RED focal en `tests/unit/company/blind-count-setting-audit.test.ts`: **3 fallan / 2 pasan** (5 casos):
- Aceptaba llamadas sin motivo o con motivo vacío/corto sin rechazar con `400`.
- Aceptaba un `actorId` perteneciente a otra empresa en lugar de rechazar con `403`.
- Persistía `reason: null` en `config_change_logs` en lugar del motivo humano canónico.
- Controles positivos previos: rollback ante fallo de auditoría y serialización básica en PGlite.

## Corrección (GREEN)

Cuatro archivos registrados en alcance:
- `lib/inventory/blind-count-setting.ts`: exige `reason` validado con `configChangeReasonSchema` (4–1000 chars tras trim) y `actorId` antes de abrir transacción; conserva restricción a roles corporativos (`SUPER_ADMIN`, `OWNER`, `ADMIN`); dentro de `AuditService.withAuditTransaction` aplica `setTenantContext`, bloquea la fila de `companies` con `.for("update")`, valida pertenencia del actor (`users` con `.for("share")`), mantiene no-op idempotente y persiste en `config_change_logs` con columna `reason` canónica (`fieldName: "blind_stock_count"`, `oldValue`, `newValue`, `performedAt: clock_timestamp()`).
- `app/dashboard/inventory/stock-count/page.tsx`: agrega campo obligatorio `Motivo del cambio` (`#blind-count-reason`, `minLength={4}`) en el formulario de conteo ciego, valida `reason` en la Server Action `toggleBlindCountSetting` con `configChangeReasonSchema` y redirige a `?error=blind-reason` con alerta legible si es inválido.
- `tests/unit/inventory/inventory-rbac-control.test.ts`: actualiza las llamadas y mocks a `updateBlindStockCountSetting` verificando `.for("update")`, `.for("share")` y persistencia de `reason`.
- `tests/unit/company/blind-count-setting-audit.test.ts`: **5 casos** PGlite cubriendo rechazo de motivos inválidos (`400`), roles no corporativos y actor de empresa ajena (`403`), persistencia atómica de motivo humano y no-op idempotente, rollback/reintento ante fallo de auditoría y serialización de toggles concurrentes.

## Cierre verificado (candidato aislado `.worktrees/af04-validation`)

- **Unitarias focales y regresión completa**: **479/479 pasan en 33 archivos** (incluye **5/5** en `blind-count-setting-audit.test.ts` y **6/6** en `inventory-rbac-control.test.ts`), exit 0.
- **ESLint (`--max-warnings=0`)** sobre los 4 archivos: **0 errores / 0 advertencias**, exit 0.
- **Build de producción (`next build`, incluye chequeo TypeScript completo)** en candidato aislado: **Build `bKwMGHbBbO5GF4evV4-iH`**, exit 0.

## Límites de alcance

Este incremento cierra **AF-05.e4d** (recorridos separados de costeo `e4d1` y conteo ciego `e4d2`). Quedan pendientes bootstrap onboarding/companies (`e4e`), suscripción simulada/emisión de invitación (`e4f`), consulta integrada (`e5`) y aceptación operativa.
