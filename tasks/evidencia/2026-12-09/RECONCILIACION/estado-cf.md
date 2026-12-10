# RC-05 — Estado reconciliado de la evidencia CF

Fecha de revisión: 2026-12-10. HEAD `8f1f1312711c1dd432da96ffe295aeea6fb5c756` y árbol compartido. **Reconciliación documental aceptada; ninguna aceptación técnica nueva ni operativa nueva.** Las siguientes son declaraciones históricas revisadas, con sus límites. RC-06 las vincula individualmente y AF/RC-09 determina suficiencia por criterio/versión vigente.

## Registro de versión y alcance

Rutas de la tabla relativas a tasks/evidencia/2026-12-01/CIERRE-FALTANTES/.

| CF / ficha | Fecha y versión declarada | Evidencia reutilizable | Límite / decisión actual |
|---|---|---|---|
| CF-03 runtime.md / runtime-catalog.json | 01-dic, base 68853c1f + prueba | Diagnóstico READ ONLY local y 6/6 casos nativos aislados con pool=1 | Dueño/BYPASSRLS en conexión local al operativo y ausencia de pulso_app allí; no inspeccionó proceso publicado. Diagnóstico ya existe; actualizar solo vigencia en RC-07, remediación operativa CF-40. |
| CF-04 harness.md | 02-dic, 73d963d4 + arnés; BUILD_ID PWbW1CYaxezEKnvljblb8 | Next producción + Better Auth + Neon aislado, dos empresas, sesión/logout y limpieza | Baseline 0158, auth inicial con dueño en base desechable y writer especializado restringido. No acredita runtime global ni todas las migraciones posteriores. Reusar arnés en RC-08. |
| CF-05.a perfiles-politica.md | 02-dic, 73d963d4 + matriz | Contrato puro de FINANZAS/COMPRAS/RH y segregación | No demuestra por sí solo persistencia ni API/UI. |
| CF-05.b perfiles-enforcement.md | 02-dic, misma base + autorización común | Perfil persistido y evaluación común, V1 | La propuesta histórica de columna/migración no impone representación final: el cierre de g1 registra user_functional_profiles. Conservar compatibilidad; no crear rol/columna por nota antigua. |
| CF-05.c perfil-finanzas.md | 02-dic, 73d963d4 + cambios; BUILD_ID z0Yj7NccWAcSKetMIkSdW | Recorrido real budgets y denegaciones funcionales | No toda finanza; c indica pendientes posteriores d/e/f/g, no padre abierto perpetuo. |
| CF-05.d perfil-compras.md | 04-dic, misma base + cambios; BUILD_ID FXJreGOvNETRTujclCTO7 | OC real, crear/aprobar/pagar separados | No todos los documentos/compras. |
| CF-05.e perfil-rh.md | 04-dic, misma base + cambios; BUILD_ID 4ANhVTmsbvQy5gfQugT8e | Empleados real, denegaciones/redacción y propio | No todas las rutas RH/nómina. |
| CF-05.f perfiles-navegacion.md | 04-dic, misma base + cambios; BUILD_ID zIbR0u4Ebl5A2vXYNEoez | Sidebar/proxy/URL directa reales y móvil | Menú no reemplaza autorización API; app-sidebar tiene cambios ajenos actuales que RC-09 debe considerar. |
| CF-05.g perfiles-cobertura.md | 04-dic, 73d963d4 + g1–g8 | Ratchet histórico 127/127 rutas; detalles por lote y SENSITIVE en payroll | 127 no es cifra permanente ni todos los endpoints con sesión real. Dice padre abierto antes de OWNER/OPERACIONES; resolución en la siguiente fila. |
| CF-05 perfiles-corporativos.md | 04-dic, post 06702f83; BUILD_ID TDbFOJ2Tmt0yOK5ZXj0FR | Seis sesiones independientes: OWNER A/B, OPERACIONES, tres perfiles; 2/2 E2E | Cierre técnico integrado aislado declarado para CF-05. Prevalece para el hito final respecto al pendiente g, conservando todos los límites de dominio. user_functional_profiles operativo sigue CF-40. |
| CF-06 perfiles-sucursal.md | 05-dic, post 542412bd; mismo BUILD_ID anterior | GERENTE/SUPERVISOR, alcance sucursal, 2/2 E2E declarados | Revisión vigente y cartera real no quedan probadas por piloto. No extender a ocho unidades reales. |
| CF-07 perfiles-autoservicio.md | 05-dic, post db6091c8; mismo BUILD_ID | Propiedad/compañero/solo lectura según ficha y prueba | CF-07 técnico declarado cerrado; no ensanchar capacidades del colaborador. |
| CF-08 M01.md | 05-dic, post e4550630; BUILD_ID _0Lj40lkvL4VqCx0JwYgE | Fichas 01.01–01.06, 2/2 Next reales y 130/130 unitarias declarados | CRUD sucursales/config/auditoría y perfiles tienen antecedentes; política/legales LEG no se aceptan por esos tests genéricos. Datos/8 unidades del grupo real siguen CF-41. |
| CF-10 M03.md | 05-dic, post 32bde772; mismo BUILD_ID de CF-08 | Fichas 03.01–03.07, plantilla/schedule/ejecución/estado completado reales; 2/2 E2E declarados | Efectos 03.07 se apoyan en unitarias de completion/stock-count; no prueba integrada real por cada efecto económico. Rutinización/assignment tienen criterios propios; no sustituirlos por GET vacío. |
| CF-11 M04.md local sin seguimiento | 05-dic, post 831c34ad; mismo BUILD_ID de CF-08; declara 2/2 E2E y 54 unitarias | Existe tests/e2e/faltantes-m04.spec.ts local: login real, captura metadata, revisión segregada y persistencia verificable | No hay ejecución nueva ni commit de esta ficha/prueba por RC-05. Su cierre declarado se conserva como antecedente pendiente de revisar; desgloses de suficiencia debajo. |

