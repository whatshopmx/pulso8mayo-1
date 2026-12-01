# Línea base SEED-AUDIT-2026-12-01

## Alcance y continuidad

Solicitud de ejecución incremental recibida el 2026-12-01. Base local: `a81e5bd983e2c7665d468bda92a0bf97ff244524`. La auditoría del mismo día conserva la reproducción de cuatro roles y los 13 hallazgos en `docs/audits/2026-12-01-seed-browser-audit.json`. No se identifica aún el commit del sitio Netlify: ningún cambio local se declara desplegado.

El árbol contiene cambios ajenos en comunicaciones y fixtures de integración. Se preservan y se excluyen de los commits de este plan. Los documentos del nuevo plan se guardaron en la sesión anterior y se versionan como punto de partida.

## Solapamiento

El plan general RBAC ya cerró el alcance de `/api/workflows/today` y la política de lectura de ejecuciones en `execution-access.ts`. Las dos rutas de asignaciones seguían comprobando sólo sesión y aceptaban `userId`/`branchId`; no se considera cerrado AUD-01 por los checks del plan general. Se reutiliza esa política y no se introduce otra matriz de roles.

Las pruebas existentes de seed cubren argumentos del reset, plan de fases y fechas, pero no la autoejecución de fases por `require.main` o `process.argv`. El harness `tests/unit/seed-integration.test.ts` usa PGlite y mocks de efectos externos. No demuestra por sí mismo HTTP ni RLS del runtime desplegado.

## Matriz de partida

| Hallazgo | Tarea | Evidencia inicial | Estado |
|---|---|---|---|
| AUD-01 | SA-01 | Browser de la auditoría; regresión de rutas: 17 fallos/18 tests antes del arreglo | Reproducido localmente |
| AUD-02 | SA-03/04 | 71 registros OVERDUE con isOverdue=false; código de agrupamiento/estadísticas | Pendiente |
| AUD-03 | SA-05 | Tarjetas leen el sobre en lugar de data | Pendiente |
| AUD-04 | SA-06 | Browser 404; assignment.id usado como instanceId | Pendiente |
| AUD-05 | SA-11/13 | Browser de fumigación y generador genérico por tipo | Pendiente |
| AUD-06 | SA-14 | BRANCH_OPERATORS ignora sc.role | Pendiente |
| AUD-07 | SA-12/16–19 | Actividad del 29/11 en UI del 01/12; cron no verificado | Pendiente |
| AUD-08 | SA-15/16 | Stock actual y alertas activas contradictorios | Pendiente |
| AUD-09 | SA-09 | sales.cents bruto frente a salesBase neto | Pendiente |
| AUD-10 | SA-10 | Total Completo con tres sucursales aproximadas | Pendiente |
| AUD-11 | SA-07 | READONLY abre historial y recibe 403 en el detalle | Pendiente |
| AUD-12 | SA-03/08 | Completadas vencidas, IDs técnicos y 334 tarjetas | Pendiente |
| AUD-13 | SA-02 | Cuatro fases demo con autoejecución fuera de wrappers | Reproducido por lectura; prueba negativa en preparación |

## Comprobaciones iniciales

- `pnpm test:unit tests/unit/seed-safety.test.ts tests/unit/seed-scenarios.test.ts`: 2 archivos y 5 pruebas aprobadas antes de modificar producción.
- `pnpm test:unit tests/unit/workflows/assignment-scope.test.ts`: RED, 17 fallos y 1 aprobación. Las rutas devuelven 200 en los casos fuera de alcance.
- No se leyó ni publicó ningún valor de conexión/credencial. No se ejecutó seed ni reparación contra una base externa.

## Pendientes de SA-00 y del checkpoint

Identificar versión desplegada y conexión de prueba dedicada con rol runtime independiente, verificar migraciones de esa base y repetir el contrato por HTTP/browser. La contención local puede avanzar con regresiones de rutas y queries sin atribuirle validación externa. SA-00 y SA-01 permanecen abiertos hasta completar la evidencia exigida.
