# AF-09 — Evidencia y Verificación (`04.01`, `04.02`, `04.03`)

- **Commit de código y pruebas:** `d9e13b91` (`chore/consolidado-reconciliacion-20261210`)
- **Build verificado (candidato aislado `.worktrees/af04-validation`):** `nyz79wkND7WpUX9oq5ohS`
- **Archivos tocados (5):**
  1. `app/api/upload/route.ts`
  2. `app/api/ai/verify/route.ts`
  3. `app/api/ai/detect/route.ts`
  4. `tests/unit/workflows/evidence-upload-and-ai-guards.test.ts`
  5. `tests/e2e/faltantes-m04.spec.ts`

## Hallazgo y remediación

La auditoría de captura de evidencia y verificación IA (`04.01`, `04.02`, `04.03`) detectó brechas de autorización, saneamiento de rutas de almacenamiento y SSRF en tres endpoints:
- `POST /api/upload`: sólo comprobaba sesión (`getSession()`); permitía a `READONLY` y usuarios sin empresa generar URLs firmadas, aceptaba cualquier MIME (`text/html`, etc.), interpolaba `fileName` sin sanitizar (`../../other-tenant/...`) y no acotaba la clave por `companyId`.
- `POST /api/ai/verify` y `POST /api/ai/detect`: sólo comprobaban `session?.user?.id`, permitiendo a `READONLY` o usuarios sin empresa invocar servicios de IA, y aceptaban URLs privadas/loopback/HTTP plano (`127.0.0.1`, `169.254.169.254`, `localhost`, `10.x`) con riesgo de SSRF.
- `tests/e2e/faltantes-m04.spec.ts`: el fixture desechable `0158` no aplicaba la proyección `0200_qsr_inv09_branch_type_cedis.sql` ni la tabla `user_functional_profiles`.

### Cambios aplicados
- `app/api/upload/route.ts`: exige `requireExecutionAccess('update')` (bloquea `READONLY` y usuarios sin empresa con `403`, permite `EMPLEADO`–`OWNER`), parseo JSON seguro (`400`), allowlist estricta de tipos MIME de evidencia, sanitización de `fileName` sin path traversal, prefijo acotado por empresa (`uploads/${actor.companyId}/${actor.userId}/...`) y `503` si falta configuración R2.
- `app/api/ai/verify/route.ts` y `app/api/ai/detect/route.ts`: exigen `requireExecutionAccess('update')`, parseo JSON seguro (`400`), validación estricta de `photoUrl` con protocolo `https:` y bloqueo de hosts locales/privados/link-local (`400`), y propagación de `ApiError`.
- `tests/e2e/faltantes-m04.spec.ts`: alineación del fixture desechable `0158` (`0200` + `user_functional_profiles`) y aserción negativa SSRF en `/api/ai/verify` (`400`).

## Verificación

- **RED (`tests/unit/workflows/evidence-upload-and-ai-guards.test.ts`):** 3 fallan / 1 pasa (`EMPLEADO` control pasa; `READONLY`/sin empresa `200`→`403`, MIME `text/html` + path traversal `200`→`400` y URLs SSRF `200`→`400` fallan).
- **GREEN (`tests/unit/workflows/evidence-upload-and-ai-guards.test.ts`):** 4/4 pasan.
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 5 archivos.
- **TypeScript + Next.js Build (`.worktrees/af04-validation`):** `next build` exitoso, Build ID `nyz79wkND7WpUX9oq5ohS`.
- **E2E Playwright M04 (`.worktrees/af04-validation`, `tests/e2e/faltantes-m04.spec.ts`):** 2/2 pasan en 1.5m (foto, temperatura, texto, historial canónico, validación AI + SSRF, Human Review SoD, permisos negativos `EMPLEADO`/`GERENTE` otra sucursal y aislamiento `OWNER_B`).
- **Limpieza PostgreSQL desechable (`.worktrees/af04-validation/.tmp/sales-runtime-database-fixture.json`):** `closed: true`, `databaseCreated: false`, `roleCreated: false`.

## Alcance y límites

Este incremento cierra técnicamente `AF-09` (`04.01`, `04.02`, `04.03`) en candidato aislado. No certifica aceptación operativa ni reemplaza `AF-10`/`AF-11` (`04.04–04.08`) ni las puertas finales `RC-18`/`RC-19`.