Los builds de las fichas no se atribuyen al HEAD actual. Una base corta + árbol local identifica procedencia declarada, no garantiza reconstrucción exacta. RC-08 debe verificar la versión que realmente se use.

## M04: revisión de suficiencia por fila

Se leyó la prueba local completa, sin ejecutarla ni incorporarla. Sus validaciones positivas/negativas de review son reutilizables, pero el título del test no demuestra todos los requisitos listados:

| Fila | Qué comprueba la prueba/ficha | Qué no debe inferirse |
|---|---|---|
| 04.01 Fotos | PATCH de paso PHOTO con URL example.invalid, fila evidence canónica y listado | No demuestra subida/lectura de binario durable ni R2 real. Si forman parte del requisito, mantener brecha de objeto. |
| 04.02 Documentos | GET /api/documents devuelve 200 en otra empresa, más referencia a unitarias generales | Un 200 sin documento sembrado/creado y sin lectura cruzada por ID no prueba archivo/documento durable ni su aislamiento. |
| 04.03 Tickets/referencias | Apoya asociación genérica con unitarias de evidencia por sujeto | No hay ticket/referencia creado/consultado por recorrido integrado; acreditar el criterio específico. |
| 04.04 Temperaturas | PATCH NUMBER con value 3.5 | El oráculo propio de esa prueba verifica reviewState/countEvidence, no relee ese valor exacto; revisar persistencia y validación de temperatura por fila. |
| 04.05 Texto/checklists | PATCH TEXT con valor y estado 200 | No aceptar cualquier checklist solo por campo TEXT; comprobar contenido durable y faltantes/error aplicables. |
| 04.06 AI Verification | POST vacío 400 y GET 405; reglas puras de confidence/verdict referenciadas | No es verificación válida con imagen/proveedor ni aceptación/rechazo AI durable. Proveedor explícito queda externo; contrato/local puede acreditarse aparte. |
| 04.07 Human Review | Auto-revisión 403; inválido/rechazo sin comentario 400; gerente distinto aprueba; SQL actor/fecha; repetir 409; compañero/sucursal denegados | Buen antecedente integrado de revisión; comparar versión, fixture/limpieza y campos de aceptación antes de aceptar hoy. |
| 04.08 Historial | Vacío inicial, metadata aparece tras ejecución, alcances laterales sin nombre ajeno | No acredita automáticamente historial de todos los tipos de evidencia ni permisos de binarios. |

