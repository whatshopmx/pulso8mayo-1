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

## Límites pendientes

No se conoce el commit desplegado originalmente. Faltan la regresión HTTP con sesiones sobre runtime independiente, la prueba de todas las cuentas, el ensayo de reparación en una base dedicada externa y el cierre de los criterios completos de cada tarea. No se aplicó reparación ni reset al sitio público. SA-09 y posteriores siguen en implementación; ninguna casilla global debe interpretarse como auditoría cerrada.

Durante el primer ensayo previo se intentó contactar FiscalAPI desde la fase 18; las peticiones fallaron por validación TLS. Se retiró esa invocación automática y los ensayos posteriores verifican que no se llame. No se afirma que aquel ensayo inicial careciera de intentos externos.
