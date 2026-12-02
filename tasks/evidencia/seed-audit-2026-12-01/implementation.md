# Implementación incremental — 2026-12-02

Entorno: checkout local en `chore/faltantes-acceptance`. Estos cambios no están desplegados en Netlify. Se preservaron los cambios ajenos de comunicaciones y faltantes.

| Bloque | Commits | Evidencia disponible |
|---|---|---|
| Alcance de lectura y escritura | `3d95896c`, `82fa07fe` | Guardas por empresa/sucursal/usuario; rechazos de cambio de estado sin ejecución completada. |
| Entradas de seed y efectos externos | `7d20911c`, `a32924cb` | Fases sin ejecución directa; timbrado automático retirado; spies de Inngest, nómina y CFDI. |
| Vencimiento y reparación | `503f86ba`, `bcf07f52`, `cec1b34b` | Regla compartida; reconciliación transaccional por empresa con dry-run; fechas ausentes verificadas en Postgres aislado. |
| Indicadores y navegación | `1fe0f826`, `1fba50e5` | Envelope validado, errores recuperables, navegación por ID de instancia. |
| Lectura por rol | `f10ca718`, `d365912b` | Capacidad `canReview` del servidor; READONLY sin decisiones de aprobación. |
| Lista acotada | `d323d2a0` | Páginas de 25, filtros en SQL, orden por vencimiento/fecha/ID, nombre de plantilla y vencimiento opcional. |

## Verificación del bloque de tareas

- `pnpm test:unit tests/unit/workflows/assignment-reconciliation.test.ts tests/unit/workflows/assignment-scope.test.ts tests/unit/workflows/assignment-state.test.ts`: **39 pruebas verdes**.
- `pnpm exec playwright test --config playwright.seed-audit.config.ts` antes del bloque P&L: **9 pruebas verdes** de indicadores, navegación, revisión y paginación con 121 tareas. Componentes reales y CSS compilado, respuestas HTTP controladas; no prueba sesiones ni RLS de Netlify.
- `pnpm test:unit tests/unit/seed-integration.test.ts --testTimeout 360000`: **1 prueba verde**, dos ejecuciones completas del seed sobre PGlite, 135.75 s. Incluye lecturas reales del servicio, aislamiento, conteos y asignación sin fecha. La ejecución anterior excedió 180 s compartiendo recursos con el build; no se ocultó una aserción fallida.
- ESLint focal de los ocho archivos del bloque: **0 errores**, 6 advertencias existentes en el servicio de asignaciones.
- `PULSO_POS_BROWSER_TEST=1 NODE_OPTIONS=--max-old-space-size=4096 pnpm run build`: **exit 0** (compilación, TypeScript y generación de rutas). Directorio de salida aislado `.tmp/next-pos-browser`; no se sustituyó el servidor de desarrollo del usuario.

Logs locales: `.tmp/seed-audit-2026-12-01/{sa08-unit,assignment-ui-green,seed-null-due-isolated,sa08-lint,build-current}.log`. Capturas revisadas: `stats-fixed.png`, `readonly-fixed.png` en ese directorio. Los archivos temporales no se versionan.

## Finanzas y contrato demo — siguiente incremento local

Commits: `d6b6cff4` (aislamiento de nombres y orden/paginación en Postgres), `4e6eb855` (vista neta, detalle y confianza), `28dae0a1` (reloj y manifiesto).

- Vista neta inmutable: filas, total y CSV usan `salesBase.baseCents`; snapshots sin base neta documentada muestran ausencia, conservando el original. Prueba del caso auditado de Condesa: **41,044,828 centavos** y margen **69.2%**.
- El detalle distingue ventas brutas consultadas de la venta neta de Resultados y explica el IVA; no confunde esa diferencia de base con una actualización de los datos.
- Confianza por sucursal/grupo conserva la procedencia más débil y la **cobertura mínima declarada por renglón**. No se publica un promedio de coberturas sin denominadores. El total sin utilidad disponible muestra ausencia y no cero; porcentajes parciales no usan una base de ventas incompleta.
- `pnl-final-browser.log`: **3 pruebas verdes** de tabla/CSV/detalle, histórico sin base y agregado ponderado con bases netas distintas, procedencia derivada y cobertura del 40%. La regresión previa completa de tareas + finanzas pasó **11 pruebas**; después sólo se repitieron las pruebas afectadas por los cambios nuevos.
- `pnl-final-unit.log`: **56 pruebas verdes** entre contrato/seguridad del seed, vista neta, confianza y detalle financiero. `template-scope-green.log`: **39 pruebas verdes** de asignaciones, incluida la empresa del nombre de plantilla.
- `seed-pagination-integration.log`: **dos seeds completos verdes**, 121.09 s, con comparación entre orden/páginas/conteo contra consultas reales y sin duplicados. Las pruebas usan PGlite y no escriben a Netlify.
- Reloj y manifiesto: `docs/seed-demo-contract.md`. El contexto conserva un ISO inmutable, fecha civil CDMX y versión; prueba límites de día/año, domingo, zonas del proceso y rechazo de fechas inválidas. Las fases que usan `new Date()` siguen pendientes de migración en SA-12.
- Revisión local: se contrastaron denominadores de porcentajes, preservación de snapshots, ausencia frente a cero, empresa de joins y límites de las pruebas. Capturas del P&L revisadas en `.tmp/seed-audit-2026-12-01/pnl-{net,confidence}-fixed.png`. Lint focal de finanzas/contrato: 0 errores.

SA-10b (tarjetas de KPI con cobertura) queda desglosada en el plan. No se da por cerrada SA-10 sólo por corregir la tabla. **Build final: exit 0**, compilación, TypeScript y generación de rutas correctos; log `build-pnl-final.log`. Usa el mismo comando de build aislado y heap de 4 GB descrito arriba. Hubo un intento anterior que falló al descargar Geist/Geist Mono; se repitió con acceso de red aprobado y terminó correctamente. No se cambió la configuración para omitir comprobaciones.

Revisión de cierre local: `git diff --check` sin errores; lint focal de los cambios sin errores (persisten las 6 advertencias preexistentes del servicio de asignaciones). Los únicos cambios de aplicación ajenos que quedan en el árbol son los de comunicaciones y el helper de runtime de ventas; también se conservaron los archivos no rastreados de recepción/faltantes.

## Actuaciones externas pendientes

No se conoce el commit desplegado originalmente. Faltan la regresión HTTP con sesiones sobre runtime independiente, la prueba de todas las cuentas, el ensayo de reparación en una base dedicada externa y el cierre de los criterios completos de cada tarea. No se aplicó reparación ni reset al sitio público. SA-09 y posteriores siguen en implementación; ninguna casilla global debe interpretarse como auditoría cerrada.

Durante el primer ensayo previo se intentó contactar FiscalAPI desde la fase 18; las peticiones fallaron por validación TLS. Se retiró esa invocación automática y los ensayos posteriores verifican que no se llame. No se afirma que aquel ensayo inicial careciera de intentos externos.
