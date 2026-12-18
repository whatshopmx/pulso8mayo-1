# AF-05.e4c1 — Identidad web de join y verificación de correo

Cierre técnico aislado de **AF-05.e4c1**, código y pruebas **1bcd5018**, cuatro archivos. Continúa [AF-05.e4a](AF-05-writers.md) y [contexto SQL IMSS](AF-05-imss-context.md). **AF-05.e4c**, **AF-05** y **01.06** permanecen abiertos/parciales.

## Reproducción (RED)

`POST /api/join` resolvía `existingUser` por `email` sin comprobar la sesión activa y actualizaba directamente `companyId`, `branchId`, `role` y `emailVerified: true`. Además registraba y devolvía en `400` el `inviteToken` malformado recibido, y marcaba `emailVerified: true` al crear cuentas nuevas.

RED focal en `tests/unit/company/join-identity.test.ts`: **5 fallan / 1 pasa** (6 casos):
- Petición anónima dirigida a cuenta existente devolvía `200` en lugar de `401` y mutaba el sujeto.
- Sesión de otro usuario dirigida a otro correo devolvía `200` en lugar de `403` y mutaba el sujeto ajeno.
- Aceptación de cuenta existente no verificada forzaba `emailVerified: true` en lugar de conservar `false`.
- Registro de cuenta nueva forzaba `emailVerified: true` sobre el resultado del proveedor Auth.
- Token malformado reflejaba el material recibido en el mensaje JSON `400`.
- Control positivo: cuenta ya verificada conservaba `emailVerified: true`.

## Corrección (GREEN)

Cuatro archivos registrados en alcance:
- `app/api/join/route.ts`: valida cuerpo JSON y formato UUID de `inviteToken` sin loguear ni reflejar material recibido; resuelve `existingUser` con comparación insensible a mayúsculas (`lower(users.email)`) o por `session.user.id`; exige sesión activa (`401`) y coincidencia con el sujeto persistido (`403`) para cuentas existentes; rechaza con `403` que una sesión activa registre una cuenta nueva con otro correo; elimina toda escritura de `emailVerified: true` tanto en cuentas existentes como en altas nuevas.
- `app/join/[token]/page.tsx`: integra `authClient.useSession()` para mostrar la sesión activa y permitir aceptación autenticada sin contraseña (`Aceptar invitación` / `Aceptar como Gerente`) con opción de cierre de sesión; conserva el registro nuevo para visitantes anónimos con enlace a `/sign-in` y errores legibles vía `apiErrorMessage` en `role="alert"`; elimina logs del token en consola.
- `tests/unit/company/join-identity.test.ts`: ampliada a **9 casos** cubriendo anónimo `401`, actor ajeno `403`, coincidencia case-insensitive, rechazo de alta con sesión activa ajena, aceptación autenticada sin contraseña ni correo repetido, preservación de `emailVerified` y no-eco de token malformado.
- `tests/e2e/faltantes-m01.spec.ts`: agrega `inviteToken` a `branchA1`, helpers `readUserRow`/`seedUnverifiedUser` y caso E2E `AF-05.e4c1: identidad web de join y estado de verificación de correo` (API `401`/`403`/`400` sin eco, rechazo UI anónimo, alta nueva con `emailVerified: false`, aceptación autenticada UI con `emailVerified: false` y verificación responsiva en `320/768/1024/1440`).

## Cierre verificado (candidato aislado `.worktrees/af04-validation`)

- **Unitarias focales y regresión completa**: **448/448 pasan en 28 archivos** (`tests/unit/company/`, `leg01-labor-overrides`, `misc-api-guards`, `branch-and-today-scope`; incluye **9/9** en `join-identity.test.ts`), exit 0.
- **ESLint (`--max-warnings=0`)** sobre los 4 archivos: **0 errores / 0 advertencias**, exit 0.
- **TypeScript (`tsc --noEmit --incremental false`)** en candidato aislado: **0 errores**, exit 0.
- **Build de producción (`next build`)** en candidato aislado: **Build `i3F5eiOSa6SB3UpdDnTUy`**, exit 0.
- **M01 Playwright E2E** sobre el mismo build `i3F5eiOSa6SB3UpdDnTUy`: **9/9 pasan** (4.0m), exit 0. Marcador: `AF-05 join identity {"anon401":true,"foreign403":true,"noTokenEcho":true,"newSignupUnverified":true,"authAcceptUnverified":true}`.
- **Limpieza PostgreSQL desechable**: `inv_sales_next_61cb3bd4c8c4461eaa5995e56347364e` / `inv_sales_role_3e5ca511b6a5478b80e52674faa98d12` eliminados (`databaseCreated: false`, `roleCreated: false`, `closed: true`).

## Límites de alcance

Este incremento cierra únicamente el guard de identidad de sesión y preservación de `emailVerified` en `POST /api/join` y `/join/[token]`. No cierra transferencia de membresía entre empresas, privilegios/capacidad de invitación, titularidad de teléfono, atomicidad/auditoría de aceptación (pendientes en **AF-05.e4c2**) ni el canal WhatsApp (**AF-05.e4c3**). No acredita despliegue ni aceptación operativa.
