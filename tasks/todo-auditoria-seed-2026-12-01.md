# Checklist nuevo: corrección de seed y funcionamiento observado

**ID:** SEED-AUDIT-2026-12-01 · **Plan:** [detalle de implementación](../plans/2026-12-01-correccion-seed-y-funcionamiento.md) · **Auditoría:** [13 hallazgos](../docs/audits/2026-12-01-seed-browser-audit.json).

Estado: ejecución incremental autorizada el 2026-12-01. SA-00/SA-01 en curso; [línea base](evidencia/seed-audit-2026-12-01/baseline.md). Las casillas sólo se marcan con evidencia; no equivalen a permiso de despliegue.

## Fase A. Línea base y contención

- [ ] **SA-00 (S) — Fijar la línea base y conciliar planes existentes** · AUD-01–AUD-13 · depende de Ninguna.
- [ ] **SA-01 (M) — Cerrar el alcance de las consultas de asignaciones** · AUD-01 · depende de SA-00.
- [ ] **SA-02 (M) — Eliminar entradas alternativas inseguras de fases demo** · AUD-13 · depende de SA-00.

- [ ] **Checkpoint SA-00–SA-02:** aceptación demostrada, pruebas focales, lint, build y evidencia registrados; revisión del resultado documentada.

## Fase B. Estado y visibilidad de tareas

- [ ] **SA-03 (M) — Unificar la clasificación de vencimiento** · AUD-02, AUD-12 · depende de SA-01.
- [ ] **SA-04 (M) — Reconciliar asignaciones históricas sin reset** · AUD-02 · depende de SA-03.
- [ ] **SA-05 (M) — Restituir indicadores de Mis Tareas** · AUD-03 · depende de SA-03.

- [ ] **Checkpoint SA-03–SA-05:** aceptación demostrada, pruebas focales, lint, build y evidencia registrados; revisión del resultado documentada.

## Fase C. Recorridos por rol

- [ ] **SA-06 (M) — Abrir la instancia correcta desde cada tarea** · AUD-04 · depende de SA-01, SA-03.
- [ ] **SA-07 (M) — Habilitar detalle de lectura coherente por rol** · AUD-11 · depende de SA-01, SA-06.
- [ ] **SA-08 (M) — Priorizar tareas accionables con listado acotado** · AUD-12 · depende de SA-03, SA-05, SA-06.

  Implementación local verificada: páginas de 25, filtros y conteo completo, orden contrastado con Postgres y 121 registros en browser. Cierre del checkpoint pendiente.

- [ ] **Checkpoint SA-06–SA-08:** aceptación demostrada, pruebas focales, lint, build y evidencia registrados; revisión del resultado documentada.

## Fase D. Finanzas verificables

- [ ] **SA-09 (M) — Usar una base neta única en P&L** · AUD-09 · depende de SA-00.
- [ ] **SA-10 (M) — Conservar incertidumbre al consolidar P&L** · AUD-10 · depende de SA-09.

  SA-09 y SA-10a verificadas localmente: tabla/CSV/detalle, caso auditado, ponderación y cobertura. SA-10b (tarjetas KPI) pendiente. Build final con TypeScript: exit 0.

- [ ] **Checkpoint SA-09–SA-10:** aceptación demostrada, pruebas focales, lint, build y evidencia registrados; revisión del resultado documentada.

## Fase E. Contrato operativo del seed

- [ ] **SA-11 (M) — Definir el contrato de escenarios demo** · AUD-05, AUD-06, AUD-07, AUD-08 · depende de SA-02.

  Contrato inmutable y manifiesto guardados y probados; la adopción del reloj en las fases corresponde a SA-12 y sigue pendiente.
- [ ] **SA-12 (M) — Anclar la operación diaria al mismo reloj** · AUD-07 · depende de SA-11.
- [ ] **SA-13 (M) — Sembrar respuestas válidas con evidencia pertinente** · AUD-05 · depende de SA-11, SA-12.

- [ ] **Checkpoint SA-11–SA-13:** aceptación demostrada, pruebas focales, lint, build y evidencia registrados; revisión del resultado documentada.

## Fase F. Hechos y proyecciones coherentes

- [ ] **SA-14 (M) — Respetar rol y cobertura en las asignaciones demo** · AUD-06 · depende de SA-01, SA-12, SA-13.
- [ ] **SA-15 (M) — Derivar alertas de inventario desde hechos** · AUD-08 · depende de SA-11.
- [ ] **SA-16 (M) — Finalizar proyecciones después de los hechos** · AUD-07, AUD-08, AUD-10 · depende de SA-10, SA-13, SA-14, SA-15.

- [ ] **Checkpoint SA-14–SA-16:** aceptación demostrada, pruebas focales, lint, build y evidencia registrados; revisión del resultado documentada.

## Fase G. Vigencia y validación de la demo

- [ ] **SA-17 (M) — Actualizar el día demo sin reinicio destructivo** · AUD-07 · depende de SA-04, SA-11, SA-12, SA-14, SA-15, SA-16.
- [ ] **SA-18 (M) — Mostrar vigencia y período disponible de la demo** · AUD-07 · depende de SA-11, SA-17.
- [ ] **SA-19 (M) — Validar invariantes después del seed completo** · AUD-02, AUD-05–AUD-10, AUD-13 · depende de SA-03, SA-09, SA-10, SA-13, SA-14, SA-15, SA-16, SA-17.

- [ ] **Checkpoint SA-17–SA-19:** aceptación demostrada, pruebas focales, lint, build y evidencia registrados; revisión del resultado documentada.

## Fase H. Regresión y entrega

- [ ] **SA-20 (M) — Cerrar regresiones de navegador para los 13 hallazgos** · AUD-01–AUD-13 · depende de SA-01–SA-19.
- [ ] **SA-21 (M) — Preparar entrega verificable y cierre del diagnóstico** · AUD-01–AUD-13 · depende de SA-20.

- [ ] **Checkpoint SA-20–SA-21:** aceptación demostrada, pruebas focales, lint, build y evidencia registrados; revisión del resultado documentada.

## Evidencia por tarea

Avance al 2026-12-02: implementaciones locales de SA-01–SA-08 guardadas en commits; SA-09 y SA-10a verificadas con navegador y consultas aisladas; SA-11 dispone de contrato probado. [Registro con pruebas y límites](evidencia/seed-audit-2026-12-01/implementation.md). El build del bloque de tareas pasa. SA-10b (cobertura en KPIs), SA-12 y siguientes siguen pendientes; las casillas globales permanecen abiertas hasta demostrar todos sus criterios y checkpoints.

Al cerrar cada tarea registrar en este documento: commit, comandos/resultados, URL y versión del entorno, evidencia saneada y limitaciones. Si ya está resuelta por otro plan, enlazar su evidencia y verificar la regresión antes de marcarla.

## Cierre

- [ ] AUD-01–AUD-13 vinculados a pruebas y commits.
- [ ] Ocho cuentas del seed verificadas en browser; OWNER mediante fixture de test.
- [ ] Aislamiento entre dos empresas, sucursales y usuarios probado por API.
- [ ] Reparación histórica y refresh ensayados en base dedicada sin efectos externos.
- [ ] Datos de tareas, inventario, finanzas y fecha operativa reconciliados.
- [ ] Suites relevantes, lint y build verdes; revisión humana del resultado registrada.
- [ ] Identificado qué versión se probó y qué actuación externa queda pendiente.

