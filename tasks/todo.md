# Checklist — Reconciliación del consolidado (2026-12-09)

Plan: [plan.md](plan.md). Fuente: [investigación](../docs/2026-12-09-investigacion-plan-consolidado.md). Todos los criterios y verificaciones del plan se heredan por tarea. Antecedentes aceptados CF se revisan para reutilizar; ninguna casilla de este checklist acredita aceptación operativa por sí sola.

## Preparación

- [x] Revisión humana del plan: invocación de incremental-implementation tras su entrega (2026-12-10).
- [x] **RC-01:** Fijar la versión revisada (depende: Ninguna). [Evidencia](evidencia/2026-12-09/RECONCILIACION/baseline.md).
- [x] **RC-02:** Reconciliar fiscal, aguinaldo y días (depende: RC-01). [Equivalencias y brechas heredadas](evidencia/2026-12-09/RECONCILIACION/equivalencias-agu-dias.md); 94/94 focalizadas, sin cerrar AGU-03/DIA-02/AGU-04.
- [x] **RC-03:** Reconciliar legal y reformas (depende: RC-01). [Equivalencias y pendientes propios](evidencia/2026-12-09/RECONCILIACION/equivalencias-legal-p2.md).
- [x] **CP-1:** RC-01–03 revisadas; VDOC 0 errores y 11/11; 94/94 focales adicionales; VAPP no aplica a documentación.
- [x] **RC-04:** Reconciliar operación y finanzas (depende: RC-02, RC-03). [Equivalencias y cruce 217→239](evidencia/2026-12-09/RECONCILIACION/equivalencias-operacion.md); corregida escala de carga a sucursales.
- [x] **RC-05:** Incorporar avances CF posteriores (depende: RC-04). [Estado CF por versión y límites M04](evidencia/2026-12-09/RECONCILIACION/estado-cf.md); investigación actualizada sin aceptación nueva.
- [x] **RC-06:** Actualizar el inventario de pendientes (depende: RC-05). [Registro](evidencia/2026-12-09/RECONCILIACION/estado-cf.md): 239 IDs, quince columnas originales idénticas y 26 hijos complementarios; sin aceptación operativa nueva.
- [x] **CP-2:** RC-04–06 revisadas; cruce 217/225, inventario 239/239, VDOC 0 errores/11 pruebas y diff limpio; VAPP no aplica a documentación.
- [x] **RC-07:** Actualizar el diagnóstico de runtime (depende: RC-06). [Lectura actual READ ONLY y 6/6 aisladas](evidencia/2026-12-09/RECONCILIACION/runtime-actual.md); despliegue no identificado y cambio operativo siguen abiertos en RC-18.
  - [x] **RC-07.a:** Reparar seed de fixture histórico incompatible con el esquema ORM actual. [RED/GREEN, 6/6 y limpieza](evidencia/2026-12-09/RECONCILIACION/runtime-fixture-fix.md).
