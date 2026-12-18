# AF-05.e4c2 — Aceptación web transaccional, capacidad, membresía y auditoría

Cierre técnico aislado de **AF-05.e4c2**, código y pruebas **c9bb9335**, cinco archivos. Continúa [AF-05.e4c1](AF-05-join-identity.md). **AF-05.e4c** (pendiente canal WhatsApp en e4c3), **AF-05** y **01.06** permanecen abiertos/parciales.

## Reproducción (RED)

Antes del servicio transaccional, `POST /api/join` aceptaba invitaciones de sucursales inactivas (`active: false`), resolvía tokens ambiguos tomando `branchesFound[0]`, permitía transferir membresías entre empresas distintas, sobrescribía roles privilegiados (`OWNER`/`ADMIN`) o degradaba `GERENTE` a `EMPLEADO`, escribía `users` y `branches.managerId` fuera de una transacción común y no registraba eventos de auditoría en `config_change_logs`.

RED focal en `tests/unit/company/join-acceptance.test.ts`: **8 fallan / 0 pasan**:
- Invitación de sucursal inactiva devolvía `200` en lugar de `400`.
- Token ambiguo entre sucursales o colisión de rol devolvía `200` en lugar de `409`.
- Transferencia entre empresas devolvía `200` en lugar de `409`.
- Sobrescritura de `OWNER`/`ADMIN` y degradación `GERENTE → EMPLEADO` devolvían `200` en lugar de `409`.
- Sin transacción conjunta, rollback ante fallo de auditoría, `replayed` ni registro en `config_change_logs`.

## Corrección (GREEN)

Cinco archivos registrados en alcance:
- `lib/services/branch-invite-acceptance.ts`: contrato transaccional reutilizable (`preflightBranchInviteToken`, `acceptBranchInvite`):
  - Valida formato UUID sin eco y verifica capacidad existente, activa (`active !== false`) y no ambigua (rechaza `matches.length > 1` y colisión `inviteToken === managerInviteToken` con `409`).
  - Bloquea en orden canónico `companies` (`FOR UPDATE`) → `branches` (`FOR UPDATE`) → `users` (`FOR UPDATE`) con `setTenantContext(tx, { companyId, actorId })`.
  - Protege membresía cross-company (`409`), roles privilegiados `SUPER_ADMIN`/`OWNER`/`ADMIN`/`SUPERVISOR` y otros no elegibles (`409`), y degradación `GERENTE → EMPLEADO` (`409`).
  - Idempotencia exacta (`replayed: true`) sin escrituras ni eventos duplicados; serialización de carreras bajo locks `FOR UPDATE`.
  - Registra en la misma transacción `user.branch_assignment` y, cuando cambia `managerId`, `branch:<id>:UPDATE` con `branchAuditSnapshot` (sin exponer tokens), actor real (`subject.id`) y motivo descriptivo validado con `configChangeReasonSchema` (sin incluir el token).
- `app/api/join/route.ts`: ejecuta preflight antes de crear cuentas nuevas en Auth (evita cuentas huérfanas para tokens inválidos/inactivos/ambiguos) y delega ambas ramas (existente autenticada y alta nueva) a `acceptBranchInvite`.
- `tests/unit/company/join-identity.test.ts`: actualiza el esquema PGlite con `companies` y `config_change_logs` para conservar los 9 casos previos de identidad y `emailVerified`.
- `tests/unit/company/join-acceptance.test.ts`: **9 casos** cubriendo sucursal inactiva, ambigüedad cruzada y en misma sucursal, transferencia entre empresas, roles privilegiados y degradación, asignación atómica con snapshots públicos sin fuga de tokens, idempotencia, rollback/reintento ante fallo de auditoría, alta nueva auditada y concurrencia paralela.
- `tests/e2e/faltantes-m01.spec.ts`: agrega `seedJoinScenario` y caso E2E `AF-05.e4c2: aceptación web transaccional, capacidad/membresía/roles, idempotencia y auditoría` contra PostgreSQL real.

## Cierre verificado (candidato aislado `.worktrees/af04-validation`)

- **Unitarias focales y regresión completa**: **457/457 pasan en 29 archivos** (incluye **9/9** en `join-identity.test.ts` y **9/9** en `join-acceptance.test.ts`), exit 0.
- **ESLint (`--max-warnings=0`)** sobre los 5 archivos: **0 errores / 0 advertencias**, exit 0.
- **TypeScript (`tsc --noEmit --incremental false`)** en candidato aislado: **0 errores**, exit 0.
- **Build de producción (`next build`)** en candidato aislado: **Build `23Oufq58xRlzJNRTxhRCG`**, exit 0.
- **M01 Playwright E2E** sobre `23Oufq58xRlzJNRTxhRCG`: **10/10 pasan** (4.6m), exit 0. Marcador: `AF-05 join acceptance {"inactive400":true,"crossCompany409":true,"privileged409":true,"demote409":true,"rollback":true,"retry":true,"auditCount":2,"noTokenLeak":true,"idempotentReplay":true}`.
- **Limpieza PostgreSQL desechable**: `inv_sales_next_164ba8dcec3a4a0382d5b1f16a638b1e` / `inv_sales_role_aafcf9b877b14d578f28019e76bf2b1e` eliminados (`databaseCreated: false`, `roleCreated: false`, `closed: true`).

## Límites de alcance

Este incremento cierra la aceptación web transaccional de invitaciones. No cierra el canal WhatsApp (autenticación de webhook, titularidad de teléfono ni separación de alta/vínculo, pendientes en **AF-05.e4c3**), ni otros writers (`e4d`–`e4f`), consulta integrada (`e5`) ni aceptación operativa.
