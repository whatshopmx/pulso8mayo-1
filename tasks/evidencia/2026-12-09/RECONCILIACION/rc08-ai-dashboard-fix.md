# RC-08.f2 — Aprobación y recaptura AI del dashboard

Fecha: 2026-12-10. Base `ce655076` + árbol compartido. Ruta y prueba focales; sin notificaciones reales.

Se sustituye checkProgress privado por recalculateProgress público, y workflow_assigned inexistente por workflow_assignment del contrato de routing-policy/dispatcher. No se alteran roles ni filtros de tenant/sucursal.

- RED con la prueba nueva de la ruta: exit 1, 2 fallos/1 pasa. Aprobación devuelve 500 al invocar el método privado; recaptura produce el evento no soportado.
- Corrección de dos líneas en la ruta; se reemplaza la prueba de búsqueda de strings por SQL real PGlite. Sesión, recálculo y envío son límites simulados; la prueba no acredita finalización del motor ni transporte remoto.
- GREEN: `pnpm.cmd run test:unit tests/unit/workflows/ai-verifications-api.test.ts tests/unit/whatsapp/evidence-processor.test.ts tests/unit/workflows/verification-verdict.test.ts --maxWorkers=1 --pool=threads`: exit 0, **3 archivos/31 pruebas**, 14.31 s. Tres nuevas verifican status/actor/JSON persistidos, recaptura y destinatario/evento, y empresa ajena/empleado sin mutación.
- `pnpm.cmd exec eslint app/api/dashboard/ai-verifications/route.ts tests/unit/workflows/ai-verifications-api.test.ts`: exit 0, 0 errores/1 warning any preexistente. Diff dirigido sin whitespace.

RC-08.f queda cubierto en sus dos incrementos focales. RC-08 y el checkpoint de aplicación permanecen abiertos hasta tipos/build/Next y las demás dependencias, sin atribuir a estas pruebas una aceptación operativa.
