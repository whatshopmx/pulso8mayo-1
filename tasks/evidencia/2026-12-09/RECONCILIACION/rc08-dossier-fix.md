# RC-08.a — Dossier conectado al esquema real

Fecha: 2026-12-10. Base `842fe370` + árbol compartido. Incremento: ruta de dossier y su prueba; no cambio de esquema ni datos operativos.

El build reprodujo imports inexistentes `civilProtectionExtinguishers` y `civilProtectionExits`. La prueba anterior solo buscaba esos nombres en texto y por eso no detectaba el fallo. Se reemplaza por tres escenarios que importan el esquema real, ejecutan las consultas de la ruta con PGlite y generan PDF real. Auth/validación de sucursal y proveedores de reportes son límites simulados: no se presenta esta prueba como sesión HTTP real ni RLS nativo.

- RED: `pnpm.cmd run test:unit tests/unit/compliance/audit-dossier.test.ts --maxWorkers=1 --pool=threads`: exit 1, 2 fallos/1 pasa. JSON y PDF devolvían 500 al consultar una tabla `undefined`.
- Corrección: usar `extinguisherInspections` y `exitChecklistItems`, conservar filtros empresa/sucursal y proyectar solo columnas del resumen. Los conteos corresponden a registros de inspección/checklist, sin inventar inventario físico de equipos.
- GREEN del mismo comando: exit 0, **3/3**, 4.85 s. Filas de otra empresa/sucursal no aumentan el resumen; cantidades conocidas se verifican; PDF inicia `%PDF-`; rol EMPLEADO recibe 403.
- `pnpm.cmd exec eslint app/api/compliance/audit-dossier/route.ts tests/unit/compliance/audit-dossier.test.ts`: exit 0 tras tipar explícitamente el handler de prueba, sin cambiar comportamiento.
- `git diff --check` dirigido: exit 0. El build global todavía conserva el import inexistente `payrollItems` en SAT; se resuelve en un incremento distinto antes de aceptar RC-08. No se declara compilación global verde por esta corrección focal.

No se modifican plantillas NOM ni cálculo de reportes por este incremento. La corrida integrada del arnés y la aceptación por filas siguen pendientes.
