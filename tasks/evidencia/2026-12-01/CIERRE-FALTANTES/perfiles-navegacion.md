# CF-05.f — Navegación alineada y protección de URL directa en servidor por perfil funcional

Fecha: 2026-12-04. Base: `73d963d4` (`chore/faltantes-acceptance`) + `lib/rbac/permissions.ts`, `lib/ui/sidebar-visibility.ts`, `app/api/auth/get-session/route.ts`, `proxy.ts`, `app/dashboard/layout.tsx`, `components/app-sidebar.tsx` y `tests/e2e/faltantes-functional-navigation.spec.ts`.
Build verificado: Next.js `16.1.6` (Turbopack + TypeScript), `BUILD_ID: zIbR0u4Ebl5A2vXYNEoez` (**472/472 páginas**, exit 0).
Estado: **aceptado en recorrido integrado real (V2/V3)** en escritorio y móvil, con política única compartida entre sidebar y `proxy.ts`. Completa el **Checkpoint CF-05.d/e/f**; resta `CF-05.g` (cobertura de rutas restantes) antes de cerrar el padre `CF-05`.

## Política única (cero matriz paralela)

- `lib/rbac/permissions.ts` (`hasAccess(userRole, path, functionalProfile)`): cuando `userRole === 'ADMIN'` y `functionalProfile !== undefined`, valida `parseFunctionalProfile` y deriva el acceso exclusivamente desde `FUNCTIONAL_PROFILE_SPECS` (`allowedDashboardPrefixes` / `deniedDashboardPrefixes`), fallando cerrado ante perfil ausente/inválido.
- `lib/ui/sidebar-visibility.ts` (`filterSidebarSections`): propaga `functionalProfile` a `hasAccess`, ocultando automáticamente enlaces prohibidos, separadores huérfanos y secciones vacías.
- `app/api/auth/get-session/route.ts` y `app/dashboard/layout.tsx`: cargan `functionalProfile` desde PostgreSQL (`loadPersistedFunctionalProfile`), nunca desde el cliente.
- `proxy.ts`: aplica `hasAccess(userRole, requestedPath, user.functionalProfile)` en todas las rutas `/dashboard/*`, respondiendo `403 · Acceso denegado` en URL directa prohibida antes de renderizar la página.

## Recorrido integrado comprobado (Next producción + Chromium + Better Auth + Neon aislado)

| Perfil | Escritorio (`1280×800`) y Móvil (`390×844` drawer) | URL directa en servidor (`proxy.ts`) | Resultado |
|---|---|---|---|
| `FINANZAS` | Muestra `/dashboard/finance*`; oculta `/dashboard/employees*`, `/dashboard/labor*` y `/dashboard/inventory*` | `/dashboard/budgets` → `200`; `/dashboard/employees`, `/dashboard/labor/payroll`, `/dashboard/inventory/purchase-orders` → **`403 · Acceso denegado`** | **PASS** (16.8 s) |
| `COMPRAS` | Muestra `/dashboard/inventory*`; oculta `/dashboard/finance*`, `/dashboard/budgets*`, `/dashboard/employees*` y `/dashboard/labor*` | `/dashboard/inventory/purchase-orders` → `200`; `/dashboard/budgets`, `/dashboard/finance`, `/dashboard/employees`, `/dashboard/labor/payroll` → **`403 · Acceso denegado`** | **PASS** (7.4 s) |
| `RH` | Muestra `/dashboard/employees*`; oculta `/dashboard/finance*`, `/dashboard/budgets*` e `/dashboard/inventory*` | `/dashboard/employees` → `200`; `/dashboard/budgets`, `/dashboard/finance`, `/dashboard/inventory/purchase-orders` → **`403 · Acceso denegado`** | **PASS** (7.0 s) |

## Verificación ejecutada

| Comprobación | Comando | Resultado |
|---|---|---|
| Regresión unitaria sidebar + RBAC | `node node_modules/vitest/vitest.mjs run lib/ui/__tests__/sidebar-visibility.test.ts lib/rbac/__tests__/permissions.test.ts --maxWorkers=1` | exit 0 — **42/42 PASS** (2 archivos) |
| ESLint CF-05.f | `node node_modules/eslint/bin/eslint.js lib/rbac/permissions.ts lib/ui/sidebar-visibility.ts app/api/auth/get-session/route.ts proxy.ts app/dashboard/layout.tsx components/app-sidebar.tsx tests/e2e/faltantes-functional-navigation.spec.ts` | exit 0 — **0 errores** (3 warnings preexistentes en `app-sidebar.tsx` y `proxy.ts`) |
| Build de producción Next + TS | `$env:NODE_OPTIONS='--max-old-space-size=6144'; node node_modules/next/dist/bin/next build` | exit 0 — **472/472 páginas** (`BUILD_ID: zIbR0u4Ebl5A2vXYNEoez`) |
| E2E real Chromium (`CF-05.f`) | `node --use-system-ca node_modules/@playwright/test/cli.js test tests/e2e/faltantes-functional-navigation.spec.ts --config playwright.faltantes.config.ts --project=chromium` | exit 0 — **3/3 PASS** (`49.6 s`, Next `PID 19700` en `127.0.0.1:51625`) |
| Limpieza de proceso y BD | `Get-Process -Id 19700 -ErrorAction SilentlyContinue` + `database.close()` en `finally` | exit 0 — proceso ausente y base desechable eliminada |

## Checkpoint CF-05.d/e/f

- `CF-05.d` (Compras): 3/3 E2E reales + separación crear/aprobar/pagar.
- `CF-05.e` (RH): 3/3 E2E reales + 24/24 unitarias + sin fuga salarial + autoservicio separado.
- `CF-05.f` (Navegación): 3/3 E2E reales en escritorio y móvil + `403` servidor + 42/42 unitarias.
- Pendiente para cerrar `CF-05`: `CF-05.g` (inventario y cobertura completa de las rutas API funcionales restantes) y prueba integrada del padre `CF-05` (incluyendo `OWNER` y `OPERACIONES`).
