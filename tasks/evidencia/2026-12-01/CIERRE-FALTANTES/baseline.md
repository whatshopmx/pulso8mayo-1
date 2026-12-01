# CF-01 — Línea base de cierre verificable

Fecha: 2026-12-01. Estado: **aceptado documentalmente**. Autoriza la continuación de CF-02/03; no acepta funcionalidades ni filas operativas.

## Identidad reproducible

- HEAD de aplicación inspeccionado: `fdf6e48dc758301ae5a71855c6748c00e0cbffd5`.
- Rama de origen: `main`; rama de trabajo creada: `chore/faltantes-acceptance`.
- Árbol al inicio: `tasks/plan.md` y `tasks/todo.md` modificados por la planificación anterior; `.claude/settings.local.json` ajeno, sin incorporar.
- Instrucción de ejecución: invocación de `incremental-implementation` después de entregar el plan CF. Se interpreta como aprobación para iniciar los incrementos locales; no autoriza publicaciones ni cambios productivos adicionales.

## Comprobado en esta sesión

| Comprobación | Resultado | Alcance |
|---|---|---|
| `git rev-parse HEAD`, `git branch --show-current`, `git status --short` | exit 0; identidad anterior | Árbol local, no despliegue remoto |
| `pnpm.cmd exec tsx scripts/validate-faltantes.ts` | exit 0: 239 filas, 86 base, 128 hijos, 214 aceptados, 0 errores | Integridad documental exclusivamente |
| `Import-Csv ...2026-11-11.csv` agrupado por `Estado_nuevo` | 98 Implementado en código; 98 Parcial; 39 Base localizada; 1 Sin implementación localizada; 3 Implementado en código con aceptación pendiente | **0/239** con estado Aceptado |
| `git merge-base --is-ancestor 418bde4 HEAD` | exit 0 | El checkpoint QSR es antecesor del código inspeccionado |
| `git diff --name-only 418bde4 HEAD -- lib app components tests scripts drizzle` | 53 archivos | Existen cambios posteriores; no reutilizar el build como certificación del HEAD |
| Lectura del journal local | Última entrada: `0187_inv08_transfer_allocation_receipts` | Archivo local; no es consulta a Neon |

El primer intento del validador dentro del sandbox falló antes de validar con `uv_os_get_passwd ENOMEM`. La repetición autorizada fuera del sandbox terminó correctamente; no se cambió el validador ni se debilitó ninguna comprobación.

## Evidencia histórica conservada

| Fuente | Versión/entorno declarados | Acredita | No acredita hoy |
|---|---|---|---|
| `tasks/qsr-merge-readiness.json` | `418bde4`, copia limpia revisada; datos del 2026-12-01 | Build con TypeScript, 358 archivos/3935 unitarias, lint 0 errores/2396 warnings; 7 navegador con APIs simuladas | Build del HEAD actual, navegador con API real, CI remoto o piloto |
| `.tmp/qsr-merge-ready-build.log` | Copia de revisión QSR | Log local termina con tabla de rutas y Proxy | No contiene certificación nueva del HEAD actual |
| `.tmp/qsr-merge-ready-final-regressions.log` | Copia `.tmp/qsr-merge-review-7c08261` | 3 archivos / 17 pruebas finales, sin fallos | No es la suite completa de 3935; no sumar resultados como pruebas distintas |
| `tasks/evidencia/2026-11-28/OPS-03/README.md` | Base `19ab8f1`; entorno operativo identificado allí | Declara 0156–0182 aplicadas por rol dueño; runtime pendiente en ese checkpoint | No establece el rol efectivo actual |
| `.tmp/qsr-approved-migration-result.json` y paquete QSR | Entorno operativo del paquete, aplicación aprobada posteriormente | Declaran 0185–0187 aplicadas, cantidades preservadas y lectura runtime de asignaciones | No prueban NOBYPASSRLS global ni aislamiento de toda la aplicación |

Los logs `.tmp` son auxiliares locales y no una evidencia durable garantizada en otros checkouts. El paquete QSR versionado se conserva intacto; cualquier nueva aceptación debe tener evidencia versionada propia.

## Resultados reutilizables y repetición necesaria

- Reutilizar contratos de negocio y regresiones QSR como antecedentes; conservar migraciones aplicadas y contenciones de transferencias/sync fiscal. No reaplicar 0156–0187 ni asumir que faltan por leer un documento antiguo.
- CF-02: revisar alcance real de PER/VAL y enlazar las 239 filas a evidencia suficiente o pendientes individuales. Los 214 registros aceptados no equivalen a 214 funcionalidades aceptadas.
- CF-03: verificar roles efectivos, membresías, propiedad, contexto de pool y aislamiento. La lectura runtime de transferencias no resuelve automáticamente la brecha global de OPS-03.
- Antes de aceptar cambios de aplicación: repetir verificaciones focales de APIs/alcance/facturas afectadas desde `418bde4`; tipos, lint y build sobre el HEAD que vaya a aceptarse. No se ejecutan por este incremento exclusivamente documental.
- CF-04–36: obtener recorridos reales de los perfiles, módulos, casos y proveedores; los tests de navegador con respuestas simuladas mantienen su utilidad como regresión UI sin transformarse en aceptación integrada.
- CF-37–41: medir carga concurrente, restauración real y piloto; no sustituirlos por SELECT acotado o SAVEPOINT.
- CF-42: reconciliar estados y límites. La puerta operativa permanece abierta.

## Límites

No se consultó el despliegue ni la base remota para este incremento. No se realizó un build nuevo, carga, restauración, sandbox FiscalAPI ni piloto humano. Los resultados históricos se identifican como tales.
