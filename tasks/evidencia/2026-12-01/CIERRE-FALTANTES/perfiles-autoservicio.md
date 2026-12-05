# CF-07 — Aceptación de autoservicio (`EMPLEADO`)

Fecha: 2026-12-05. Rama: `chore/faltantes-acceptance` (post `db6091c8`).
Build verificado: `next build` 472/472 rutas (`BUILD_ID: TDbFOJ2Tmt0yOK5ZXj0FR`, sin cambios de código de aplicación desde `CF-05`).
Suite E2E: `tests/e2e/faltantes-autoservicio.spec.ts` ejecutada en Chromium real contra servidor Next.js de producción + Better Auth + Neon aislado (`ep-cold-morning-bewqoz3o`, baseline `0158`).

## Fixture sembrado (misma sucursal, datos reales no vacíos)

- 1 empresa, 1 sucursal (`Sucursal Única`).
- 2 colaboradores (`EMPLEADO`) en la **misma sucursal**, ambos con `employee_profiles` (CURP, RFC, puesto, departamento) y `employee_contracts` (`baseSalary: 1200000` para `emp1`, `1950000` para `emp2`).

## Resultados verificados

| Caso | Comprobación | Resultado |
|---|---|---|
| **Autoservicio propio (`emp1`)** | `GET /api/employees/{emp1}` (`200`, contiene nombre propio), `GET /api/employees/{emp1}/contracts` (`200`, contiene salario propio `1200000`), `GET /api/employees/{emp1}/{benefits,documents,training}` (`200`), `GET /api/vacations?userId={emp1}` (`200`), `GET /api/overtime/requests?userId={emp1}` (`200`), `/dashboard/profile` sin `403` | **PASS** |
| **Aislamiento frente a compañero (`emp2`, misma sucursal)** | `GET /api/employees` (`403`), `GET /api/employees/{emp2}` (`403`, sin fuga de email/salario/CURP/RFC), `GET /api/employees/{emp2}/{contracts,benefits,documents,training}` (`403`, sin `1950000`), `PUT /api/employees/{emp2}` (`403`, BD intacta: `Caja`) | **PASS** |
| **Coherencia API + URL en nómina y funciones sensibles** | `POST /api/payroll/run` (`403`), `GET /api/payroll/aguinaldo` (`403`), `PUT /api/finance/cash-flow/assumptions` (`403`); URLs directas `/dashboard/labor/payroll` y `/dashboard/finance` -> `403 · Acceso denegado` | **PASS** |
| **Sesión expirada (`emp1`)** | `sessions.expiresAt` expirado en BD -> `GET /api/employees/{emp1}` devuelve `401` sin email ni salario residuales | **PASS** |
| **Logout explícito (`emp2`)** | `POST /api/auth/sign-out` (`200`) -> `GET /api/employees/{emp2}` devuelve `401` sin datos residuales y `/dashboard/profile` redirige a `/sign-in` | **PASS** |

## Verificación ejecutada

| Comprobación | Comando | Resultado |
|---|---|---|
| E2E Playwright (`CF-07`) | `node --use-system-ca node_modules/@playwright/test/cli.js test --config playwright.faltantes.config.ts --project=chromium tests/e2e/faltantes-autoservicio.spec.ts` | **2/2 PASS (`51.0s`)**, limpieza de PID y esquema aislado verificada |
| ESLint | `node node_modules/eslint/bin/eslint.js tests/e2e/faltantes-autoservicio.spec.ts` | **0 errores, 0 warnings** |

## Límites

- `CF-07` queda **cerrado `[x]`**. Con `CF-05`, `CF-06` y `CF-07` cerrados, quedan aceptados los tres bloques de perfiles de acceso (corporativos, sucursal y autoservicio). Próximo paso: `CF-08` (M01: Organización y configuración del grupo).
