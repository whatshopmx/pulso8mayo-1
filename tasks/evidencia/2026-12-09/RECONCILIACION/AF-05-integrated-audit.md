# AF-05.e5 — Consulta integrada de configuración con procedencia, permisos y paginación

Cierre técnico aislado de **AF-05.e5**, código y pruebas **abb92429**, tres archivos. Continúa [AF-05.e4f](AF-05-invite-billing-guards.md). Con `e4a`–`e4f` y `e5` cerrados técnicamente en aislado, **AF-05 / 01.06** permanecen pendientes únicamente de criterios de aceptación operativa, RC-18/RC-19 y puerta final.

## Diseño y contrato

Tres archivos registrados en alcance:
- `lib/company/config-audit-query.ts`:
  - Clasifica procedencia (`source`) de cada fila de `config_change_logs` en 9 orígenes explícitos (`COMPANY_PROFILE`, `OPERATING_CONFIG`, `BRANCHES`, `IMSS`, `MEMBERSHIP_INVITE`, `COSTING`, `BLIND_STOCK_COUNT`, `SUBSCRIPTION_SIMULATED`, `OTHER`) exclusivamente desde `fieldName`.
  - No fabrica datos históricos: conserva `reason: null` cuando falta, expone `actor: { id, name, resolved }` sin inventar identidad para actores eliminados, y conserva `before`/`after` como `{ recorded, value }` redactando únicamente llaves secretas heredadas (`inviteToken`, `managerInviteToken`, `password`, `token`, `secret`).
  - Paginación determinística por cursor keyset `(performedAt, id)` en `base64url` validado con Zod (`400` ante cursor malformado), bajo `withCompanyContext({ companyId, actorId })`.
  - Contraste explícito con AUD-02 en `scope`: `{ table: "config_change_logs", aud02FinancialDomainsIncluded: false, note: ... }`.
- `app/api/company/audit-history/route.ts`:
  - Endpoint `GET /api/company/audit-history` con `Cache-Control: no-store`.
  - Exige `requireRoleAuth(["SUPER_ADMIN", "OWNER", "ADMIN"])` (`401`/`403`) y `assertFunctionalPermission(user, "companies", "update")` (bloqueando perfiles restringidos `FINANZAS`, `COMPRAS` y `RH` con `403`).
  - Aislado estrictamente al `tenantId` de la sesión (ignora `?companyId=` inyectado) y valida `limit` (`1..100`), `cursor`, `source` y `fieldName`.
- `tests/unit/company/config-audit-integrated.test.ts`:
  - **3 bloques** PGlite verificando `401`/`403` por rol y perfil funcional (`FINANZAS`/`COMPRAS`/`RH`), aislamiento multi-tenant, clasificación de procedencia en todos los escritores, preservación fiel de `reason: null`, `before.recorded: false`, actor no resuelto y redacción de token heredado, filtrado por `source`, paginación keyset completa sin huecos ni duplicados (`3 + 3 + 1`), rechazo `400` de cursor/source inválidos y frontera `aud02FinancialDomainsIncluded: false`.

## Cierre verificado (candidato aislado `.worktrees/af04-validation`)

- **Unitarias focales y regresión completa**: **491/491 pasan en 36 archivos** (35 suites + `branch-audit-route.test.ts` 20/20 + `config-audit-integrated.test.ts` 3/3), exit 0.
- **ESLint (`--max-warnings=0`)** sobre los 3 archivos: **0 errores / 0 advertencias**, exit 0.
- **Build de producción (`next build`, incluye chequeo TypeScript completo y ruta `/api/company/audit-history`)** en candidato aislado: **Build `9tIpBAi-XxyB--z8cHSOQ`**, exit 0.

## Límites de alcance

Este incremento cierra el bloque técnico de consulta integrada (`AF-05.e5`). No acredita por sí solo aceptación operativa, RC-18/RC-19 ni puerta final de cierre de **AF-05 / 01.06**.