No se exige navegador para cálculos puros. Sí debe haber oráculo de resultado real cuando se afirma persistencia/objeto. AF de M04 conserva estas brechas sin marcar ocho filas cerradas por dos pruebas.

## Corrección de estados anteriores

La investigación del 09-dic resumió que CF-03 y permisos por función aún estaban pendientes. Se agrega actualización fechada, conservando sus resultados de 94 tests como evidencia de esa investigación. Las fichas posteriores demuestran avances técnicos que el resumen omitía; su lectura no acepta runtime publicado ni piloto.

En el tracker de noviembre, el estado de 01-dic y su texto «CF-03 comprobará» quedan como fotografía histórica. RC-06 añadirá estado actual con vínculos y sin alterar la serie histórica de checkpoints.

## Registro de verificaciones nuevas

- Lectura de las 15 fichas de la tabla, sus fechas/bases/builds, límites y referencias; lectura completa de tests/e2e/faltantes-m04.spec.ts.
- git status --short de carpeta CF y prueba M04: ambos M04.md/faltantes-m04.spec.ts continúan sin seguimiento; no se incluyen en este incremento.
- git rev-parse HEAD: 8f1f1312711c1dd432da96ffe295aeea6fb5c756. No se ejecutó prueba Next/DB nueva ni build por RC-05.
- VDOC y muestras de RC-01/02 mantienen su resultado y alcance; no acreditan estos recorridos por mera asociación.

## RC-06 — Inventario individual actualizado el 2026-12-10

Se añaden cinco columnas al inventario CF-02, sin cambiar las quince originales: Tarea_revision, Estado_tecnico_revision, Evidencia_CF_revisada, Brecha_revision y Registro_reconciliacion. Tarea_revision relaciona 237 filas con los 86 lotes AF y 20.1/20.2 con RC-19. Los responsables CF originales siguen intactos.

Clasificación documental nueva: 6 filas con antecedente CF-08, 7 con CF-10, 8 con CF-05/06/07, 8 con ficha/prueba M04 locales pendientes de revisión y 210 pendientes de revisión técnica individual. Las 29 referencias CF no son 29 aceptaciones nuevas. Todas las 239 mantienen su Estado_operativo original pendiente; no se promueve ninguna fila.

Cada Brecha_revision conserva la brecha original y añade el límite concreto cuando hay antecedente CF. En las otras filas, Evidencia_tareas y Registro_HEAD_entorno_comandos siguen apuntando a la evidencia histórica; su falta de revisión vigente queda expresada y la tarea AF identifica quién la revisará. No se inventan resultados ni cambios de negocio.

Los requisitos de los [aguinaldos/días](equivalencias-agu-dias.md), [legal/reformas/P2](equivalencias-legal-p2.md) y [recepción](equivalencias-operacion.md) sin sucesor exacto se conservan como **26 hijos complementarios** G en tasks/todo.md. Sus tablas definen criterio, dependencia y verificación; los hijos de aceptación tocan ficha/pruebas/tracker (máximo cuatro), y las correcciones se abren por separado al reproducir una falla. No hay defecto nuevo de negocio reproducido en estos incrementos documentales.

Verificación RC-06: `git show HEAD:tasks/evidencia/2026-12-01/CIERRE-FALTANTES/inventario-239.csv` + `ConvertFrom-Csv` frente a `Import-Csv` nuevo: **239 filas/239 IDs únicos, quince columnas originales idénticas por ID, veinte columnas finales, dos filas RC-19 y cero errores**. Referencias CF existentes y tarea AF/RC-19 comprobada en checklist para cada ID. `pnpm.cmd exec tsx scripts/validate-faltantes.ts`: exit 0, 239 filas/214 registros aceptados/0 errores documentales. `pnpm.cmd run test:unit tests/unit/faltantes-traceability.test.ts --maxWorkers=1 --pool=threads`: exit 0, **11/11**, 528 ms. `git diff --check` dirigido: exit 0. No se ejecuta build por cambios de documentación. CP-2 revisa RC-04/05/06 y conserva la puerta operativa abierta.
