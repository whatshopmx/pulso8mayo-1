# RC-09 — Revalidación de permisos funcionales

Actualización: 2026-12-12. Base documental inicial `c6944e09`; aplicación actual `3a2c2ac7` + árbol compartido. **Parcial: RC-09.a/b/c completados; faltan escrituras/segregación, redacción e inventario final de rutas.** Ninguna aceptación operativa ni fila 19.* se promueve.

## RC-09.a — Contrato y cobertura actuales

Comando nuevo: `pnpm.cmd run test:unit tests/unit/security/functional-profiles-policy.test.ts tests/unit/security/functional-profiles-enforcement.test.ts tests/unit/security/functional-route-coverage.test.ts --maxWorkers=1 --pool=threads`.

Resultado: exit 0, **3 archivos / 17 pruebas**, 2.42 s. Política de FINANZAS/COMPRAS/RH, aplicación de perfil persistido y ratchet del inventario actual pasan sus aserciones. Este resultado es V1; no reemplaza sesiones reales, autorización de cada acción ni recorrido UI/API/DB. El total de rutas de la ficha histórica (127) conserva su fecha y no se usa como umbral universal.

Se reutilizan como antecedentes de integración las fichas CF-05.c/d/e/f/corporativos, CF-06 y CF-07, con las versiones y límites registrados en [estado-cf.md](estado-cf.md). Los cambios locales ajenos en sidebar/layout/finanzas no se incorporan en este incremento ni se dan por verificados por pruebas puras.

## Pendiente integrado

RC-08 está cerrada. El primer recorrido de seis sesiones se completó en RC-09.b; faltan perfil inválido, escrituras/segregación y redacción con datos sintéticos. No confundir el LOGIN dueño del fixture de auth con solución del runtime operativo.

Verificación documental: `git diff --check` dirigido. Sin cambio de código de aplicación; no se repiten tipos/build por esta ficha. La parte integrada continúa pendiente en el checklist.

## RC-09.b — Seis sesiones corporativas reales

RED: faltantes-corporativos con max-failures=1, exit 1; branch_type faltaba en el seed de branches del baseline 0158, antes de autenticar. Base/rol eliminados, closed=true. Se aplica únicamente la migración 0200 al database desechable de este spec, como en el smoke RC-08; la tabla auxiliar de perfiles conserva su DDL explícito. [Log RED](rc09-fixture-red.log).

GREEN: `node --use-system-ca node_modules/@playwright/test/cli.js test tests/e2e/faltantes-corporativos.spec.ts --config=playwright.faltantes.config.ts --project=chromium --max-failures=1`: **2/2, exit 0, 1.6 min**, build **7fXEga4V3JHzGHdbGxyXs**, seis actores y dos empresas. [Log](rc09-corporate-green.log), [limpieza](rc09-corporate-cleanup.json).

OWNER/OPERACIONES conservan lecturas corporativas; OWNER de Empresa B no ve empleados de A ni obtiene su empleado por ID. FINANZAS tiene sus lecturas y recibe 403 en Compras/RH; COMPRAS tiene proveedores/recepción/cost-centers y recibe 403 en Finanzas/RH; RH tiene personal/leave/overtime y recibe 403 en Finanzas/Compras. Las URLs directas ajenas muestran 403. ADMIN sin fila de perfil sigue siendo OPERACIONES según el contrato existente.

Next, Better Auth, PostgreSQL y los perfiles persistidos son reales; no hay interceptores de HTTP ni usuarios operativos. Proveedores externos deshabilitados, fixture 0158 + 0200 con auth dueño y restricción de endpoint. ESLint del spec exit 0. No acredita todavía perfil inválido, acciones de escritura/segregación ni redacción salarial; se continúan en hijos de RC-09.

## RC-09.c — Perfil persistido inválido y ausencia explícita

Se añade un caso de inyección de perfil INEXISTENTE sólo en el actor/empresa desechables. La sesión real conserva id/companyId/role=ADMIN y expone ese perfil persistido; tres APIs y tres URLs de Finanzas/Compras/RH responden 403. Se restaura el perfil al finalizar y el contexto del navegador se cierra incluso si esa restauración falla. No se modifican permisos ni autenticación de la aplicación.

El caso OPERACIONES comprueba además que la identidad real es ADMIN sin propiedad functionalProfile y conserva el acceso legado previsto; no confunde ausencia con un valor inválido. El caso nuevo aislado pasó 1/1; el spec corporativo completo posterior pasó **3/3, exit 0, 2.3 min** con el mismo build, más ESLint exit 0. [Log completo](rc09-identity-green.log), [limpieza](rc09-identity-cleanup.json). Los datos corruptos se inyectan en la tabla auxiliar del fixture: no se afirma que la escritura normal de producción los acepte.
