# Plan nuevo: corrección de seed y funcionamiento observado

**ID:** SEED-AUDIT-2026-12-01 · **Estado:** ejecución incremental en curso; [avances y límites verificados](../tasks/evidencia/seed-audit-2026-12-01/implementation.md).

Avance 2026-12-02: SA-08 cuenta con paginación contrastada contra consultas reales; SA-09 y la parte de tabla de SA-10 tienen regresión de navegador. SA-11 dispone de contexto y manifiesto, con adopción en fases pendiente en SA-12. La auditoría global y los checkpoints siguen abiertos hasta sus verificaciones completas.

Subdivisiones de finanzas: SA-09a cubre la vista neta inmutable; SA-09b explica la conciliación bruto/IVA/neto en el detalle y su regresión de navegador. SA-10a propaga procedencia y cobertura mínima en la tabla y CSV. **SA-10b pendiente (M):** ampliar el contrato de KPIs para transportar cobertura/denominadores y hacer que las tarjetas con insumos parciales o derivados no certifiquen salud. El servicio actual excluye sucursales `NO_DATA` al determinar procedencia y las tarjetas no reciben cobertura; modificar sólo la tabla no cierra SA-10. Archivos previstos: `financial-kpi-types.ts`, `financial-kpi-service.ts`, `financial-kpi-cards.tsx`, una prueba del servicio y una prueba de navegador. Mantener sin cambios los importes y umbrales; verificar cero medido, ausencia, cobertura parcial y conjunto completo.

**Fecha:** 2026-12-01. **Fuente:** [auditoría de los 13 hallazgos](../docs/audits/2026-12-01-seed-browser-audit.json). **Seguimiento:** [checklist](../tasks/todo-auditoria-seed-2026-12-01.md).

## Objetivo

Corregir los 13 hallazgos de la auditoría sin confundir defectos de aplicación con datos demo incoherentes. El resultado debe permitir entrar por rol, encontrar y ejecutar trabajo autorizado, inspeccionar evidencia, reconciliar inventario y entender cifras financieras reproducibles. El seed debe representar hechos conectados y explicables, con actualización segura y controles que detecten inconsistencias al terminar.

Este documento es un plan nuevo. No sustituye los planes RBAC, QSR, CF, finanzas ni recepción de transferencias. SA-00 concilia solapamientos antes de implementar. Una tarea ya resuelta se acredita con commit y prueba; no se vuelve a implementar por estar incluida aquí.

## Evidencia y límites

La auditoría entró con SUPER_ADMIN, GERENTE, EMPLEADO y READONLY. El checkout revisado era `a81e5bd983e2c7665d468bda92a0bf97ff244524`; no se identificó el commit desplegado. El acceso de Pedro a 212 asignaciones de Luisa, los errores 404/403 y las contradicciones de estado/base monetaria son observaciones reproducidas. AUD-13 es análisis estático y no se ejecutó contra una base. La causa del envejecimiento demo es una hipótesis apoyada por las fechas: no hay evidencia para afirmar que Inngest o los cron fallan.

La planificación no ejecuta seeds, reparaciones, migraciones, pagos, timbrado ni envíos. La implementación debe preservar cambios ajenos presentes en el árbol. Una preview será la referencia de verificación antes de actuar sobre el sitio desplegado.

## Decisiones de arquitectura

1. **Autorización en servidor:** reutilizar `lib/workflows/execution-access.ts`, `lib/rbac/resource-scope.ts`, `lib/branch-scope.ts` y contexto de empresa. Consultas y agregaciones se acotan antes de contar/paginar. OWN nunca equivale a BRANCH.
2. **Estado canónico:** una misma regla de vencimiento para seed, API, métricas, agrupamiento y tarjeta. Conservar estados terminales e historial; una inconsistencia histórica requiere reparación idempotente, no un reset.
3. **IDs explícitos:** distinguir asignación, instancia y plantilla en los contratos. No inferir destinos ni nombres a partir de IDs técnicos.
4. **Base monetaria explícita:** usar `salesBase` para neto, bruto e IVA; respetar la procedencia y versión de snapshots históricos. Cobertura, cero medido y ausencia de datos son conceptos diferentes.
5. **Un reloj por ejecución demo:** contexto inmutable CDMX, misma hora para todos los hechos del escenario. No congelar el reloj del producto ni desplazar historia operativa para hacer que una pantalla parezca activa.
6. **Escenarios trazables:** Condesa sana, Polanco con una excepción en revisión y Roma con una corrección cerrada. Se permiten otros casos adversos cuando tengan ID, motivo y resultado esperado. No ajustar cifras para fabricar márgenes atractivos.
7. **Hechos primero:** fuentes operativas → producción/consumos → evidencia/banca/nómina → proyecciones finales → invariantes. No volver a ejecutar consumos al refrescar proyecciones ni recalcular un cierre inmutable.
8. **Refresh demo separado del reset:** actualización incremental en base identificada y dedicada, con bloqueo, claves lógicas e idempotencia; preservar acciones del usuario. Automatización futura sólo tras verificar jobs y separación de entorno.
9. **Pruebas existentes primero:** extender `tests/unit/seed-integration.test.ts` (PGlite), `seed-safety.test.ts` y `seed-scenarios.test.ts`; complementar con Postgres/HTTP reales para RLS, concurrencia y permisos. PGlite no prueba por sí solo el rol runtime desplegado.

## Cobertura de hallazgos

| Hallazgo | Tareas | Resultado de cierre |
|---|---|---|
| AUD-01 | SA-01, SA-20 | Acceso ajeno rechazado en API; prueba entre empresas. |
| AUD-02 | SA-03, SA-04, SA-19 | Ninguna vencida desaparece; reparación idempotente. |
| AUD-03 | SA-05 | Seis indicadores numéricos con error visible. |
| AUD-04 | SA-06 | Instancia correcta y destino por estado/rol. |
| AUD-05 | SA-11, SA-13, SA-19 | Valores/evidencias válidos; revisión explicable. |
| AUD-06 | SA-14 | Responsable elegible o falta de cobertura explícita. |
| AUD-07 | SA-11, SA-12, SA-16–SA-19, SA-21 | Reloj común, refresh seguro y vigencia visible. |
| AUD-08 | SA-15, SA-16, SA-19 | Alertas reconciliadas con lotes/movimientos. |
| AUD-09 | SA-09 | Tabla y CSV usan la misma base neta. |
| AUD-10 | SA-10, SA-19 | Consolidado conserva incertidumbre y cobertura. |
| AUD-11 | SA-07 | Detalle READONLY permitido; escritura denegada. |
| AUD-12 | SA-03, SA-08 | Estado correcto, nombres legibles y paginación. |
| AUD-13 | SA-02, SA-19 | Entrada directa de fases sin escrituras. |

