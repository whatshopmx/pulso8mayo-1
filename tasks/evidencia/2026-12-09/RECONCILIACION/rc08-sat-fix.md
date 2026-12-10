# RC-08.b — Constancia con importes canónicos y error explícito

Fecha: 2026-12-10. Base `8155147b` + árbol compartido. Incremento limitado a ruta SAT y prueba; no cambia política fiscal ni habilita timbrado.

La ruta importaba `payrollItems`, inexistente, y sus columnas supuestas grossPay/isrTax/payrollRunId. El catch interno ocultaba cualquier fallo de lectura como ingreso/ISR/neto cero. El build con red habilitada terminó exit 1 y confirmó los tres exports inexistentes (dos del dossier y payrollItems); no quedaron errores de fuentes en ese reintento.

Se reemplaza la prueba que buscaba strings por cuatro escenarios que ejecutan el aggregate SQL real con PGlite y producen un PDF real. Sesión/tenant y metadatos del empleado se simulan; no acredita autenticación HTTP ni RLS nativo.

- RED: exit 1, **2 fallos/2 pasan**. Con recibos por 350000 centavos, ISR 35000 y neto 315000, el PDF mostraba cero; al fallar la consulta también emitía PDF 200.
- Corrección: usar payrollPayslips.totalPercepcionesCents/isrRetenidoCents/netPayCents y join por runId; filtros de empresa/empleado conservados. Fechas civiles string para las columnas SQL date. La consulta vacía conserva coalesce=0; un fallo se propaga al error 500 de la ruta.
- GREEN conjunto: `pnpm.cmd run test:unit tests/unit/finance/sat-certificates.test.ts tests/unit/compliance/audit-dossier.test.ts --maxWorkers=1 --pool=threads`: exit 0, **2 archivos/7 casos**, 12.59 s. Sumas excluyen otro empleado, otra empresa y año previo; empty≠error, PDF válido y EMPLEADO denegado.
- `pnpm.cmd exec eslint app/api/sat/certificates/route.ts tests/unit/finance/sat-certificates.test.ts`: exit 0, 0 errores/5 warnings existentes en la ruta (any y toWords sin uso). No se refactorizan para silenciarlos.
- Diff dirigido sin errores de whitespace. El chequeo global anterior de TypeScript registró 31 diagnósticos en 11 archivos (incluidos tres de SAT); no se atribuye un build verde a estos siete casos. Los otros bloqueos se desglosan en RC-08.c–l antes de reintentar el build.

La suma del documento conserva su criterio temporal original de período dentro del año y no demuestra pago bancario real ni aceptación normativa. El piloto/fiscal/aceptación por fila mantienen sus puertas.
