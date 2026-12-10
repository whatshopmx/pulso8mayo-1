# RC-08.c — Descansos con tenant de la sucursal

Fecha: 2026-12-10. Base `062474d2` + árbol compartido. Incremento: ruta breaks y dos pruebas, sin migración.

El esquema shift_sessions tiene branch_id/user_id y no company_id. Sus cuatro referencias a shiftSessions.companyId generaban SQL inválido. La aserción histórica de hr-idor exigía justamente ese texto erróneo; se retira esa comprobación y la sustituye breaks-runtime.test.ts, que ejecuta las rutas GET/POST/PUT y SQL real PGlite con esquema canónico. La sesión/tenant se simula; no es aceptación de login HTTP/RLS nativo.

- RED: `pnpm.cmd run test:unit tests/unit/labor/breaks-runtime.test.ts --maxWorkers=1 --pool=threads`: exit 1, 4/4 fallan; consultas parent con `and = $2` por columna undefined, respuestas 500.
- Corrección: subconsulta de branches por companyId en parent y update transaccional; se conservan propiedad del empleado y alcance del rol. El parent proyecta solo campos utilizados, sin solicitar otras columnas de sesión innecesarias.
- GREEN: `pnpm.cmd run test:unit tests/unit/labor/breaks-runtime.test.ts tests/unit/labor/hr-idor.test.ts tests/unit/labor/attendance-sync.test.ts --maxWorkers=1 --pool=threads`: exit 0, **3 archivos/8 pruebas**, 9.55 s. Cuatro escenarios nuevos verifican resultado durable, 30 minutos sincronizados y ningún efecto en breaks ajenos; otras cuatro son regresiones históricas de texto, no sumarlas como integración.
- `pnpm.cmd exec eslint app/api/breaks/route.ts tests/unit/labor/breaks-runtime.test.ts tests/unit/labor/hr-idor.test.ts`: exit 0, sin errores/warnings. Diff dirigido sin whitespace.

El control global de tipos/build sigue abierto por las otras incompatibilidades RC-08. No se agrega company_id al esquema para esconder el error ni se eliminan condiciones de tenant. No hubo DB remota ni datos operativos en esta corrección.