## Dependencias

```text
SA-00 ─┬─ SA-01 → SA-03 → SA-04 / SA-05 → SA-06 → SA-07 / SA-08
       ├─ SA-02 → SA-11 → SA-12 → SA-13 → SA-14
       └─ SA-09 → SA-10
SA-11 → SA-15
SA-10 + SA-13 + SA-14 + SA-15 → SA-16
SA-04 + SA-11 + SA-12 + SA-14 + SA-15 + SA-16 → SA-17 → SA-18
SA-03 + SA-09 + SA-10 + SA-13 + SA-14 + SA-15 + SA-16 + SA-17 → SA-19
SA-01…SA-19 → SA-20 → SA-21
```

El orden de presentación es la secuencia recomendada. Las dependencias detalladas de cada tarea prevalecen sobre el diagrama resumido. Cada incremento debe quedar funcional y verificable. No se asignan agentes ni se ejecuta trabajo paralelo en esta planificación. Si se coordina trabajo en sesiones distintas, finanzas puede avanzar después de SA-00 mientras se corrigen tareas; los cambios de seed y sus proyecciones se integran secuencialmente para evitar escribir sobre los mismos archivos/base.

## Reglas de ejecución y verificación

- Cada tarea S/M limita el cambio previsto a cinco archivos. Las rutas con “nuevo” son propuestas, no archivos que ya existan. Antes de editar, consultar CodeGraph y los tests existentes. Si una ruta requiere más alcance, dividir una subtarea con ID propio, dependencias y aceptación antes de implementarla; no agrupar cambios independientes para conservar una estimación artificial.
- Para lógica y permisos, reproducir el fallo antes del arreglo y conservar una regresión que pruebe comportamiento. Tests focales por tarea; integración para datos y transacciones; browser para recorridos. No escribir tests que sólo repliquen la implementación.
- Usar pnpm. Los comandos que nombran specs nuevos son comandos previstos y sólo se ejecutan una vez creados. `pnpm test:unit <archivo>`, `pnpm test:integration <archivo>` y `pnpm test:e2e <spec>` usan la configuración del repositorio. Toda integración requiere conexión de prueba dedicada validada; nunca sustituirla silenciosamente por la operativa.
- En cada checkpoint correr las suites afectadas, lint de archivos modificados y `pnpm run build`; registrar fallos previos por separado y no declararlos aprobados. La suite amplia relevante y lint completo se ejecutan en el checkpoint final. No repetir builds sin cambios o incertidumbre que lo justifique.
- Todo checkpoint registra task ID, commit, fecha, resultado y evidencia. Revisión humana forma parte del cierre de la fase; este documento no declara que ocurrió ni exige pedir permiso de nuevo para tareas ya autorizadas en una futura implementación.

## Tareas

### Subdivisiones registradas durante la ejecución

- **SA-01b — Escritura de asignaciones:** proteger `assignments/[id]/status` con la política de ejecución y exigir pasos completos antes de marcar COMPLETED. Dos archivos: ruta y `assignment-scope.test.ts`. Depende de SA-01; aceptación: ajena/READONLY rechazadas, incompleta 409 y propia permitida. Verificación: regresión RED (3 fallos) → GREEN (23 pruebas de alcance/escritura).
- **SA-02a — Seed sin timbrado externo:** retirar la llamada a FiscalAPI en fase 18 y bloquearla en el harness. Dos archivos: fase y `seed-integration.test.ts`. Depende de SA-02; aceptación: dos semillas completas sin invocar facturas ni nómina externas. Verificación: harness aislado con spies que fallan ante esas llamadas. El comando standalone fiscal permanece separado.
- **SA-07a — Lectura y capacidad de revisión en servidor:** entrada específica de ruta READONLY; capacidad `canReview` calculada desde la misma política de servidor. Hasta cinco archivos: permisos, execution-access, API de ejecución y sus dos suites existentes. Depende de SA-01/SA-06. Aceptación: lectura de sucursal permitida, ejecución/escritura prohibidas y capacidad nunca amplía permisos. Verificación: suites RBAC/step-access.
- **SA-07b — Detalle sin acciones prohibidas:** consumir la capacidad de servidor y ocultar decisiones cuando no hay autorización, con estado sólo lectura. Hasta cuatro archivos: página, WorkflowReview, harness y spec de navegador. Depende de SA-07a. Aceptación: detalle legible, sin Aprobar/Rechazar para READONLY y decisiones disponibles para supervisor autorizado. Verificación: browser del componente y negativa de API en SA-07a.

Las tareas principales conservan sus IDs. Estos incrementos se integran por separado y no amplían el alcance a otros módulos.

### Fase A. Línea base y contención

#### SA-00 — Fijar la línea base y conciliar planes existentes

**Hallazgos:** AUD-01–AUD-13. **Dependencias:** Ninguna. **Alcance estimado:** S (2 archivos previstos).

**Descripción:** Reproducir la muestra en entorno controlado, identificar el commit desplegado y contrastar con las tareas QSR/CF/RBAC ya existentes. Registrar qué arreglos están integrados o en curso antes de duplicarlos.

**Criterios de aceptación:**

- [ ] Matriz AUD→tarea→prueba→commit con estado reproducido, corregido o pendiente; no cerrar por una casilla de otro plan.
- [ ] Registrar roles, base dedicada, conexión runtime frente a mantenimiento, migraciones y fecha operativa sin guardar secretos.
- [ ] Conservar el árbol de trabajo ajeno y dejar una reproducción mínima de cada hallazgo; las cifras 405/334/71 son línea base, no constantes del producto.

**Verificación:** Revisión documental y repetición de rutas de la auditoría; registrar URL/commit y respuestas saneadas. Sin reset ni pruebas destructivas. Aplicar las comprobaciones del checkpoint de la fase.

**Archivos probables:**

- `docs/audits/2026-12-01-seed-browser-audit.json`
- `tasks/evidencia/seed-audit-2026-12-01/baseline.md (nuevo)`

