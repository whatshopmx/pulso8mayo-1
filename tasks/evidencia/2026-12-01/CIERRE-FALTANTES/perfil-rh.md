# CF-05.e — Recorrido de RH (`RH` vs denegaciones/redacción `FINANZAS`/`COMPRAS` y autoservicio propio)

Fecha: 2026-12-04. Base: `73d963d4` (`chore/faltantes-acceptance`) + `app/api/employees/route.ts` + `app/api/employees/[id]/route.ts` + `tests/e2e/faltantes-rh-profile.spec.ts`.
Build verificado: Next.js `16.1.6` (Turbopack + TypeScript), `BUILD_ID: 4ANhVTmsbvQy5gfQugT8e` (**472/472 páginas**, exit 0).
Estado: **aceptado en recorrido integrado real (V2/V3)** sobre `/dashboard/employees` y `/api/employees` (`GET`, `POST`, `[id]` `GET`/`PUT`/`DELETE`). No declara cerradas las demás rutas laborales/nómina ni el padre `CF-05` (pendientes `CF-05.f/g`).

## Cambios de aplicación

1. **Directorio de empleados (`app/api/employees/route.ts`):**
   - `GET` y `POST`: cuando el `ADMIN` porta perfil funcional persistido, exigen `employees:read` / `employees:create` (`RH` permitido con `employees:read_salary`; `FINANZAS` y `COMPRAS` rechazados `403` sin consultar directorio ni exponer salarios).
2. **Expediente individual y autoservicio (`app/api/employees/[id]/route.ts`):**
   - `GET`: conserva el autoservicio propio (`isSelf = auth.user.id === id`) separado del acceso administrativo. Para consultar a terceros (`!isSelf`), exige `employees:read` (`RH` permitido con salario; `FINANZAS` y `COMPRAS` rechazados `403` sin fuga de CURP/salario).
   - `PUT` y `DELETE`: exigen `employees:update` / `employees:delete` cuando el `ADMIN` porta perfil funcional (`RH` permitido en `PUT`; `FINANZAS` y `COMPRAS` rechazados `403` sin mutar BD).

## Recorrido integrado comprobado (Next producción + Chromium + Better Auth + Neon aislado)

| Caso E2E | Resultado | Oráculo y efectos |
|---|---|---|
| `RH` Empresa A (UI + API + salario + actualización SQL + denegación cruzada) | **PASS** (12.9 s) | Login real `/sign-in`; `/dashboard/employees` muestra `Juan Perez Cocina`; `GET /api/employees/[id]?includeSalary=true&includeContracts=true` → `200` con salario `48500` centavos; `PUT` actualiza `position` a `"Jefe de Cocina"` verificado en SQL `employee_profiles`; `GET /api/budgets` → `403` y `GET /api/inventory/purchase-orders` → `403`. |
| `FINANZAS` y `COMPRAS` Empresa A (denegación sin fuga + autoservicio propio) | **PASS** (7.9 s) | Incluso enviando cabeceras manipuladas `x-functional-profile: RH` y `x-user-role: OWNER`: reciben `403` en `GET /api/employees`, `403` en `GET /api/employees/[tercero]?includeSalary=true` (sin CURP `PEJU900101HDFRRL01` ni salario `48500`), `403` en `PUT` (SQL intacto en `"Jefe de Cocina"`), y **`200`** en autoservicio propio (`GET /api/employees/[self]`). |
| `RH` Empresa B (aislamiento entre empresas) | **PASS** (13.9 s) | Login real en Empresa B; `GET /api/employees` no contiene empleados ni salarios de Empresa A; `GET /api/employees/[id-empresa-A]` falla (`>= 400`) sin exponer salario. |

## Verificación ejecutada

| Comprobación | Comando | Resultado |
|---|---|---|
| Regresión unitaria empleados | `node node_modules/vitest/vitest.mjs run tests/unit/employees/employees-auth.test.ts --maxWorkers=1` | exit 0 — **24/24 PASS** |
| ESLint CF-05.e | `node node_modules/eslint/bin/eslint.js app/api/employees/route.ts app/api/employees/[id]/route.ts tests/e2e/faltantes-rh-profile.spec.ts` | exit 0 — **0 errores** (3 warnings preexistentes en `[id]/route.ts`) |
| Build de producción Next + TS | `$env:NODE_OPTIONS='--max-old-space-size=6144'; node node_modules/next/dist/bin/next build` | exit 0 — **472/472 páginas** (`BUILD_ID: 4ANhVTmsbvQy5gfQugT8e`) |
| E2E real Chromium (`CF-05.e`) | `node --use-system-ca node_modules/@playwright/test/cli.js test tests/e2e/faltantes-rh-profile.spec.ts --config playwright.faltantes.config.ts --project=chromium` | exit 0 — **3/3 PASS** (`1.3m`, Next `PID 22028` en `127.0.0.1:60989`) |
| Limpieza de proceso y BD | `Get-Process -Id 22028 -ErrorAction SilentlyContinue` + `database.close()` en `finally` | exit 0 — proceso ausente y base desechable eliminada |

## Límites

- Acredita el recorrido representativo de personal/salarios (`/dashboard/employees` + `/api/employees` y `[id]`) y separación de autoservicio propio en entorno aislado.
- Las rutas restantes de nómina/asistencia/vacaciones (`/api/payroll/*`, `/api/vacations/*`, `/api/leave/*`, etc.) se inventarían y cubren en `CF-05.g`.