- [ ] **RC-08:** Preparar el arnés vigente (depende: RC-06).
  - [x] **RC-08.a:** Dossier consulta tablas canónicas, con SQL/PDF reales y tres casos focales. [RED/GREEN y límite del build](evidencia/2026-12-09/RECONCILIACION/rc08-dossier-fix.md).
  - [x] **RC-08.b:** Constancia SAT suma recibos canónicos y distingue consulta vacía/error. [RED/GREEN, 7 casos conjuntos](evidencia/2026-12-09/RECONCILIACION/rc08-sat-fix.md).
  - [x] **RC-08.c:** Breaks con tenant de sucursal y propiedad, SQL real y total transaccional. [4 escenarios nuevos, 8/8 dirigidas](evidencia/2026-12-09/RECONCILIACION/rc08-breaks-fix.md).
  - [x] **RC-08.d:** Aprobación overtime con sucursal de empresa, efecto único y rollback. [3 casos SQL + regresión de permisos, 5/5](evidencia/2026-12-09/RECONCILIACION/rc08-overtime-fix.md).
  - [x] **RC-08.e:** Propinas desde sesiones/sucursal de empresa; horas y centavos durables. [2 casos SQL nuevos, 5/5 dirigidas](evidencia/2026-12-09/RECONCILIACION/rc08-propinas-fix.md).
  - [x] **RC-08.f:** Consumidores de evidencia/AI usan contrato público real de workflow/verificación y evento válido, comprobados focalmente en f1/f2; integración RC-08 sigue pendiente.
    - [x] **RC-08.f1:** WhatsApp usa veredicto normalizado, configuración del paso y revisión manual; cierre público. [4 casos nuevos, 28/28 con política](evidencia/2026-12-09/RECONCILIACION/rc08-whatsapp-verdict-fix.md).
    - [x] **RC-08.f2:** Dashboard usa recálculo público y evento válido, con SQL real y recaptura. [3 casos nuevos, 31/31 conjuntos](evidencia/2026-12-09/RECONCILIACION/rc08-ai-dashboard-fix.md).
  - [x] **RC-08.g:** Puente POS consume CSV/filas/resultado actuales y hace visibles fallos parciales. [4 casos nuevos, 17/17 dirigidas](evidencia/2026-12-09/RECONCILIACION/rc08-pos-bridge-fix.md).
  - [x] **RC-08.h:** Recordatorios usan estados reales de asignación. [Prueba SQL y repetición](evidencia/2026-12-09/RECONCILIACION/rc08-reminders-fix.md). [Doble del productor actualizado: 13/13](evidencia/2026-12-09/RECONCILIACION/rc08-producer-fixture-fix.md).
  - [x] **RC-08.i:** Buzón reconoce production del contrato, conservando sus guardas. [4 casos nuevos, 8/8 dirigidas](evidencia/2026-12-09/RECONCILIACION/rc08-buzon-env-fix.md).
  - [x] **RC-08.j:** Reporte NOM-035 devuelve estructura de recomendaciones sin encuestas. [5/5 y PDF real](evidencia/2026-12-09/RECONCILIACION/rc08-nom035-fix.md).
  - [x] **RC-08.k:** Declaración never permite estrechar códigos/factores sin casts ni cambios fiscales. [71/71 regresiones](evidencia/2026-12-09/RECONCILIACION/rc08-cfdi-types.md); tipos globales pendientes.
  - [x] **RC-08.l:** Fixture 0158 + 0200, tipos/build limpios y smoke integrado 2/2 con limpieza fuera del sandbox. [Versión, logs y límites](evidencia/2026-12-09/RECONCILIACION/rc08-build-smoke.md).
  - [ ] **RC-08.m:** Resolver fallos globales heredados y verificar la suite completa. RC-08 permanece abierta.
    - [x] **RC-08.m1:** Comparar 26 archivos con ffaa05e5: mismos 254 pasan/85 fallan, cero diferencias de casos. [Evidencia](evidencia/2026-12-09/RECONCILIACION/rc08-regression-baseline.md).
    - [x] **RC-08.m2:** Completar fixtures SQL de contraparte, tesorería y lote terminado. [24 fallos resueltos; 109/109](evidencia/2026-12-09/RECONCILIACION/rc08-sql-fixtures-fix.md).
    - [ ] **RC-08.m3:** Revisar dobles de rutas/consultas y contratos de respuesta vigentes de los archivos restantes.
      - [x] **RC-08.m3a:** Fixtures de listado/captura de CFDI con auth.api y transacción vigentes. [14/14, SQL real](evidencia/2026-12-09/RECONCILIACION/rc08-inventory-auth-fixtures.md).
      - [x] **RC-08.m3b:** Firma opcional de ubicación en expectativas de conteo. [2 fallos resueltos, 6/6](evidencia/2026-12-09/RECONCILIACION/rc08-count-signature-fix.md).
      - [x] **RC-08.m3c:** Dobles de transacción/consultas de permisos de Compras. [3 fallos resueltos, 6/6](evidencia/2026-12-09/RECONCILIACION/rc08-purchasing-profile-fixtures.md).
      - [x] **RC-08.m3d:** Datos obligatorios de vencimiento/comprobante en casos financieros positivos. [11 fallos resueltos, 70/70](evidencia/2026-12-09/RECONCILIACION/rc08-finance-required-inputs.md).
    - [ ] **RC-08.m4:** Investigar reglas de turnos, seed y contención; resolver según contrato y ejecutar regresión global tras los cambios.