#### SA-01 — Cerrar el alcance de las consultas de asignaciones

**Hallazgos:** AUD-01. **Dependencias:** SA-00. **Alcance estimado:** M (5 archivos previstos).

**Descripción:** Aplicar el alcance de sesión antes de consultar y agregar. Reutilizar execution-access/resource-scope y el contexto de empresa existente; el query userId/branchId sólo puede reducir el alcance.

**Criterios de aceptación:**

- [ ] EMPLEADO sólo consulta lo propio; GERENTE/SUPERVISOR/READONLY se limitan a sucursal según permiso; ADMIN/OWNER/SUPER_ADMIN a su empresa.
- [ ] Probar usuario y sucursal ajenos, otra empresa, rol sin sucursal, ausencia de sesión y combinación de filtros; no devolver datos ni conteos fuera de alcance.
- [ ] Las consultas aplican empresa, sucursal y titular antes de contar/paginar; quedan pruebas positivas para usuarios autorizados.

**Verificación:** Prueba unitaria de rutas y servicio con spies de alcance; integración HTTP con dos empresas y rol runtime sin BYPASSRLS; repetir Pedro→Luisa y stats?branchId en browser. Aplicar las comprobaciones del checkpoint de la fase.

**Archivos probables:**

- `app/api/workflows/assignments/route.ts`
- `app/api/workflows/assignments/stats/route.ts`
- `lib/services/workflow-assignment-service.ts`
- `lib/workflows/assignment-access.ts (nuevo si el helper existente no basta)`
- `tests/unit/workflows/assignment-scope.test.ts (nuevo)`

#### SA-02 — Eliminar entradas alternativas inseguras de fases demo

**Hallazgos:** AUD-13. **Dependencias:** SA-00. **Alcance estimado:** M (5 archivos previstos).

**Descripción:** Retirar la autoejecución de estas cuatro fases para que la ejecución CLI pase por seed-full/seed-phase y sus verificaciones. Clasificar los comandos legales, tiers y fiscal independientes sin convertirlos indiscriminadamente en un reset demo.

**Criterios de aceptación:**

- [ ] Invocar directamente cualquiera de estas cuatro fases no conecta ni escribe; importarlas tampoco ejecuta main.
- [ ] Los wrappers conservan --reset, rechazo de production, comprobación de base demo y rol de mantenimiento antes de cualquier escritura.
- [ ] Las pruebas capturan las variantes require.main y process.argv y preservan el uso legítimo de main por el maestro y el harness.

**Verificación:** pnpm test:unit tests/unit/seed-safety.test.ts; comprobación en subproceso con DB falsa/spy de cero escrituras; nunca probar el rechazo ejecutando contra la base operativa. Aplicar las comprobaciones del checkpoint de la fase.

**Archivos probables:**

- `scripts/seed-05-workflows.ts`
- `scripts/seed-06-labor.ts`
- `scripts/seed-12-sales-pos.ts`
- `scripts/seed-13-receiving-matching.ts`
- `tests/unit/seed-safety.test.ts`

#### Checkpoint SA-00–SA-02

- [ ] Criterios de las 3 tareas demostrados con pruebas focales y evidencia de comportamiento; ningún hallazgo cerrado sólo por cambiar el seed.
- [ ] Suites afectadas y lint pasan; build del incremento pasa o el bloqueo previo queda identificado con evidencia y sigue pendiente.
- [ ] Revisión del resultado y dependencias registrada; checklist actualizado sin sobrescribir avances de otros planes.

### Fase B. Estado y visibilidad de tareas

#### SA-03 — Unificar la clasificación de vencimiento

**Hallazgos:** AUD-02, AUD-12. **Dependencias:** SA-01. **Alcance estimado:** M (5 archivos previstos).

**Descripción:** Definir una regla compartida que considere estado terminal y dueDate; hacer coherentes status/isOverdue, agrupamiento y conteos. Reutilizar la regla en el seed sin introducir un tercer indicador de estado.

**Criterios de aceptación:**

- [ ] Cada asignación pertenece a exactamente un grupo; no se pierde un OVERDUE con booleano heredado false.
- [ ] Conteos, filtros y grupos coinciden para PENDING/NOTIFIED/STARTED/OVERDUE/COMPLETED; documentar si OVERDUE sustituye o complementa el estado de ejecución.
- [ ] Pruebas cubren antes/en/después del vencimiento, completada a tiempo/tarde y cambio de día CDMX; los estados terminales no son pendientes vencidas.

**Verificación:** pnpm test:unit tests/unit/workflows/assignment-state.test.ts; contrato del listado/stats con fixture equivalente al caso de 71 vencidas; suite existente de scheduling. Aplicar las comprobaciones del checkpoint de la fase.

**Archivos probables:**

- `lib/workflows/assignment-state.ts (nuevo si no existe equivalente)`
- `lib/services/workflow-assignment-service.ts`
- `scripts/seed-05-workflows.ts`
- `components/assignments/assignment-list.tsx`
- `tests/unit/workflows/assignment-state.test.ts (nuevo)`

#### SA-04 — Reconciliar asignaciones históricas sin reset

**Hallazgos:** AUD-02. **Dependencias:** SA-03. **Alcance estimado:** M (3 archivos previstos).

**Descripción:** Preparar una reparación idempotente de estados derivados para registros existentes, con vista previa y alcance por empresa explícitos. No cambiar evidencias ni reconstruir eventos históricos ficticios.

**Criterios de aceptación:**

- [ ] Dry-run informa candidatos por empresa/sucursal y no escribe; apply exige selección explícita y registra IDs/resultados sin PII.
- [ ] Dos aplicaciones producen el mismo resultado; las completadas y los timestamps fuente se preservan.
- [ ] Se verifican antes/después total, grupos y filtros; una inconsistencia no inferible queda reportada para revisión.

**Verificación:** pnpm test:integration tests/integration/assignment-state-reconciliation-db.test.ts en base aislada; comparar dry-run/apply/reintento y transacción fallida. Aplicación externa queda para SA-21. Aplicar las comprobaciones del checkpoint de la fase.

**Archivos probables:**

- `scripts/reconcile-workflow-assignment-state.ts (nuevo)`
- `lib/workflows/assignment-state.ts`
- `tests/integration/assignment-state-reconciliation-db.test.ts (nuevo)`

#### SA-05 — Restituir indicadores de Mis Tareas

