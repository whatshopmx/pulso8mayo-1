# CF-06 — Aceptación de perfiles de sucursal (`GERENTE` y `SUPERVISOR`)

Fecha: 2026-12-05. Rama: `chore/faltantes-acceptance` (post `542412bd`).
Build verificado: `next build` 472/472 rutas (`BUILD_ID: TDbFOJ2Tmt0yOK5ZXj0FR`, sin cambios de código de aplicación desde `CF-05`).
Suite E2E: `tests/e2e/faltantes-sucursal.spec.ts` ejecutada en Chromium real contra servidor Next.js de producción + Better Auth + Neon aislado (`ep-cold-morning-bewqoz3o`, baseline `0158`).

## Fixture sembrado (sin respuestas vacías)

- Empresa única con 2 sucursales activas: **Sucursal Norte (`branchA`)** y **Sucursal Sur (`branchB`)**.
- 4 usuarios reales con credenciales Better Auth:
  - `GERENTE` asignado a `branchA`
  - `SUPERVISOR` asignado a `branchB`
  - `EMPLEADO A` en `branchA` con `employee_profiles` (`Cocina Norte`, CURP/RFC) y `employee_contracts` (`baseSalary: 1450000`)
  - `EMPLEADO B` en `branchB` con `employee_profiles` (`Piso Sur`, `curp: SUPB900101HDFRRL01`, `rfc: SUPB900101AB1`) y `employee_contracts` (`baseSalary: 1850000`)

## Resultados por perfil

| Perfil | Acceso positivo (sucursal propia, no vacío) | Rechazo cruzado / redacción / efectos | Logout / revocación / error recuperable | Resultado |
|---|---|---|---|---|
| **`GERENTE` (Sucursal Norte)** | `GET /api/employees?branchId=branchB` -> `200`, `data.length > 0`, contiene `empA` y excluye `empB`; `GET /api/employees/{empA}` -> `200` sin tokens/passwords | `GET /api/employees/{empB}` -> `403`; `PUT /api/employees/{empB}` -> `403` (BD intacta: `Piso Sur`); `POST /api/payroll/run` -> `403`; `POST /api/finance/commission-rates` -> `403` | `PUT /api/finance/cash-flow/assumptions` inválido -> `400` y sesión sigue viva (`200`); `POST /api/auth/sign-out` -> `200`, API posterior `401` y `/dashboard` redirige a `/sign-in` | **PASS** |
| **`SUPERVISOR` (Sucursal Sur)** | `GET /api/employees?branchId=branchA` -> `200`, `data.length > 0`, contiene `empB` y excluye `empA`; `GET /api/employees/{empB}?includeSalary=true&includeContracts=true` -> `200` | Salario (`1850000`), `CURP` (`SUPB900101HDFRRL01`), `RFC` (`SUPB900101AB1`) y tokens **redactados** en listado y detalle; `GET /api/employees/{empA}` -> `403`; `PUT /api/employees/{empB}` -> `403` (BD intacta); `PUT cash-flow/assumptions` -> `403`; `POST payroll/run` -> `403` | Eliminación de sesión en BD (`sessions`) bloquea inmediatamente `GET /api/employees` -> `401` sin fuga de datos | **PASS** |

## Verificación ejecutada

| Comprobación | Comando | Resultado |
|---|---|---|
| E2E Playwright (`CF-06`) | `node --use-system-ca node_modules/@playwright/test/cli.js test --config playwright.faltantes.config.ts --project=chromium tests/e2e/faltantes-sucursal.spec.ts` | **2/2 PASS (`46.2s`)**, limpieza de PID y esquema aislado verificada |
| ESLint | `node node_modules/eslint/bin/eslint.js tests/e2e/faltantes-sucursal.spec.ts` | **0 errores, 0 warnings** |

## Límites

- `CF-06` y `Checkpoint CF-04–06` quedan **cerrados `[x]`**. El autoservicio de colaborador (`EMPLEADO`) y solo lectura (`READONLY`) corresponde a `CF-07`.
