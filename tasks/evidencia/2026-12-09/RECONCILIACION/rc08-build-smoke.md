# RC-08.l — Build actual y smoke integrado

Fecha: 2026-12-10. HEAD a252a983 + árbol compartido, con el ajuste de fixture de esta ficha. Los cambios locales previos de UI y options.env del helper Next se conservan fuera del commit; estos resultados describen ese árbol, no un checkout limpio ni el despliegue.

## Compilación

- `pnpm.cmd exec tsc --noEmit --incremental false`, NODE_OPTIONS max-old-space-size=6144: exit 0, sin diagnósticos. El log anterior conservado mostraba 31 diagnósticos en once archivos antes de los incrementos RC-08.
- `pnpm.cmd run build`, NODE_OPTIONS max-old-space-size=6144 --use-system-ca, con red permitida para Geist: exit 0. Inicio 11:53:37, fin 12:03:46, zona -06:00. Build ID **VeOrISCHa47gPje2kG-qy**. [Resultado](rc08-build-after-fixes-result.json), [log](rc08-build-after-fixes.log). Se conservan los intentos fallidos iniciales de red/exports.

## Esquema y sesión

El primer smoke falló 2/2 en el seed: branches.branch_type no existe en 0158. Se aplica el SQL real 0200 exclusivamente al database desechable de faltantes-fixtures, dentro de su try/finally y antes del seed. No se cambia el snapshot histórico, el helper genérico ni ninguna base compartida. Es **0158 + 0200**, no todo el esquema actual.

Comando: `node --use-system-ca node_modules/@playwright/test/cli.js test tests/e2e/faltantes-smoke.spec.ts --config=playwright.faltantes.config.ts --project=chromium`.

- Dentro del sandbox, los dos casos pasaron pero el cierre de Next falló: taskkill retornó 1 y la espera de exit venció. Se reprodujo y diagnosticó temporalmente; se retiró el diagnóstico sin alterar la lógica del helper.
- Fuera del sandbox, **2/2, exit 0, 1.3 min**, con el mismo build y fixture. Next PID 14828, puerto 52702. Login UI real, Better Auth real, API sucursales real, sesiones SQL, logout y dos tenants. No se interceptan respuestas ni se usan credenciales operativas.
- Seed se ejecuta dos veces con conteos 2 usuarios/2 cuentas/2 empresas/3 sucursales. Proveedores externos deshabilitados por el fixture. El smoke valida sesión/sucursales; no acredita otras vistas, permisos por perfil, runtime restringido general ni aceptación operativa.
- Cierre confirmado por el helper (proceso/puerto) y [registro de DB/rol](rc08-smoke-cleanup.json): databaseCreated=false, roleCreated=false, closed=true. [RED](rc08-smoke-before.log), [sandbox](rc08-smoke-sandbox.log), [GREEN](rc08-smoke-green.log).
- ESLint del fixture y diff dirigido: exit 0.

## Regresión global pendiente

`pnpm.cmd run test:unit --maxWorkers=1 --pool=threads`: exit 1, 473 archivos; **447 pasan/26 fallan; 4298 pruebas pasan/85 fallan/1 skipped/1 todo**, 1465.49 s. [Log completo](rc08-unit-suite.log). No se presenta la suite global como aprobada. RC-08.m compara los mismos 26 archivos con ffaa05e5 en worktree aislado para separar antecedentes y regresiones antes de cerrar RC-08.

VDOC actual: 239 filas, 86 tareas base, 128 hijos, 214 aceptadas documentales, cero errores. Sin promociones de aceptación operativa.