**Hallazgos:** AUD-03. **Dependencias:** SA-03. **Alcance estimado:** M (3 archivos previstos).

**Descripción:** Leer el sobre success/data según el contrato de API, validar los campos y ofrecer estados visibles de carga/error con etiquetas en español.

**Criterios de aceptación:**

- [ ] Los seis indicadores muestran valores incluidos ceros; no confundir payload inválido o error con cero.
- [ ] Los valores se actualizan después de una transición y reflejan el mismo alcance de la lista.
- [ ] Se preservan carga y recuperación de error; las etiquetas y sus nombres accesibles están en español.

**Verificación:** pnpm test:e2e tests/e2e/assignment-stats.spec.ts; probar payload correcto, inválido y 403/500. Checkpoint de build al terminar la fase. Aplicar las comprobaciones del checkpoint de la fase.

**Archivos probables:**

- `components/assignments/assignment-stats.tsx`
- `tests/e2e/assignment-stats.spec.ts (nuevo)`
- `tests/support/assignment-ui-fixtures.ts (nuevo si se requiere)`

#### Checkpoint SA-03–SA-05

- [ ] Criterios de las 3 tareas demostrados con pruebas focales y evidencia de comportamiento; ningún hallazgo cerrado sólo por cambiar el seed.
- [ ] Suites afectadas y lint pasan; build del incremento pasa o el bloqueo previo queda identificado con evidencia y sigue pendiente.
- [ ] Revisión del resultado y dependencias registrada; checklist actualizado sin sobrescribir avances de otros planes.

### Fase C. Recorridos por rol

#### SA-06 — Abrir la instancia correcta desde cada tarea

**Hallazgos:** AUD-04. **Dependencias:** SA-01, SA-03. **Alcance estimado:** M (4 archivos previstos).

**Descripción:** Transportar instanceId hasta el CTA y elegir ejecución o detalle de lectura según estado y permiso. Corregir también el consumo de la respuesta PATCH si forma parte del recorrido probado.

**Criterios de aceptación:**

- [ ] Pendiente/iniciada abre su instancia correcta; completada abre detalle autorizado sin reiniciar ni completar de nuevo.
- [ ] Los IDs de asignación e instancia son distintos en las pruebas y todos los CTA respetan esa diferencia.
- [ ] La acción de estado confirma en servidor, normaliza su respuesta y refresca lista/stats; error no anuncia éxito ni deja objetos corruptos.

**Verificación:** pnpm test:e2e tests/e2e/assignment-navigation.spec.ts; probar navegar→volver→filtrar y PATCH fallido/correcto con inspección de red. Aplicar las comprobaciones del checkpoint de la fase.

**Archivos probables:**

- `components/assignments/assignment-list.tsx`
- `app/dashboard/my-tasks/page.tsx`
- `tests/e2e/assignment-navigation.spec.ts (nuevo)`
- `tests/support/assignment-ui-fixtures.ts`

#### SA-07 — Habilitar detalle de lectura coherente por rol

**Hallazgos:** AUD-11. **Dependencias:** SA-01, SA-06. **Alcance estimado:** M (5 archivos previstos).

**Descripción:** Alinear la ruta de detalle con el contrato ya documentado de READONLY en execution-access: lectura de su sucursal y ninguna escritura. Evitar ampliar acceso sólo para hacer desaparecer el 403.

**Criterios de aceptación:**

- [ ] Diana abre desde Historial detalles autorizados de Condesa; otro usuario/empresa/sucursal permanece bloqueado.
- [ ] Aprobar/rechazar/editar/ejecutar sigue prohibido por API y UI para READONLY, incluso mediante URL directa.
- [ ] Historial y Mis Tareas sólo presentan destinos accesibles al actor y muestran una explicación si un registro perdió autorización.

**Verificación:** Pruebas de ruta/política y pnpm test:e2e tests/e2e/workflow-readonly.spec.ts con contexto aislado, intentos de escritura y control negativo entre empresas. Aplicar las comprobaciones del checkpoint de la fase.

**Archivos probables:**

- `lib/rbac/permissions.ts`
- `app/dashboard/workflows/review/[id]/page.tsx`
- `lib/workflows/execution-access.ts`
- `tests/unit/workflows/review-readonly-access.test.ts (nuevo)`
- `tests/e2e/workflow-readonly.spec.ts (nuevo)`

#### SA-08 — Priorizar tareas accionables con listado acotado

**Hallazgos:** AUD-12. **Dependencias:** SA-03, SA-05, SA-06. **Alcance estimado:** M (5 archivos previstos).

**Descripción:** Mostrar nombres de plantilla reales, distinguir completada tarde de vencida activa y paginar en servidor. Los filtros actuales deben participar del contrato de consulta, no aplicarse después del límite.

**Criterios de aceptación:**

- [ ] La tarjeta no fabrica títulos desde IDs ni marca completadas como vencidas activas; tardanza histórica tiene etiqueta propia si procede.
- [ ] Respuesta y render inicial acotados a 25 registros; siguiente/anterior conservan filtros y orden estable sin duplicados u omisiones.
- [ ] Resumen cuenta el conjunto autorizado completo, no sólo la página; huecos, carga y error tienen mensajes explícitos.

**Verificación:** E2E con más de 100 tareas y fechas iguales: filtros+paginación+volver; comprobar orden y conteo con queries aisladas. Ajustar validación de parámetros como subtarea adicional si obliga a superar cinco archivos. Aplicar las comprobaciones del checkpoint de la fase.

**Archivos probables:**

- `lib/services/workflow-assignment-service.ts`
- `app/api/workflows/assignments/route.ts`
- `components/assignments/assignment-list.tsx`
- `components/assignments/assignment-card.tsx`
- `tests/e2e/assignment-pagination.spec.ts (nuevo)`

#### Checkpoint SA-06–SA-08

- [ ] Criterios de las 3 tareas demostrados con pruebas focales y evidencia de comportamiento; ningún hallazgo cerrado sólo por cambiar el seed.
- [ ] Suites afectadas y lint pasan; build del incremento pasa o el bloqueo previo queda identificado con evidencia y sigue pendiente.
- [ ] Revisión del resultado y dependencias registrada; checklist actualizado sin sobrescribir avances de otros planes.

### Fase D. Finanzas verificables

#### SA-09 — Usar una base neta única en P&L

