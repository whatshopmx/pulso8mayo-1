# AF-05.e4d1 — Método de costeo por sucursal: motivo, locks y auditoría atómica

Cierre técnico aislado de **AF-05.e4d1** (recorrido de costeo separado de conteo ciego `e4d2`), código y pruebas **a67446d2**, cuatro archivos. Continúa [AF-05.e4c3](AF-05-whatsapp-join.md). **AF-05.e4d** (pendiente conteo ciego en `e4d2`), **AF-05** y **01.06** permanecen parciales.

## Reproducción (RED)

`CostingService.updateBranchMethod` y `clearBranchMethod` ejecutaban un `UPDATE branches SET costing_method = ... WHERE id = branchId` sin contexto de empresa, sin actor, sin motivo, sin transacción ni registro en `config_change_logs`. `PATCH /api/inventory/costing/config` no validaba motivo, no normalizaba UUID de `branchId` antes de comparar alcance ni devolvía estado de no-op.

RED focal en `tests/unit/company/costing-config-audit.test.ts`: **5 fallan / 0 pasan**:
- Aceptaba peticiones sin motivo o con motivo vacío/corto (`200` en lugar de `400`).
- No registraba eventos en `config_change_logs` al actualizar o restablecer el método.
- No revertía `branches.costingMethod` ante fallo de auditoría (`200` en lugar de `500`).
- No serializaba escrituras concurrentes en una cadena auditada continua.

## Corrección (GREEN)

Cuatro archivos registrados en alcance:
- `lib/services/costing-service.ts`: `updateBranchMethod` y `clearBranchMethod` exigen `(companyId, branchId, ..., { actorId, reason })`, validan `reason` con `configChangeReasonSchema` (4–1000 chars tras trim) y `actorId` antes de abrir transacción, ejecutan `withCompanyContext({ companyId, actorId })` con locks `FOR UPDATE` (`companies`→`branches`) y validación de pertenencia del actor (`FOR SHARE`), realizan no-op idempotente si el valor no cambia, y escriben `branches.costingMethod` + `config_change_logs` (`fieldName: "branches.costingMethod"`, `oldValue`/`newValue` `{ branchId, branchName, costingMethod }`) en una sola transacción.
- `app/api/inventory/costing/config/route.ts`: validación Zod estricta (`.strict()`) con UUID normalizado en minúsculas antes de `assertSucursalDeCosteo`, exigiendo `method` XOR `reset: true` y `reason`; transmite `tenant.id` y `{ actorId: user.id, reason }` al servicio.
- `app/dashboard/inventory/costing/page.tsx`: agrega campo explícito `Motivo del cambio` (`#costing-change-reason`) con validación mínima de 4 caracteres, alerta accesible `role="alert"`, retención ante error y limpieza al guardar/restablecer.
- `tests/unit/company/costing-config-audit.test.ts`: **5 casos** PGlite cubriendo rechazo de motivos inválidos, permisos/alcance (incluyendo UUID en mayúsculas y empresa ajena), actualización/reset atómicos con no-op idempotente, rollback/reintento ante fallo de auditoría y serialización de carreras concurrentes.

## Cierre verificado (candidato aislado `.worktrees/af04-validation`)

- **Unitarias focales y regresión completa**: **468/468 pasan en 31 archivos** (incluye **5/5** en `costing-config-audit.test.ts`), exit 0.
- **ESLint (`--max-warnings=0`)** sobre los 4 archivos: **0 errores / 0 advertencias**, exit 0.
- **TypeScript (`tsc --noEmit --incremental false`)** en candidato aislado: **0 errores**, exit 0.
- **Build de producción (`next build`)** en candidato aislado: **Build `Ie1qPgyBtB9EmYKRYSTm2`**, exit 0.

## Límites de alcance

Este incremento cierra el recorrido de costeo por sucursal (`e4d1`). Conteo ciego (`updateBlindStockCountSetting`) se atiende por separado en **AF-05.e4d2**; bootstrap onboarding/companies (`e4e`), suscripción/invitación (`e4f`), consulta integrada (`e5`) y aceptación operativa siguen pendientes.