- [ ] **RC-09:** Revalidar permisos funcionales (depende: RC-07, RC-08).
  - [x] **RC-09.a:** Contrato/enforcement/cobertura focales, V1 17/17. [Evidencia parcial](evidencia/2026-12-09/RECONCILIACION/permisos.md); sesiones integradas pendientes.
- [ ] **CP-3:** revisar últimas tres tareas, VDOC y VAPP aplicable.

## Aceptación individual por lotes

- [ ] **AF-01:** Vistas y permisos por persona — 19.1, 19.2, 19.3 (depende: RC-09).
- [ ] **AF-02:** Vistas y permisos por persona — 19.4, 19.5, 19.6 (depende: AF-01).
- [ ] **AF-03:** Vistas y permisos por persona — 19.7, 19.8 (depende: AF-02).
- [ ] **CP-AF-03:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.
- [ ] **AF-04:** Organización y configuración del grupo — 01.01, 01.02, 01.03 (depende: AF-03).
- [ ] **AF-05:** Organización y configuración del grupo — 01.04, 01.05, 01.06 (depende: AF-04).
- [ ] **AF-06:** Workflows y ejecución operativa — 03.01, 03.02, 03.03 (depende: AF-05).
- [ ] **CP-AF-06:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.
- [ ] **AF-07:** Workflows y ejecución operativa — 03.04, 03.05, 03.06 (depende: AF-06).
- [ ] **AF-08:** Workflows y ejecución operativa — 03.07 (depende: AF-07).
- [ ] **AF-09:** Evidencia y verificación — 04.01, 04.02, 04.03 (depende: AF-08).
- [ ] **CP-AF-09:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.
- [ ] **AF-10:** Evidencia y verificación — 04.04, 04.05, 04.06 (depende: AF-09).
- [ ] **AF-11:** Evidencia y verificación — 04.07, 04.08 (depende: AF-10).
- [ ] **AF-12:** Excepciones, incidentes y acciones correctivas — 05.01, 05.02, 05.03 (depende: AF-11).
- [ ] **CP-AF-12:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.
- [ ] **AF-13:** Excepciones, incidentes y acciones correctivas — 05.04, 05.05, 05.06 (depende: AF-12).
- [ ] **AF-14:** Excepciones, incidentes y acciones correctivas — 05.07, 05.08, 05.09 (depende: AF-13).
- [ ] **AF-15:** Casos transversales de excepción — 05.C1, 05.C2, 05.C3 (depende: AF-14).
- [ ] **CP-AF-15:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.
- [ ] **AF-16:** Casos transversales de excepción — 05.C4, 05.C5, 05.C6 (depende: AF-15).
- [ ] **AF-17:** Casos transversales de excepción — 05.C7 (depende: AF-16).
- [ ] **AF-18:** Centro de Control del Grupo — 02.01, 02.02, 02.03 (depende: AF-17).
- [ ] **CP-AF-18:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.
- [ ] **AF-19:** Centro de Control del Grupo — 02.04, 02.05, 02.06 (depende: AF-18).
- [ ] **AF-20:** Operación diaria de sucursal — 06.01, 06.02, 06.03 (depende: AF-19).
- [ ] **AF-21:** Operación diaria de sucursal — 06.04, 06.05, 06.06 (depende: AF-20).
- [ ] **CP-AF-21:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.
- [ ] **AF-22:** Operación diaria de sucursal — 06.07, 06.08, 06.09 (depende: AF-21).
- [ ] **AF-23:** Operación diaria de sucursal — 06.10, 06.11, 06.12 (depende: AF-22).
- [ ] **AF-24:** Food Safety, calidad y cumplimiento — 07.01, 07.02, 07.03 (depende: AF-23).
- [ ] **CP-AF-24:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.
- [ ] **AF-25:** Food Safety, calidad y cumplimiento — 07.04, 07.05, 07.06 (depende: AF-24).
- [ ] **AF-26:** Food Safety, calidad y cumplimiento — 07.07, 07.08, 07.09 (depende: AF-25).
- [ ] **AF-27:** Food Safety, calidad y cumplimiento — 07.10, 07.11 (depende: AF-26).
- [ ] **CP-AF-27:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.
- [ ] **AF-28:** Equipos y mantenimiento — 08.01, 08.02, 08.03 (depende: AF-27).
- [ ] **AF-29:** Equipos y mantenimiento — 08.04, 08.05, 08.06 (depende: AF-28).
- [ ] **AF-30:** Equipos y mantenimiento — 08.07, 08.08, 08.09 (depende: AF-29).
- [ ] **CP-AF-30:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.
- [ ] **AF-31:** Equipos y mantenimiento — 08.10, 08.11 (depende: AF-30).
- [ ] **AF-32:** Preguntas de mantenimiento — 08.C1, 08.C2, 08.C3 (depende: AF-31).
- [ ] **AF-33:** Preguntas de mantenimiento — 08.C4 (depende: AF-32).
- [ ] **CP-AF-33:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.
- [ ] **AF-34:** People / Workforce — 09.01, 09.02, 09.03 (depende: AF-33).
- [ ] **AF-35:** People / Workforce — 09.04, 09.05, 09.06 (depende: AF-34).
- [ ] **AF-36:** People / Workforce — 09.07, 09.08, 09.09 (depende: AF-35).
- [ ] **CP-AF-36:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.
- [ ] **AF-37:** People / Workforce — 09.10, 09.11, 09.12 (depende: AF-36).
- [ ] **AF-38:** People / Workforce — 09.13, 09.14, 09.15 (depende: AF-37).
- [ ] **AF-39:** People / Workforce — 09.16 (depende: AF-38).
- [ ] **CP-AF-39:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.
- [ ] **AF-40:** Nómina — 10.01, 10.02, 10.03 (depende: AF-39).
- [ ] **AF-41:** Nómina — 10.04, 10.05, 10.06 (depende: AF-40).
- [ ] **AF-42:** Nómina — 10.07, 10.08, 10.09 (depende: AF-41).
- [ ] **CP-AF-42:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.
- [ ] **AF-43:** Nómina — 10.10, 10.11, 10.12 (depende: AF-42).
- [ ] **AF-44:** Nómina — 10.13, 10.14 (depende: AF-43).
- [ ] **AF-45:** Compras y proveedores — 14.01, 14.02, 14.03 (depende: AF-44).
- [ ] **CP-AF-45:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.
- [ ] **AF-46:** Compras y proveedores — 14.04, 14.05, 14.06 (depende: AF-45).
- [ ] **AF-47:** Compras y proveedores — 14.07, 14.08, 14.09 (depende: AF-46).
- [ ] **AF-48:** Compras y proveedores — 14.10, 14.11, 14.12 (depende: AF-47).
- [ ] **CP-AF-48:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.
- [ ] **AF-49:** Compras y proveedores — 14.13 (depende: AF-48).
- [ ] **AF-50:** Recepción de mercancía — 15.01, 15.02, 15.03 (depende: AF-49).
- [ ] **AF-51:** Recepción de mercancía — 15.04, 15.05, 15.06 (depende: AF-50).
- [ ] **CP-AF-51:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.
- [ ] **AF-52:** Recepción de mercancía — 15.07, 15.08, 15.09 (depende: AF-51).
- [ ] **AF-53:** Recepción de mercancía — 15.10, 15.11 (depende: AF-52).
- [ ] **AF-54:** Catálogo, recetas y food cost — 11.01, 11.02, 11.03 (depende: AF-53).
- [ ] **CP-AF-54:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.
- [ ] **AF-55:** Catálogo, recetas y food cost — 11.04, 11.05, 11.06 (depende: AF-54).
- [ ] **AF-56:** Catálogo, recetas y food cost — 11.07, 11.08, 11.09 (depende: AF-55).
- [ ] **AF-57:** Catálogo, recetas y food cost — 11.10, 11.11, 11.12 (depende: AF-56).
- [ ] **CP-AF-57:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.
- [ ] **AF-58:** Catálogo, recetas y food cost — 11.13, 11.14 (depende: AF-57).
- [ ] **AF-59:** Producción de alimentos — 12.01, 12.02, 12.03 (depende: AF-58).
- [ ] **AF-60:** Producción de alimentos — 12.04, 12.05, 12.06 (depende: AF-59).
- [ ] **CP-AF-60:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.
- [ ] **AF-61:** Producción de alimentos — 12.07, 12.08, 12.09 (depende: AF-60).
- [ ] **AF-62:** Producción de alimentos — 12.10, 12.11, 12.12 (depende: AF-61).
- [ ] **AF-63:** Inventarios — 13.01, 13.02, 13.03 (depende: AF-62).
- [ ] **CP-AF-63:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.
- [ ] **AF-64:** Inventarios — 13.04, 13.05, 13.06 (depende: AF-63).
- [ ] **AF-65:** Inventarios — 13.07, 13.08, 13.09 (depende: AF-64).
- [ ] **AF-66:** Inventarios — 13.10, 13.11, 13.12 (depende: AF-65).
- [ ] **CP-AF-66:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.
- [ ] **AF-67:** Inventarios — 13.13, 13.14, 13.15 (depende: AF-66).
- [ ] **AF-68:** Administración y cuentas por pagar — 16.01, 16.02, 16.03 (depende: AF-67).
- [ ] **AF-69:** Administración y cuentas por pagar — 16.04, 16.05, 16.06 (depende: AF-68).
- [ ] **CP-AF-69:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.
- [ ] **AF-70:** Administración y cuentas por pagar — 16.07, 16.08, 16.09 (depende: AF-69).
- [ ] **AF-71:** Administración y cuentas por pagar — 16.10, 16.11, 16.12 (depende: AF-70).
- [ ] **AF-72:** Administración y cuentas por pagar — 16.13, 16.14, 16.15 (depende: AF-71).
- [ ] **CP-AF-72:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.
- [ ] **AF-73:** Administración y cuentas por pagar — 16.16, 16.17, 16.18 (depende: AF-72).
- [ ] **AF-74:** Fuentes de ventas — 18.F1, 18.F2, 18.F3 (depende: AF-73).
- [ ] **AF-75:** Fuentes de ventas — 18.F4, 18.F5 (depende: AF-74).
- [ ] **CP-AF-75:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.
- [ ] **AF-76:** Ventas y canales — 18.R1, 18.R2, 18.R3 (depende: AF-75).
- [ ] **AF-77:** Ventas y canales — 18.R4, 18.R5, 18.R6 (depende: AF-76).
- [ ] **AF-78:** Ventas y canales — 18.R7, 18.R8 (depende: AF-77).
- [ ] **CP-AF-78:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.
- [ ] **AF-79:** Finanzas, tesorería y control económico — 17.01, 17.02, 17.03 (depende: AF-78).
- [ ] **AF-80:** Finanzas, tesorería y control económico — 17.04, 17.05, 17.06 (depende: AF-79).
- [ ] **AF-81:** Finanzas, tesorería y control económico — 17.07, 17.08, 17.09 (depende: AF-80).
- [ ] **CP-AF-81:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.
- [ ] **AF-82:** Finanzas, tesorería y control económico — 17.10, 17.11, 17.12 (depende: AF-81).
- [ ] **AF-83:** Finanzas, tesorería y control económico — 17.13, 17.14, 17.15 (depende: AF-82).
- [ ] **AF-84:** Finanzas, tesorería y control económico — 17.16, 17.17, 17.18 (depende: AF-83).
- [ ] **CP-AF-84:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.
- [ ] **AF-85:** Finanzas, tesorería y control económico — 17.19, 17.20, 17.21 (depende: AF-84).
- [ ] **AF-86:** Finanzas, tesorería y control económico — 17.22 (depende: AF-85).
- [ ] **CP-AF-86:** últimas 2–3 tareas AF revisadas; evidencia por fila, regresión y VDOC.