**Hallazgos:** AUD-09. **Dependencias:** SA-00. **Alcance estimado:** M (5 archivos previstos).

**Descripción:** Separar explícitamente bruto, IVA y base neta, reutilizando salesBase. La tabla, los totales y el CSV deben mostrar el mismo contrato sin reinterpretar snapshots anteriores.

**Criterios de aceptación:**

- [ ] Venta Neta visible reproduce ventas brutas menos IVA documentado; no dividir siempre entre 1.16 ni inventar IVA ausente.
- [ ] Porcentajes de fila/total se calculan sobre la misma base neta y se reproducen desde importes visibles, con redondeo definido; cubrir cero ventas, tasas mixtas e IVA desconocido.
- [ ] CSV y detalle coinciden con la tabla; snapshots históricos preservan su versión y explican bases ausentes sin recalcular cierres cerrados.

**Verificación:** Pruebas de fórmulas y E2E de noviembre usando fixtures con IVA distinto; verificar Condesa $410,448.28 netos para el caso auditado y agregación ponderada. Aplicar las comprobaciones del checkpoint de la fase.

**Archivos probables:**

- `lib/services/pnl-types.ts`
- `components/finance/pnl-branch-table.tsx`
- `lib/services/pnl-service.ts`
- `tests/unit/finance/pnl-sales-base.test.ts (nuevo)`
- `tests/e2e/pnl-net-base.spec.ts (nuevo)`

#### SA-10 — Conservar incertidumbre al consolidar P&L

**Hallazgos:** AUD-10. **Dependencias:** SA-09. **Alcance estimado:** M (5 archivos previstos).

**Descripción:** Propagar procedencia y cobertura sin equiparar existencia de datos con medición completa. Separar calidad de datos del resultado económico para que un costo subcapturado no produzca certeza de salud.

**Criterios de aceptación:**

- [ ] Un total con DERIVED/ESTIMATED/NO_DATA o cobertura incompleta no figura completamente medido; la cobertura agregada usa denominadores documentados, no un promedio arbitrario.
- [ ] Tarjetas y tabla muestran el motivo de insuficiencia junto al resultado; datos parciales no reciben un semáforo saludable sin esa limitación visible.
- [ ] No se cambian cifras ni reglas contables para mejorar la demo; probar cobertura parcial, sucursal ausente, cero medido y datos completos.

**Verificación:** pnpm test:unit tests/unit/finance/pnl-confidence.test.ts; inspección browser de tres sucursales aproximadas y del caso completo. Si la política requiere cambiar API de KPIs, extraer otra tarea M antes de implementarla. Aplicar las comprobaciones del checkpoint de la fase.

**Archivos probables:**

- `lib/services/pnl-types.ts`
- `components/finance/pnl-branch-table.tsx`
- `components/sales/financial-kpi-cards.tsx`
- `lib/services/pnl-confidence.ts (nuevo si no existe regla reutilizable)`
- `tests/unit/finance/pnl-confidence.test.ts (nuevo)`

#### Checkpoint SA-09–SA-10

- [ ] Criterios de las 2 tareas demostrados con pruebas focales y evidencia de comportamiento; ningún hallazgo cerrado sólo por cambiar el seed.
- [ ] Suites afectadas y lint pasan; build del incremento pasa o el bloqueo previo queda identificado con evidencia y sigue pendiente.
- [ ] Revisión del resultado y dependencias registrada; checklist actualizado sin sobrescribir avances de otros planes.

### Fase E. Contrato operativo del seed

#### SA-11 — Definir el contrato de escenarios demo

**Hallazgos:** AUD-05, AUD-06, AUD-07, AUD-08. **Dependencias:** SA-02. **Alcance estimado:** M (4 archivos previstos).

**Descripción:** Crear un contexto inmutable con now, zona CDMX y versión de escenario; fijar narrativa y resultados esperados por sucursal. Determinismo de hechos y asociaciones, sin exigir UUID idénticos.

**Criterios de aceptación:**

- [ ] Condesa sana, Polanco con excepción en revisión y Roma con corrección cerrada tienen hechos, responsables y resultados esperados explícitos; conservar casos adversos útiles como tales.
- [ ] Mismo reloj/versión produce los mismos hechos; cruzar medianoche, domingo, fin de mes/año y zona del proceso no desplaza fechas civiles.
- [ ] El manifiesto describe IDs lógicos, cobertura esperada y escenarios intencionalmente incompletos sin contener credenciales, tokens ni conexiones.

**Verificación:** pnpm test:unit tests/unit/seed-scenarios.test.ts; comparar dos semillas con reloj fijo y zonas del proceso distintas. Aplicar las comprobaciones del checkpoint de la fase.

**Archivos probables:**

- `scripts/seed-scenarios.ts`
- `scripts/seed-demo-contract.ts (nuevo)`
- `tests/unit/seed-scenarios.test.ts`
- `docs/seed-demo-contract.md (nuevo)`

#### SA-12 — Anclar la operación diaria al mismo reloj

**Hallazgos:** AUD-07. **Dependencias:** SA-11. **Alcance estimado:** M (5 archivos previstos).

**Descripción:** Adoptar el contexto común en workflows, asistencia y ventas. Construir aperturas/turnos/lecturas/cortes que puedan existir a la hora simulada en lugar de mover arbitrariamente horarios de apertura cerca de now.

**Criterios de aceptación:**

- [ ] No hay eventos completados futuros; la agenda puede tener pendientes futuros correctamente identificados.
- [ ] Apertura, turno, lectura y ventas pertenecen al mismo día operativo y respetan cierres nocturnos y días de descanso.
- [ ] Cada sucursal tiene actividad coherente con su escenario y hora; cobertura laboral incluye personal planificado, sin inventar asistencia para ocultar ausencias.

**Verificación:** Pruebas con 05:30, rush y cierre nocturno CDMX; inicio/fin de mes y domingo. Reusar harness de seed completo al checkpoint. Aplicar las comprobaciones del checkpoint de la fase.

**Archivos probables:**

- `scripts/seed-05-workflows.ts`
- `scripts/seed-06-labor.ts`
- `scripts/seed-12-sales-pos.ts`
- `scripts/seed-scenarios.ts`
- `tests/unit/seed-clock-contract.test.ts (nuevo)`

#### SA-13 — Sembrar respuestas válidas con evidencia pertinente

**Hallazgos:** AUD-05. **Dependencias:** SA-11, SA-12. **Alcance estimado:** M (5 archivos previstos).

