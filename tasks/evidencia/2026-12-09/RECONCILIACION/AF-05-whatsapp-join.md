# AF-05.e4c3 — Canal WhatsApp: procedencia, titularidad y contrato transaccional

Cierre técnico aislado de **AF-05.e4c3** (y con él **AF-05.e4c**), código y pruebas **4d280690**, cinco archivos. Continúa [AF-05.e4c2](AF-05-join-acceptance.md). **AF-05** y **01.06** permanecen parciales (pendientes `e4d`–`e4f`, `e5` y aceptación operativa).

## Reproducción (RED)

Antes de este incremento:
- `POST /api/join` y `/join/[token]` confiaban en el parámetro `phone` recibido desde el formulario/query y lo persistían en `users.whatsappPhone` sin verificación del canal.
- `RegisterHandler.processInviteToken` resolvía el usuario con `findFirst` (ignorando teléfonos duplicados), aceptaba sucursales inactivas, transfería membresías entre empresas, sobrescribía roles privilegiados (`OWNER`), escribía `users` y `branches.managerId` sin transacción ni auditoría, devolvía `joinUrl` con `?phone=` y guardaba el `inviteToken` en claro en `whatsapp_conversation_states`.

RED focal en `tests/unit/company/whatsapp-join-acceptance.test.ts` (sin mensajes externos): **5 fallan / 1 pasa** (6 casos):
- Control positivo: procedencia del webhook (`POST /api/whatsapp/webhook` deshabilitado; `/api/whatsapp/webhook/[token]` rechaza token inválido con `404` y acepta token timing-safe con emisión idempotente).
- Fallos RED: persistencia de `phone` no confiable en `/api/join`, aceptación con teléfono ambiguo (2 usuarios), aceptación en sucursal inactiva/cross-company/`OWNER`, falta de rollback ante fallo de auditoría, y fuga de `?phone=` / `inviteToken` en alta desconocida.

## Corrección (GREEN)

Cinco archivos registrados en alcance:
- `lib/whatsapp/handlers/register-handler.ts`:
  - Valida remitente no vacío y ejecuta `preflightBranchInviteToken` antes de tocar usuarios o estados de conversación.
  - Exige titularidad única del teléfono (`limit(2)`): si más de una cuenta comparte el número, falla cerrado (`success: false`) sin mutaciones ni auditoría.
  - Cuando existe un único titular verificado, delega a `acceptBranchInvite(..., channel: "WHATSAPP_JOIN", phone: normalizedPhone)` reutilizando el mismo contrato transaccional (`companies`→`branches`→`users` `FOR UPDATE`, contexto SQL, guardias de empresa/roles privilegiados/degradación, `user.branch_assignment` + `branch:<id>:UPDATE`, actor/motivo reales, rollback/reintento e idempotencia).
  - Cuando no existe titular, separa el alta web del vínculo verificado: emite `${baseUrl}/join/${normalizedToken}` sin `?phone=` y guarda `whatsapp_conversation_states.context` sin `inviteToken`.
- `app/api/join/route.ts`: ignora cualquier `phone` enviado en el cuerpo web y deja de pasarlo a `acceptBranchInvite`.
- `app/join/[token]/page.tsx`: elimina la lectura de `?phone=` en query params y deja de enviar `phone` en `POST /api/join`.
- `tests/unit/company/whatsapp-join-acceptance.test.ts`: **6 casos** sin mensajes externos verificando procedencia del webhook, rechazo de `phone` web, titularidad ambigua, sucursal inactiva/cross-company/`OWNER`, aceptación atómica WhatsApp con rollback/reintento/idempotencia y separación de alta web vs vínculo del canal.
- `tests/e2e/faltantes-m01.spec.ts`: verifica en M01 que `POST /api/join` con `phone` forjado conserva `whatsappPhone: null` y que `POST /api/whatsapp/webhook` (`405`) y `POST /api/whatsapp/webhook/forged-token-2026` (`404`) rechazan peticiones no autenticadas sin mensajes externos.

## Cierre verificado (candidato aislado `.worktrees/af04-validation`)

- **Unitarias focales y regresión completa**: **463/463 pasan en 30 archivos** (incluye **6/6** en `whatsapp-join-acceptance.test.ts`, **9/9** en `join-acceptance.test.ts`, **9/9** en `join-identity.test.ts`), exit 0.
- **ESLint (`--max-warnings=0`)** sobre los 5 archivos: **0 errores / 0 advertencias**, exit 0.
- **TypeScript (`tsc --noEmit --incremental false`)** en candidato aislado: **0 errores**, exit 0.
- **Build de producción (`next build`)** en candidato aislado: **Build `tatoAw_SCWBf74K5WZzN0`**, exit 0.
- **M01 Playwright E2E** sobre `tatoAw_SCWBf74K5WZzN0`: **10/10 pasan** (5.1m), exit 0.
- **Limpieza PostgreSQL desechable**: `inv_sales_next_0f84d9f149844d718345fc3c712d5b21` / `inv_sales_role_ef89353c4abe413694a1c49f74eb1d50` eliminados (`databaseCreated: false`, `roleCreated: false`, `closed: true`).

## Límites de alcance

Este incremento cierra **AF-05.e4c** (canales web y WhatsApp de aceptación por invitación). No cierra costeo/conteo ciego (`e4d`), bootstrap onboarding/companies (`e4e`), suscripción simulada/emisión de invitación (`e4f`), consulta integrada (`e5`) ni aceptación operativa. Sin mensajes externos enviados ni despliegue.