## Requisitos originales complementarios (RC-02/03/04)

Son brechas de aceptación/contrato conservadas; no fallos productivos nuevos demostrados. Cada hijo hereda criterios, dependencias y verificación de su tabla de equivalencias y se divide antes de cualquier corrección que exceda cinco archivos. No inventar filas de matriz ni cerrar un padre por una aceptación de otro módulo.

- [ ] **G-AGU-01.a:** Contrato de acumulados de subsidio/ISR. Criterios, dependencias, verificación y tamaño en [ficha de equivalencias](evidencia/2026-12-09/RECONCILIACION/equivalencias-agu-dias.md).
- [ ] **G-AGU-01.b:** Consumidor del ajuste mensual validado. Criterios, dependencias, verificación y tamaño en [ficha de equivalencias](evidencia/2026-12-09/RECONCILIACION/equivalencias-agu-dias.md).
- [ ] **G-AGU-02:** HTTP completo aguinaldo/tesorería con sesión y runtime. Criterios, dependencias, verificación y tamaño en [ficha de equivalencias](evidencia/2026-12-09/RECONCILIACION/equivalencias-agu-dias.md).
- [ ] **G-AGU-03:** Job completo de recordatorio con canal de prueba. Criterios, dependencias, verificación y tamaño en [ficha de equivalencias](evidencia/2026-12-09/RECONCILIACION/equivalencias-agu-dias.md).
- [ ] **G-DIA-01:** Noches/solapamientos y preview→run integrados. Criterios, dependencias, verificación y tamaño en [ficha de equivalencias](evidencia/2026-12-09/RECONCILIACION/equivalencias-agu-dias.md).
- [ ] **G-AGU-04:** Pago de excedente verificable e idempotente. Criterios, dependencias, verificación y tamaño en [ficha de equivalencias](evidencia/2026-12-09/RECONCILIACION/equivalencias-agu-dias.md).
- [ ] **G-LEG-01:** Overrides laborales consumidos. Criterios, dependencias, verificación y tamaño en [ficha de equivalencias](evidencia/2026-12-09/RECONCILIACION/equivalencias-legal-p2.md).
- [ ] **G-LEG-02:** Readiness por sucursal. Criterios, dependencias, verificación y tamaño en [ficha de equivalencias](evidencia/2026-12-09/RECONCILIACION/equivalencias-legal-p2.md).
- [ ] **G-LEG-03:** Regresiones y ley/política/iniciativa. Criterios, dependencias, verificación y tamaño en [ficha de equivalencias](evidencia/2026-12-09/RECONCILIACION/equivalencias-legal-p2.md).
- [ ] **G-REF-01:** Ley Silla persistida y autorizada. Criterios, dependencias, verificación y tamaño en [ficha de equivalencias](evidencia/2026-12-09/RECONCILIACION/equivalencias-legal-p2.md).
- [ ] **G-REF-02:** Evento y selección de descanso como política. Criterios, dependencias, verificación y tamaño en [ficha de equivalencias](evidencia/2026-12-09/RECONCILIACION/equivalencias-legal-p2.md).
- [ ] **G-REF-03:** Salud mental con saldo concurrente y privacidad. Criterios, dependencias, verificación y tamaño en [ficha de equivalencias](evidencia/2026-12-09/RECONCILIACION/equivalencias-legal-p2.md).
- [ ] **G-REF-04:** Simulación/autorización de finiquito. Criterios, dependencias, verificación y tamaño en [ficha de equivalencias](evidencia/2026-12-09/RECONCILIACION/equivalencias-legal-p2.md).
- [ ] **G-REF-05:** Baja real vinculada a snapshot autorizado. Criterios, dependencias, verificación y tamaño en [ficha de equivalencias](evidencia/2026-12-09/RECONCILIACION/equivalencias-legal-p2.md).
- [ ] **G-REF-06:** Recordatorios de política recuperables. Criterios, dependencias, verificación y tamaño en [ficha de equivalencias](evidencia/2026-12-09/RECONCILIACION/equivalencias-legal-p2.md).
- [ ] **G-P2-COM.compra:** Compra→obligación con diferencia. Criterios, dependencias, verificación y tamaño en [ficha de equivalencias](evidencia/2026-12-09/RECONCILIACION/equivalencias-legal-p2.md).
- [ ] **G-P2-COM.servicio:** OS→obligación con conformidad. Criterios, dependencias, verificación y tamaño en [ficha de equivalencias](evidencia/2026-12-09/RECONCILIACION/equivalencias-legal-p2.md).
- [ ] **G-P2-AUT.outbox:** Workflow→outbox→efecto durable. Criterios, dependencias, verificación y tamaño en [ficha de equivalencias](evidencia/2026-12-09/RECONCILIACION/equivalencias-legal-p2.md).
- [ ] **G-P2-AUT.holdtime:** Job de hold-time recuperable. Criterios, dependencias, verificación y tamaño en [ficha de equivalencias](evidencia/2026-12-09/RECONCILIACION/equivalencias-legal-p2.md).
- [ ] **G-P2-AUT.snapshots:** Job de snapshots recuperable. Criterios, dependencias, verificación y tamaño en [ficha de equivalencias](evidencia/2026-12-09/RECONCILIACION/equivalencias-legal-p2.md).
- [ ] **G-P2-CTL.dashboard:** KPI→detalle con cobertura. Criterios, dependencias, verificación y tamaño en [ficha de equivalencias](evidencia/2026-12-09/RECONCILIACION/equivalencias-legal-p2.md).
- [ ] **G-P2-CTL.comparacion:** Comparación con mismas fuentes/fecha. Criterios, dependencias, verificación y tamaño en [ficha de equivalencias](evidencia/2026-12-09/RECONCILIACION/equivalencias-legal-p2.md).
- [ ] **G-P2-CTL.brief:** Brief persistido e idempotente. Criterios, dependencias, verificación y tamaño en [ficha de equivalencias](evidencia/2026-12-09/RECONCILIACION/equivalencias-legal-p2.md).
- [ ] **G-P2-INT.terminal:** Fuente terminal hasta banco. Criterios, dependencias, verificación y tamaño en [ficha de equivalencias](evidencia/2026-12-09/RECONCILIACION/equivalencias-legal-p2.md).
- [ ] **G-REC-TEMP:** Temperatura y excepción de recepción. Criterios, dependencias, verificación y tamaño en [ficha de equivalencias](evidencia/2026-12-09/RECONCILIACION/equivalencias-operacion.md).
- [ ] **G-REC-VAL:** Valor conservado al convertir recepción. Criterios, dependencias, verificación y tamaño en [ficha de equivalencias](evidencia/2026-12-09/RECONCILIACION/equivalencias-operacion.md).