**Descripción:** Definir fixtures por plantilla y paso que satisfagan el contrato real; retirar fallback OK para tipos desconocidos. Los resultados simulados de IA y revisión deben ser explícitos y trazables.

**Criterios de aceptación:**

- [ ] Horas/fechas/números/opciones/firmas/textos válidos y contextualizados; plantillas nuevas sin fixture producen error descriptivo, no datos genéricos silenciosos.
- [ ] Certificados, fotos y firmas resuelven a assets demo existentes y pertinentes; si no hay material válido, mostrar evidencia pendiente en lugar de URL ficticia.
- [ ] Aprobaciones/rechazos tienen actor autorizado, motivo y cronología; observaciones IA no quedan como revisión pendiente después de una resolución sin explicar su historial.

**Verificación:** Validar fixtures contra validadores de pasos reales; integración para fumigación/apertura/temperatura; inspección browser de adjuntos sin llamadas a modelos externos. Assets adicionales, si hacen falta, se entregan en una subtarea S separada. Aplicar las comprobaciones del checkpoint de la fase.

**Archivos probables:**

- `scripts/seed-05-workflows.ts`
- `scripts/seed-workflow-fixtures.ts (nuevo)`
- `tests/unit/seed-workflow-fixtures.test.ts (nuevo)`
- `tests/unit/seed-integration.test.ts`
- `scripts/seed-demo-contract.ts`

#### Checkpoint SA-11–SA-13

- [ ] Criterios de las 3 tareas demostrados con pruebas focales y evidencia de comportamiento; ningún hallazgo cerrado sólo por cambiar el seed.
- [ ] Suites afectadas y lint pasan; build del incremento pasa o el bloqueo previo queda identificado con evidencia y sigue pendiente.
- [ ] Revisión del resultado y dependencias registrada; checklist actualizado sin sobrescribir avances de otros planes.

### Fase F. Hechos y proyecciones coherentes

#### SA-14 — Respetar rol y cobertura en las asignaciones demo

**Hallazgos:** AUD-06. **Dependencias:** SA-01, SA-12, SA-13. **Alcance estimado:** M (5 archivos previstos).

**Descripción:** Usar la elegibilidad real del runtime para schedules ROLE, turno y sucursal. Mantener ocho cuentas si puede representarse la operación; cuando no haya cobertura, sembrar una falta de responsable explícita en vez de encubrirla con Pedro.

**Criterios de aceptación:**

- [ ] Ninguna asignación contradice rol/sucursal/turno, salvo relevo autorizado y documentado.
- [ ] Todo schedule tiene responsable elegible o estado explicable de falta de cobertura; la demo no simula que una sola persona cubre todos los turnos.
- [ ] Las ocho cuentas actuales conservan sus roles y accesos; si se requieren nuevos usuarios, ampliar fixtures de HR/passwords en una tarea M adicional antes de cerrar ésta.

**Verificación:** Integración con resolución real de asignación, casos sin candidato y suplencia; browser con gerente/supervisor/empleado verificando su trabajo propio. Aplicar las comprobaciones del checkpoint de la fase.

**Archivos probables:**

- `scripts/seed-05-workflows.ts`
- `scripts/seed-01-foundation.ts`
- `scripts/seed-demo-contract.ts`
- `tests/unit/seed-integration.test.ts`
- `scripts/seed-constants.ts`

#### SA-15 — Derivar alertas de inventario desde hechos

**Hallazgos:** AUD-08. **Dependencias:** SA-11. **Alcance estimado:** M (5 archivos previstos).

**Descripción:** Construir lotes y movimientos que generen stock bajo/caducidad mediante la lógica canónica. Reemplazar currentStock aleatorio por evidencia del escenario y reconciliar después de recibir o producir.

**Criterios de aceptación:**

- [ ] Cantidades, lotes, merma y movimientos reconcilian por producto/sucursal con costo y caducidad; no se ajusta stock sólo para cumplir una tarjeta.
- [ ] Toda alerta activa tiene causa vigente o seguimiento histórico rotulado; una recepción correctiva no deja una falsa alerta de nivel actual.
- [ ] Casos cubren bajo stock, agotado, próximo a vencer, vencido y resuelto con fechas consistentes; no multiplicar alertas al reintentar.

**Verificación:** Pruebas FEFO y fixtures de stock; comparar queries de stock contra alertas después de fase 14 y después de todas las fases. Aplicar las comprobaciones del checkpoint de la fase.

**Archivos probables:**

- `scripts/seed-04-inventory.ts`
- `scripts/seed-14-current-operations.ts`
- `scripts/seed-inventory-fixtures.ts (nuevo)`
- `tests/unit/seed-integration.test.ts`
- `tests/unit/seed-inventory-fixtures.test.ts (nuevo)`

#### SA-16 — Finalizar proyecciones después de los hechos

**Hallazgos:** AUD-07, AUD-08, AUD-10. **Dependencias:** SA-10, SA-13, SA-14, SA-15. **Alcance estimado:** M (5 archivos previstos).

**Descripción:** Separar la configuración de la fase ejecutiva de sus proyecciones para recalcular al final de todas las fases, incluidas banca, evidencia y aguinaldo. Usar servicios reales bajo supresión de efectos externos.

**Criterios de aceptación:**

- [ ] Snapshots operativos, excepciones, gemelos y brief se calculan después del último hecho que los alimenta; un reintento no duplica decisiones ni excepciones.
- [ ] Recálculo final no reabre ni modifica snapshots financieros cerrados, ni duplica consumos de inventario.
- [ ] No se envían WhatsApp/email/PAC/Inngest externo durante seed; fallos de proyección dejan ejecución marcada incompleta con diagnóstico.

**Verificación:** Prueba de orden por dependencias y harness integrado que verifica proyecciones antes/después y cero efectos externos. Desacoplar el runner completo en tarea adicional si excede cinco archivos. Aplicar las comprobaciones del checkpoint de la fase.

**Archivos probables:**

- `scripts/seed-full.ts`
- `scripts/seed-plan.ts`
- `scripts/seed-demo-finalize.ts (nuevo)`
- `scripts/seed-16-executive-control.ts`
- `tests/unit/seed-safety.test.ts`

#### Checkpoint SA-14–SA-16

