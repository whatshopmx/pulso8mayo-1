# AF-23 — Cierre de Operación diaria de sucursal (M06): recordatorios de descanso, salida de emergencia y despacho de notificaciones (`06.10`, `06.11`, `06.12`)

- **Commit código/pruebas:** `20ec5c21` (`chore/consolidado-reconciliacion-20261210`)
- **Build aislado (`.worktrees/af04-validation`):** `jsrT4dGxLK0uUoMy2a3ap`
- **Alcance (5 archivos):**
  1. `app/api/labor/breaks/send-reminder/route.ts`
  2. `app/api/labor/breaks/send-bulk-reminders/route.ts`
  3. `app/api/labor/emergency-departure/route.ts`
  4. `app/api/notifications/dispatch/route.ts`
  5. `tests/unit/labor/breaks-reminders-emergency-dispatch-scope.test.ts`

## Brechas reproducidas (RED)

Ejecución inicial `node node_modules/vitest/vitest.mjs run tests/unit/labor/breaks-reminders-emergency-dispatch-scope.test.ts` -> **4 fallan / 0 pasan**:
- `POST /api/labor/breaks/send-reminder` enviaba recordatorios de WhatsApp y escribía `breakReminderLogs` sobre sesiones activas sin filtrar por empresa ni por sucursal del actor (`200` en vez de `403`).
- `POST /api/labor/breaks/send-bulk-reminders` consultaba `shiftSessions` activas sin filtro de `companyId` ni alcance de sucursal, pudiendo disparar recordatorios globales a otras empresas o sucursales ajenas.
- `POST /api/labor/emergency-departure` permitía a `READONLY` registrar salidas de emergencia y no aplicaba `enforceBranchScope` ni `assertBranchOfCompany`.
- `POST /api/notifications/dispatch` encolaba notificaciones para `userId` de otras empresas sin verificar pertenencia al `companyId` del actor (`200` en vez de `404`).

## Cambios aplicados

- **`send-reminder`:** acota la búsqueda de sesión activa a sucursales de `authCtx.tenantId` (`inArray`) y aplica `enforceBranchScope` fail-closed (`403` si pertenece a otra sucursal).
- **`send-bulk-reminders`:** aplica `resolveBranchScope` (`NONE` retorna `remindedCount: 0` sin consultar BD; `BRANCH` valida `assertBranchOfCompany`; `ALL` acota a sucursales de `authCtx.tenantId` vía `inArray`).
- **`emergency-departure`:** bloquea `READONLY` con `403`, exige `enforceBranchScope` fail-closed (`403`) y valida `assertBranchOfCompany`.
- **`notifications/dispatch`:** exige `actor.companyId` y verifica que el `userId` destino exista dentro de `actor.companyId` (`404` si no pertenece).

## Verificación (GREEN)

- **Vitest:** `4/4` pasan en `tests/unit/labor/breaks-reminders-emergency-dispatch-scope.test.ts`.
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias.
- **TypeScript + Next.js build en candidato aislado (`.worktrees/af04-validation`):** exitoso (`BUILD_ID=jsrT4dGxLK0uUoMy2a3ap`).

## Límites

- Evidencia técnica de candidato aislado; no acredita aceptación operativa ni puertas RC-18/RC-19.
- Cierra bloque M06 (`AF-20`–`AF-23`); el siguiente frente es M07 Food Safety, calidad y cumplimiento (`AF-24`–`AF-27`).
