# RC-08.g — Puente de mix POS con contratos actuales

Fecha: 2026-12-10. Base `6d822f5e` + árbol compartido. Incremento: ruta upload y prueba del productor POS. No modifica parser, writer de stock ni esquema.

El puente leía parsedSheet.rows aunque el parser entrega rowCount/csvText; esperaba guessed.product/quantity en lugar de recipeRef/quantitySold y enviaba actorId/filas crudas al writer, cuyo contrato exige userId/NormalizedSaleRow[]. También esperaba created en lugar de inserted/updated/skipped. El catch ocultaba todo y el mix no llegaba a sincronizarse.

- RED: ampliación de sales-cut-upload-pos.test.ts, exit 1, **3 fallos/10 pasan**. El CSV real no llegaba al writer, la respuesta no reconocía actualización/reintento ni exponía la falla parcial.
- Corrección: parsear el csvText y delimiter reales con SalesIngestService.buildRows y día efectivo del preview; reutilizar writer existente con userId y filas normalizadas. La resolución de catálogo queda en su transacción; se retira el lookup previo independiente. Namespace estable del writer por defecto, sin filename ni fecha UTC inventados.
- syncedItemCount cuenta insertados+actualizados; un lote ya aplicado con skipped conserva salesEntriesSynced=true y count=0. salesSyncErrors es campo aditivo: errores por fila o mensaje público de infraestructura, sin detalles de conexión. Si normalización falla, no se aplica un mix parcial; el corte ya registrado conserva resultado propio.
- GREEN final: `pnpm.cmd run test:unit tests/unit/sales/sales-cut-upload-pos.test.ts tests/unit/finance/sales-cut-bridge.test.ts --maxWorkers=1 --pool=threads`: exit 0, **2 archivos/17 casos**, 4.41 s. Cuatro nuevos usan parser/normalizador CSV reales y writer simulado; verifican cents/día/actor, actualización/reintento, falla del writer sin filtración y fila inválida sin aplicación.
- ESLint dirigido exit 0, sin errores/warnings; diff dirigido sin whitespace. Estas pruebas no certifican stock/DB/R2 reales: esos servicios conservan su evidencia propia y la aceptación integrada RC-08/AF.

El corte y el mix siguen siendo resultados separados; no se promete atomicidad conjunta que los servicios actuales no tienen. El alcance de API/proveedor POS remoto no cambia.
