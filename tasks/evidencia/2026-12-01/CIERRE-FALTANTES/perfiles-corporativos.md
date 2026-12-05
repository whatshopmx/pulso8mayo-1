# CF-05 — Aceptación de perfiles corporativos

Fecha: 2026-12-04. Rama: `chore/faltantes-acceptance` (post `06702f83`).
Build verificado: `next build` 472/472 rutas (`BUILD_ID: TDbFOJ2Tmt0yOK5ZXj0FR`, exit 0).
Suite E2E: `tests/e2e/faltantes-corporativos.spec.ts` ejecutada en Chromium real contra servidor Next.js de producción + Better Auth + Neon aislado (`ep-cold-morning-bewqoz3o`, baseline `0158`).

## Prerrequisitos cerrados

- [x] `CF-05.a` — Política pura (`lib/rbac/functional-profiles.ts`) — [perfiles-politica.md](perfiles-politica.md)
- [x] `CF-05.b` — Enforcement común en servidor (`lib/permissions.ts`, `lib/rbac/abac.ts`) — [perfiles-enforcement.md](perfiles-enforcement.md)
- [x] `CF-05.c` — Recorrido Finanzas E2E — [perfil-finanzas.md](perfil-finanzas.md)
- [x] `CF-05.d` — Recorrido Compras E2E — [perfil-compras.md](perfil-compras.md)
- [x] `CF-05.e` — Recorrido RH E2E — [perfil-rh.md](perfil-rh.md)
- [x] `CF-05.f` — Navegación escritorio/móvil y URL directa `403` — [perfiles-navegacion.md](perfiles-navegacion.md)
- [x] `CF-05.g` (`g1`–`g8`) — Cobertura completa `127/127` rutas funcionales (`0` pendientes legacy ADMIN) — [perfiles-cobertura.md](perfiles-cobertura.md)

## Resultados por perfil (6 sesiones independientes en Chromium)

| Perfil | Empresa | Sesiones/URL/API permitidos | Denegaciones y aislamiento verificados | Resultado |
|---|---|---|---|---|
| **`OWNER` (Empresa A)** | A | `GET /api/finance/payees` (`200`), `/api/inventory/suppliers` (`200`), `/api/employees` (`200`), `/api/leave/types` (`200`), `/dashboard/finance` sin 403 | N/A (autoridad corporativa total en Empresa A) | **PASS** |
| **`OWNER_B` (Empresa B)** | B | `GET /api/employees` (`200`, solo Empresa B) | Respuesta sin correos de Empresa A; `GET /api/employees/{rhIdEmpresaA}` -> `403`/`404` | **PASS** |
| **`OPERACIONES` (`ADMIN` sin perfil funcional)** | A | `GET /api/budgets` (`200`), `/api/inventory/suppliers` (`200`), `/api/employees` (`200`) | Conserva facultad operativa corporativa sin degradación (`CF-05.b`) | **PASS** |
| **`FINANZAS` (`ADMIN` + `FINANZAS`)** | A | `GET /api/finance/payees` (`200`), `/api/finance/commissions` (`200`), `/api/finance/commission-rates` (`200`) | `GET /api/inventory/suppliers` (`403`), `/api/employees/search` (`403`), `/api/overtime/requests` (`403`), URL `/dashboard/employees` -> `403 · Acceso denegado` | **PASS** |
| **`COMPRAS` (`ADMIN` + `COMPRAS`)** | A | `GET /api/inventory/suppliers` (`200`), `/api/inventory/receiving?branchId=...` (`200`), `/api/cost-centers` (`200`) | `GET /api/finance/payees` (`403`), `/api/finance/payment-requests` (`403`), `/api/employees/search` (`403`), `/api/leave/types` (`403`), URL `/dashboard/finance` -> `403 · Acceso denegado` | **PASS** |
| **`RH` (`ADMIN` + `RH`)** | A | `GET /api/employees/audit` (`200`), `/api/leave/types` (`200`), `/api/overtime/requests` (`200`) | `GET /api/finance/payees` (`403`), `/api/finance/payment-requests` (`403`), `/api/inventory/suppliers` (`403`), `/api/inventory/receiving` (`403`), URL `/dashboard/finance` -> `403 · Acceso denegado` | **PASS** |

## Verificación ejecutada

| Comprobación | Comando | Resultado |
|---|---|---|
| Production build | `$env:NODE_OPTIONS='--max-old-space-size=6144'; node node_modules/next/dist/bin/next build` | **exit 0** (`472/472`, `BUILD_ID: TDbFOJ2Tmt0yOK5ZXj0FR`) |
| E2E Playwright (`CF-05`) | `node --use-system-ca node_modules/@playwright/test/cli.js test --config playwright.faltantes.config.ts --project=chromium tests/e2e/faltantes-corporativos.spec.ts` | **2/2 PASS (`1.2m`)**, limpieza de PID y esquema aislado verificada |
| Suite seguridad completa | `node node_modules/vitest/vitest.mjs run tests/unit/security/` | **13/13 archivos, 48/48 PASS** |
| ESLint (`faltantes-corporativos.spec.ts`) | `node node_modules/eslint/bin/eslint.js tests/e2e/faltantes-corporativos.spec.ts` | **0 errores, 0 warnings** |
| TypeScript (`tsc --noEmit`) | `node --max-old-space-size=4096 node_modules/typescript/bin/tsc --noEmit` | **exit 0, 0 errores** |

## Límites

- `CF-05` queda **cerrado `[x]`**. Los perfiles de sucursal (`GERENTE`, `SUPERVISOR`) se cubren en `CF-06` y autoservicio (`EMPLEADO`, `READONLY`) en `CF-07`.
- La tabla `user_functional_profiles` en el entorno operativo permanece sujeta a habilitación aprobada (`CF-40`); este cierre no toca la base operativa.
