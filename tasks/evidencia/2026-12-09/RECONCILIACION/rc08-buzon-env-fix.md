# RC-08.i — Entorno normalizado de Buzón

Fecha: 2026-12-10. Base `a98d5685` + árbol compartido. Corrección de una comparación; sin acceso al proveedor ni cambio de credenciales.

FiscalApiConfig.env declara test|production. Buzón comparaba config.env con live, valor que no puede devolver el cliente; con configuración normalizada production y sin variable duplicada denegaba una empresa con credenciales o habilitación explícita.

- RED: tests/unit/finance/buzon-access.test.ts, exit 1, **3 fallos/1 pasa**; configuración production no se trataba como producción. La guarda sandbox existente sí pasa.
- Se compara config.env con production. Se conservan requisitos CSD/FIEL/habilitación y el aislamiento por empresa de sandbox; no se amplían permisos por defecto ni se alteran URLs/clientes fiscales.
- GREEN: `pnpm.cmd run test:unit tests/unit/finance/buzon-access.test.ts tests/unit/finance/fiscal-service-tenant.test.ts --maxWorkers=1 --pool=threads`: exit 0, **2 archivos/8 pruebas**, 3.75 s. Cuatro nuevas usan configuración sintética y no hacen requests de red.
- ESLint y diff dirigidos exit 0, sin errores/warnings. No acredita integración remota FiscalAPI, su operación ni aprobación de datos fiscales. Tipos/build globales siguen en RC-08.
