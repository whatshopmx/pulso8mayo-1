# AF-05.e4f — Emisión de invitación de gerente y suscripción simulada

Cierre técnico aislado de **AF-05.e4f**, código y pruebas **66b50a3b**, cuatro archivos. Continúa [AF-05.e4e](AF-05-onboarding-bootstrap.md). **AF-05** y **01.06** permanecen parciales (pendientes consulta integrada `e5` y aceptación operativa).

## Reproducción (RED)

Antes de este incremento:
- `POST /api/branches/invite-manager` solo llamaba `requireTenant()` sin guardia de rol/permiso ni perfil funcional (un `EMPLEADO`, `GERENTE` o `FINANZAS` obtenía `200`, generaba `managerInviteToken` y disparaba envío de correo), devolvía `500` para sucursales ajenas, aceptaba sucursales inactivas, logueaba `inviteUrl` con token en consola y no dejaba auditoría pública.
- `POST /api/billing` tenía el guard `OWNER`/`ADMIN` comentado (`// Ideally: if (!['OWNER', 'ADMIN']...)`), permitiendo que `EMPLEADO` o `GERENTE` cambiaran el plan con `200`; `BillingService.subscribe` mutaba `companies` fuera de transacción, sin `FOR UPDATE`, sin auditoría ni marca explícita de simulación.

RED focal en `tests/unit/company/invite-and-billing-guards.test.ts` (Resend simulado, sin correos ni cobros reales): **4 fallan / 0 pasan**.

## Corrección (GREEN)

Cuatro archivos registrados en alcance:
- `app/api/branches/invite-manager/route.ts`: exige `requireRoleAuth(["SUPER_ADMIN", "OWNER", "ADMIN"])`, `hasPermission(user.role, "branches", "update")` y `assertFunctionalPermission(user, "branches", "update")` (bloqueando `FINANZAS`/`COMPRAS`/`RH` con `403`); valida sucursal perteneciente a `companyId` (`404`) y activa (`400`) con `FOR UPDATE` bajo `withCompanyContext`; persiste token y registra en `config_change_logs` (`branches.manager_invite_issued`) únicamente metadata pública (`branchId`, `branchName`, `role`, `tokenGenerated`) sin almacenar ni loguear el token ni el correo destinatario.
- `lib/services/billing-service.ts`: delimita explícitamente `subscribe` como simulación (`simulated: true`, sin proveedor de cobro ni movimiento contable AUD-02); ejecuta bajo `withCompanyContext` + `companies FOR UPDATE`, aplica no-op idempotente (`changed: false`) y registra `company.subscription_plan` en `config_change_logs` en la misma transacción.
- `app/api/billing/route.ts`: exige sesión (`401`) y rol `SUPER_ADMIN`/`OWNER`/`ADMIN` (`403`), valida JSON y `subscribeSchema` (`400`) y transmite `{ actorId, reason }` a `BillingService.subscribe`.
- `tests/unit/company/invite-and-billing-guards.test.ts`: **4 casos** con Resend simulado y cero envíos/cobros externos verificando rechazo `403` (`EMPLEADO`/`GERENTE`/`FINANZAS`), `404`/`400` en sucursal ajena/inactiva, auditoría pública sin fuga de token ni PII, autorización `401`/`403`/`400` en `POST /api/billing`, `simulated: true`, idempotencia y rollback ante fallo de auditoría.

## Cierre verificado (candidato aislado `.worktrees/af04-validation`)

- **Unitarias focales y regresión completa**: **488/488 pasan en 35 archivos** (incluye **4/4** en `invite-and-billing-guards.test.ts`), exit 0.
- **ESLint (`--max-warnings=0`)** sobre los 4 archivos: **0 errores / 0 advertencias**, exit 0.
- **Build de producción (`next build`, incluye chequeo TypeScript completo)** en candidato aislado: **Build `yHO4J_WI01bJDxaNEyn_U`**, exit 0.

## Límites de alcance

Este incremento delimita y protege emisión de invitación y suscripción simulada sin enviar correos ni ejecutar pagos reales (no acredita integración Stripe ni AUD-02 financiero). Con `e4b`–`e4f` cerrados, el siguiente paso es **AF-05.e5** (consulta integrada con procedencia/permisos/paginación).