- [ ] Criterios de las 3 tareas demostrados con pruebas focales y evidencia de comportamiento; ningún hallazgo cerrado sólo por cambiar el seed.
- [ ] Suites afectadas y lint pasan; build del incremento pasa o el bloqueo previo queda identificado con evidencia y sigue pendiente.
- [ ] Revisión del resultado y dependencias registrada; checklist actualizado sin sobrescribir avances de otros planes.

### Fase G. Vigencia y validación de la demo

#### SA-17 — Actualizar el día demo sin reinicio destructivo

**Hallazgos:** AUD-07. **Dependencias:** SA-04, SA-11, SA-12, SA-14, SA-15, SA-16. **Alcance estimado:** M (5 archivos previstos).

**Descripción:** Implementar una actualización explícita del escenario del día sólo en base demo identificada. Upsert por claves lógicas, bloqueo de ejecución y conservación del historial; no desplazar todos los timestamps ni resetear sesiones.

**Criterios de aceptación:**

- [ ] Dos ejecuciones y dos procesos concurrentes no duplican instancias, turnos, ventas, movimientos o excepciones; nueva fecha añade sólo lo requerido.
- [ ] La base debe probar identidad demo y rol correcto; production/empresa ajena se rechaza antes de escribir. El reloj real del producto no se congela para acomodar fixtures.
- [ ] Revisiones/evidencias hechas por el usuario no se pisan; una ejecución parcial puede reintentarse y su estado de fallo queda visible.

**Verificación:** Integración contra Postgres aislado con concurrencia, fallo intermedio y avance de dos días/cambio de mes. Programación automática no se habilita aquí: primero verificar cron/Inngest y permisos en SA-21. Aplicar las comprobaciones del checkpoint de la fase.

**Archivos probables:**

- `scripts/seed-demo-refresh.ts (nuevo)`
- `scripts/seed-demo-contract.ts`
- `scripts/seed-demo-finalize.ts`
- `tests/integration/demo-refresh-db.test.ts (nuevo)`
- `docs/seed-demo-contract.md`

#### SA-18 — Mostrar vigencia y período disponible de la demo

**Hallazgos:** AUD-07. **Dependencias:** SA-11, SA-17. **Alcance estimado:** M (5 archivos previstos).

**Descripción:** Exponer la versión y última actualización del escenario sólo en el tenant/entorno demo, con acceso al período con datos. Un conjunto viejo o un mes vacío debe resultar entendible sin fingir actividad en vivo.

**Criterios de aceptación:**

- [ ] Usuario ve día operativo, actualización y estado de carga/incompleto; fecha real y fecha simulada no se confunden.
- [ ] Cambiar a período con datos es explícito y no altera filtros silenciosamente; vacío legítimo sigue vacío.
- [ ] Los indicadores demo no aparecen a clientes reales ni dependen de una contraseña o ID publicado en el cliente; el manifiesto se resuelve en servidor autorizado.

**Verificación:** E2E con demo actual/vieja/fallida, mes vacío y tenant normal; teclado y móvil en las tres vistas. Aplicar las comprobaciones del checkpoint de la fase.

**Archivos probables:**

- `components/dashboard/demo-data-status.tsx (nuevo)`
- `app/dashboard/page.tsx`
- `app/dashboard/workflows/page.tsx`
- `app/dashboard/finance/results/page.tsx`
- `tests/e2e/demo-freshness.spec.ts (nuevo)`

#### SA-19 — Validar invariantes después del seed completo

**Hallazgos:** AUD-02, AUD-05–AUD-10, AUD-13. **Dependencias:** SA-03, SA-09, SA-10, SA-13, SA-14, SA-15, SA-16, SA-17. **Alcance estimado:** M (5 archivos previstos).

**Descripción:** Convertir el contrato de la demo en un verificador de sólo lectura que se ejecute tras finalizar proyecciones. Extender el harness existente en lugar de sustituirlo por mocks que sólo comprueban inserts.

**Criterios de aceptación:**

- [ ] Validar relaciones, cronología, asignación, valores, stock, cobertura, estado y bases monetarias; clasificar discrepancias intencionales mediante IDs de escenario y motivo.
- [ ] Corrupciones controladas de cada familia producen error útil con entidad y esperado/observado; fallo impide anunciar seed completo.
- [ ] Dos resets aislados y refresh incremental satisfacen invariantes sin envíos externos; login funciona para las ocho cuentas sin volcar contraseñas a evidencia.

**Verificación:** pnpm test:unit tests/unit/seed-safety.test.ts tests/unit/seed-scenarios.test.ts tests/unit/seed-integration.test.ts; pnpm test:integration tests/integration/demo-invariants-db.test.ts; comprobar rol runtime y mantenimiento por separado. Aplicar las comprobaciones del checkpoint de la fase.

**Archivos probables:**

- `scripts/seed-demo-validate.ts (nuevo)`
- `scripts/seed-full.ts`
- `tests/unit/seed-integration.test.ts`
- `tests/integration/demo-invariants-db.test.ts (nuevo)`
- `docs/seed-demo-contract.md`

#### Checkpoint SA-17–SA-19

- [ ] Criterios de las 3 tareas demostrados con pruebas focales y evidencia de comportamiento; ningún hallazgo cerrado sólo por cambiar el seed.
- [ ] Suites afectadas y lint pasan; build del incremento pasa o el bloqueo previo queda identificado con evidencia y sigue pendiente.
- [ ] Revisión del resultado y dependencias registrada; checklist actualizado sin sobrescribir avances de otros planes.

### Fase H. Regresión y entrega

#### SA-20 — Cerrar regresiones de navegador para los 13 hallazgos

**Hallazgos:** AUD-01–AUD-13. **Dependencias:** SA-01–SA-19. **Alcance estimado:** M (4 archivos previstos).

**Descripción:** Repetir los recorridos reales con contextos separados y datos de una base dedicada; relacionar cada resultado con AUD y tarea. Ejecutar las suites focales ya creadas, sin duplicar sus assertions en otro megatest.

**Criterios de aceptación:**

- [ ] Ocho usuarios del seed cubiertos; OWNER con fixture adicional de test; probar acceso permitido y denegado entre dos empresas, sin reutilizar sesión entre actores.
- [ ] Mis Tareas→ejecución/detalle→volver y READONLY→historial→detalle funcionan; P&L, inventario y vigencia coinciden con datos fuente.
- [ ] Guardar estados HTTP, capturas relevantes y fórmulas verificadas sin secretos; distinguir fallo de infraestructura de regresión y dejar pendientes explícitos.

