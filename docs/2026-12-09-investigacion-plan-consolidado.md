# Investigación del plan consolidado de octubre

Fecha: 2026-12-09. HEAD observado: `ffaa05e5`, más árbol compartido con cambios locales preexistentes. Alcance: revisión de plan, trackers, historial, estructura de código y evidencia registrada; no certificación operativa ni revisión fiscal normativa nueva.

**Actualización documental 2026-12-10 (RC-05):** la [reconciliación CF](../tasks/evidencia/2026-12-09/RECONCILIACION/estado-cf.md) localizó evidencia de CF-03/04, permisos distintos por función CF-05–07 y recorridos M01/M03 que este resumen no incorporaba. CF-03 ya documentó diagnóstico local y reproducción aislada; el proceso desplegado y su remediación CF-40 siguen abiertos. Las fichas de permisos declaran cierre técnico integrado aislado, sin acreditar su habilitación operativa. M04 y su prueba siguen locales sin seguimiento; su título de aceptación no basta para documentos/tickets/binarios/AI: se detallan brechas por fila. Los resultados y pendientes del texto original se conservan abajo como fotografía de la investigación, no como orden de reimplementar ni como estado actualizado único. No se aceptan filas operativas por esta actualización.

## Resultado

`plans/2026-plan-consolidado-trabajo-faltante.md` ya no describe por sí solo el estado de implementación. Su checklist conserva una fotografía de octubre, mientras `plans/2026-11-11-plan-implementacion-faltantes.md` y `tasks/todo-implementacion-faltantes.md` registran implementación y aceptación posterior. No debe retomarse cada casilla vacía como trabajo nuevo.

La verificación nueva `pnpm.cmd exec tsx scripts/validate-faltantes.ts` terminó con exit 0: 239 filas, 86 tareas base, 128 hijos, 214 registros aceptados y cero errores. El propio validador limita este resultado a integridad documental; no acredita aceptación operativa ni despliegue. Los registros incluyen padres e hijos y no permiten calcular porcentaje funcional.

Verificación nueva focalizada: `pnpm.cmd run test:unit lib/__tests__/isr-annual-withholding.test.ts lib/__tests__/labor-rules-resolver.test.ts tests/unit/aguinaldo-days-policy.test.ts tests/unit/payroll/aguinaldo-dispersion-agu04.test.ts lib/services/__tests__/payroll-nom03-nom04a-snapshot.test.ts lib/services/__tests__/payroll-nom06-completeness.test.ts --maxWorkers=1 --pool=threads`: **6 archivos, 94/94 pruebas, exit 0**, 77.95 s. Cubre una muestra de retención, reglas, días, dispersión y snapshot/completitud de nómina; no sustituye V2/V3. No se ejecutó suite global, build ni conexiones operativas.

## Contraste por frente

| Frente del plan de octubre | Evidencia localizada | Interpretación |
|---|---|---|
| FIS-01/02/03, AGU-01/02 | Checklist original, fixtures y pruebas; servicio de aguinaldo con fecha civil, reglas fiscales y snapshots | Correcciones implementadas con evidencia local histórica. No reimplementar por antigüedad del plan. |
| AGU-03, DIA-02, AGU-04 | Preview/snapshot y propuesta auditable conectados; existen pruebas de dispersión AGU-04. La evidencia F.1 conserva pendientes HTTP/job, días y acumulados | Hay implementación sustancial; falta reconciliar cada criterio con evidencia posterior antes de declarar estos padres cerrados. Existencia de tests no equivale a aceptación. |
| OPS-02.nómina | SQL 0123 y F.1 con 34/34 integraciones históricas; SEC-05.nomina posterior | F.1 no cerró F.2 ni AGU-03C.3 por sí sola. RLS aislado y runtime operativo son comprobaciones diferentes. |
| NOM-01–05 | Tracker de noviembre: Puerta 2 aceptada en entorno aislado; payroll-snapshot-service conserva versión, huella, reglas, totales y aprobador | Las casillas vacías originales están desactualizadas. Sandbox remoto FiscalAPI conserva su propia aceptación pendiente. |
| INV-01/02, PROD-01/02, REC-03, INV-03/04 | Evidencias y Puertas 1/5 posteriores: corrección de ventas, políticas versionadas, producción, conteos y costos congelados | Implementación y aceptación aislada posteriores. Protocolo de corrección histórica no demuestra que se hayan contado/corregido lotes operativos reales. |
| EXC, BAN y FIN | Tracker posterior: lifecycle, banca, obligaciones, comisiones y FIN-02.a/b; P&L congelado y reapertura versionada | Reutilizar implementación. Distinguir aceptación aislada, archivo bancario real y conciliación operativa. |
| LEG/REF y P2 | Plan posterior reorganiza dominios y amplía matriz de 217 a 239 filas | Requieren equivalencia por criterio; no se demostró en esta revisión que todos los IDs originales tengan cierre individual suficiente. |

Fuentes principales:

- [Checklist original](../tasks/todo-consolidado-faltante.md).
- [Plan posterior](../plans/2026-11-11-plan-implementacion-faltantes.md).
- [Checklist posterior y estado vigente](../tasks/todo-implementacion-faltantes.md).
- [Aceptación F.1 y límites](../tasks/evidencia/consolidado-2026-10-22/OPS-02-nomina-F1/README.md).
- [Aceptación INV-02](../tasks/evidencia/2026-11-22/INV-02/accepted.md).
- [Aceptación API/UI de ventas](../tasks/evidencia/2026-11-22/INV-01.d/accepted.md).
- [Contrato de aceptación CF-02](../tasks/evidencia/2026-12-01/CIERRE-FALTANTES/contrato.md).

## Brechas de cierre

1. Trazabilidad: enlazar el plan original con el posterior y resolver equivalencias, especialmente AGU/DIA/LEG/REF. No actualizar casillas por inferencia.
2. Operación: el estado vigente del tracker registra 0/239 filas aceptadas operativamente y puerta final abierta. Hay 214 aceptaciones documentales/aisladas; son alcances diferentes.
3. Permisos: CF-02 exige funciones distintas de finanzas/compras/RH; la aceptación histórica de ADMIN compartido no cubre ese contrato.
4. Runtime: el tracker registra aplicación histórica de 0156–0182 con dueño. El contrato exige diagnóstico actual CF-03; no se comprobó la conexión desplegada en esta investigación ni debe atribuirse al presente una captura antigua.
5. Externos: evidencia remota FiscalAPI, muestra bancaria real, carga real, restauración de rama y piloto humano conservan puertas específicas. No se enviaron mensajes, timbraron recibos ni aplicaron migraciones durante esta revisión.

## Siguiente ejecución recomendada

Usar el contrato CF-02 y su inventario individual de 239 filas para seleccionar trabajo; reconciliar primero los IDs originales, comprobar CF-03 y permisos por función, después aceptar recorridos por fila y finalmente restauración/carga/piloto. Conservar como históricas las evidencias de octubre/noviembre y registrar por separado toda verificación nueva.

El árbol contiene cambios locales ajenos, incluidos labor/shifts, dashboard y pruebas. Esta investigación no modifica esos archivos.