## Puertas externas y cierre

- [ ] **RC-10:** Acreditar FiscalAPI remoto (depende: Último lote de Nómina, RC-09).
- [ ] **RC-11:** Acreditar una muestra bancaria real (depende: Últimos lotes de Finanzas y Fuentes/Ventas).
- [ ] **RC-12:** Probar acceso inicial con runtime mínimo (depende: RC-07, RC-08).
- [ ] **CP-puertas-3:** revisar últimas 2–3 tareas terminadas y límites.
- [ ] **RC-13:** Probar contexto de peticiones y jobs (depende: RC-12).
- [ ] **RC-14:** Fijar objetivos de recuperación y carga (depende: RC-08).
- [ ] **RC-15:** Medir carga concurrente (depende: RC-14, todos los lotes funcionales aplicables).
- [ ] **CP-puertas-6:** revisar últimas 2–3 tareas terminadas y límites.
- [ ] **RC-16:** Restaurar una rama real (depende: RC-14, RC-12, RC-13).
- [ ] **RC-17:** Preparar el paquete operativo (depende: RC-12, RC-13, RC-15, RC-16).
- [ ] **RC-18:** Comprobar el runtime operativo (depende: RC-17, autorización concreta aplicable al destino).
- [ ] **CP-puertas-9:** revisar últimas 2–3 tareas terminadas y límites.
- [ ] **RC-19:** Ejecutar el piloto humano (depende: RC-10, RC-11, RC-15, RC-16, RC-18, todos los lotes funcionales).
- [ ] **RC-20:** Cerrar trazabilidad y puerta final (depende: RC-19).
- [ ] **CP-puertas-11:** revisar últimas 2–3 tareas terminadas y límites.

## Reglas de estado

- [ ] Cada brecha reproducida se divide antes de implementar si supera cinco archivos o una sesión.
- [ ] No se cierran padres CF con hijos/criterios pendientes.
- [ ] RC-19 comprueba 20.1/20.2 y cada aceptación operativa aplicable con responsables reales.
- [ ] No declarar 239/239 operativas sin evidencia individual y cierre de puertas aplicables.

Plan y checklist ICP anteriores: [plan preservado](plan-auditoria-icp-previo-2026-12-09.md), [todo preservado](todo-auditoria-icp-previo-2026-12-09.md).