**Verificación:** pnpm test:e2e tests/e2e/seed-audit-regression.spec.ts más specs de SA-05–SA-10/SA-18; pnpm run lint y pnpm run build al checkpoint final. No ejecutar mutaciones sobre el sitio público como sustituto del entorno aislado. Aplicar las comprobaciones del checkpoint de la fase.

**Archivos probables:**

- `tests/e2e/seed-audit-regression.spec.ts (nuevo)`
- `tests/support/seed-audit-fixtures.ts (nuevo)`
- `playwright.seed-audit.config.ts (nuevo sólo si hace falta aislamiento)`
- `tasks/evidencia/seed-audit-2026-12-01/acceptance.json (nuevo)`

#### SA-21 — Preparar entrega verificable y cierre del diagnóstico

**Hallazgos:** AUD-01–AUD-13. **Dependencias:** SA-20. **Alcance estimado:** M (4 archivos previstos).

**Descripción:** Preparar preview con versión identificable y procedimiento de reparación/refresh por entorno. Actualizar el informe sin borrar la evidencia de partida; publicar o ejecutar reparaciones externas sólo dentro de la autorización vigente en ese momento.

**Criterios de aceptación:**

- [ ] Cada AUD queda con commit, prueba, evidencia y resultado; no cerrar AUD-13 sin prueba negativa de entrada ni AUD-01 sólo porque la UI oculta enlaces.
- [ ] Documentar backup/restauración o reversión adecuada por cambio, dry-run de reparación y separación de base demo/operativa; no usar db:push ni reset como migración.
- [ ] Verificar commit preview/desplegado y estado real de jobs antes de atribuir fallos al cron; registrar pendiente cualquier despliegue o actuación externa no realizada.

**Verificación:** Revisión del reporte y repetición de lectura en preview; checklist final de seguridad, tareas, finanzas y escenarios. Validación humana del resultado concreto antes del cierre de implementación. Aplicar las comprobaciones del checkpoint de la fase.

**Archivos probables:**

- `docs/audits/2026-12-01-seed-browser-audit.json`
- `docs/seed-demo-contract.md`
- `tasks/todo-auditoria-seed-2026-12-01.md`
- `tasks/evidencia/seed-audit-2026-12-01/release.md (nuevo)`

#### Checkpoint SA-20–SA-21

- [ ] Criterios de las 2 tareas demostrados con pruebas focales y evidencia de comportamiento; ningún hallazgo cerrado sólo por cambiar el seed.
- [ ] Suites afectadas y lint pasan; build del incremento pasa o el bloqueo previo queda identificado con evidencia y sigue pendiente.
- [ ] Revisión del resultado y dependencias registrada; checklist actualizado sin sobrescribir avances de otros planes.

## Riesgos y mitigaciones

| Riesgo | Impacto | Mitigación |
|---|---|---|
| Checkout distinto del deploy o arreglo simultáneo en QSR/CF | Alto | SA-00 identifica versión y solapamiento; cierre sólo con commit y evidencia del entorno probado. |
| Reparación histórica toca datos válidos | Alto | Dry-run, alcance explícito, transacción, idempotencia y conservación de timestamps; aplicación por entorno en SA-21. |
| Restringir permiso rompe acceso válido | Alto | Matriz positiva/negativa por rol, empresa y sucursal antes y después del cambio. |
| Cambiar ventas rompe cierres/CSV | Alto | Contrato versionado, pruebas neto/bruto/IVA y snapshots; no reescribir cierres históricos. |
| Refresh duplica consumos o pisa revisión humana | Alto | Claves lógicas, bloqueo, concurrencia y reinicio tras fallo; hechos del usuario preservados. |
| Evidencia o nombres fiscales de prueba parecen reales | Medio | Material demo pertinente y rotulado, sin URLs ficticias ni efectos externos. |
| Actualización demo oculta un problema de cron | Alto | Investigar jobs por separado; no atribuir causa sin evidencia ni activar otro scheduler que duplique al existente. |
| Cobertura parcial presentada como negocio saludable | Alto | Propagar calidad/cobertura y no modificar resultados para acercarlos a una meta comercial. |
| El trabajo excede cinco archivos por tarea | Medio | Dividir antes de implementar, conservando el ID original como agrupador y agregando subtareas verificables. |

## Decisiones pendientes y supuestos de ejecución

- **Default adoptado:** actualizar el día demo de forma incremental con reloj real y mostrar su vigencia. No hace falta elegir una fecha congelada para guardar este plan. Si se necesita demo viajable en el tiempo, tratarla como alcance nuevo con aislamiento explícito.
- **READONLY:** se adopta lectura de su sucursal conforme a `execution-access.ts`; verificar la matriz efectiva en SA-00. Si la política vigente exige menos, retirar destinos prohibidos manteniendo una lectura útil, sin abrir escrituras.
- **Cobertura por rol:** intentar conservar las ocho cuentas actuales. La falta de responsable es un estado válido y visible; añadir nuevas cuentas sólo con sus fixtures completos y su propia subtarea.
- **Semáforo financiero:** documentar denominadores y qué cobertura permite un diagnóstico firme usando reglas existentes; no inventar umbrales de 80/90% sin requisito de producto. Hasta tener cobertura suficiente, estado parcial explícito.
- **Jobs:** el estado real de cron/Inngest y la identidad de la base del sitio siguen sin comprobarse. La actualización automática y cualquier reparación del entorno desplegado se concretan después de la verificación en preview, bajo autorización vigente.

## Criterio final de terminado

Los 13 AUD tienen trazabilidad a commit, regresión y evidencia; los ocho usuarios del seed recorren sólo sus datos; no hay tareas devueltas por la API que desaparezcan en la UI; los destinos abren la instancia correcta; neto/IVA/porcentajes/CSV reconcilian; la confianza no aumenta al agregar datos parciales; escenarios e inventario se explican desde sus hechos; seed/reset/refresh preservan aislamiento y cero efectos externos. El informe distingue lo validado en preview de lo que permanezca pendiente en el despliegue.

**Estado al guardar:** 22 tareas pendientes. No se ejecutó implementación, seed, reparación ni despliegue. La solicitud de este turno autoriza elaborar y guardar este plan; no se interpreta como instrucción de ejecutar las correcciones ahora.

