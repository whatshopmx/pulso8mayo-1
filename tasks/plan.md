# Plan de reconciliación y cierre verificable del consolidado

Fecha del plan: 2026-12-09. Ejecución iniciada: 2026-12-10 por invocación de incremental-implementation. Fuente: [investigación solicitada](../docs/2026-12-09-investigacion-plan-consolidado.md). HEAD inspeccionado: `ffaa05e5308f02fd62c8b745775bbc6c2a188a29` más cambios locales ajenos. Estado por incremento en [checklist](todo.md).

## Objetivo

Resolver equivalencias entre octubre, noviembre y el contrato CF; reutilizar implementación y evidencia suficiente; completar aceptación por fila y las puertas operativas. No reiniciar tareas porque su casilla histórica esté vacía. Los 214 registros aceptados incluyen padres/hijos y no representan porcentaje funcional. Los 0/239 operativos son el estado declarado por el tracker de diciembre, no una nueva auditoría operativa.

El plan ICP anterior se conserva íntegro en [plan previo](plan-auditoria-icp-previo-2026-12-09.md) y [checklist previo](todo-auditoria-icp-previo-2026-12-09.md). Sus resultados no se recalifican con este documento.

## Fuentes y hechos que cambian la secuencia

- [Contrato CF-02](evidencia/2026-12-01/CIERRE-FALTANTES/contrato.md) e [inventario de 239 filas](evidencia/2026-12-01/CIERRE-FALTANTES/inventario-239.csv): identidad y aceptación individual.
- [Plan original](../plans/2026-plan-consolidado-trabajo-faltante.md), [checklist original](todo-consolidado-faltante.md), [plan posterior](../plans/2026-11-11-plan-implementacion-faltantes.md), [tracker posterior](todo-implementacion-faltantes.md) y [mapa](mapa-implementacion-faltantes.json): conservar IDs, criterios y evidencia.
- [CF-03 runtime](evidencia/2026-12-01/CIERRE-FALTANTES/runtime.md) ya existe: diagnóstico y seis casos aislados; encontró dueño/BYPASSRLS en conexión local al endpoint operativo. No inspeccionó el proceso desplegado. Su brecha operativa pasa a CF-40, no a repetir CF-03 entero.
- [CF-04 arnés](evidencia/2026-12-01/CIERRE-FALTANTES/harness.md) ya acredita integración aislada; baseline 0158 no prueba las migraciones posteriores de todos los módulos.
- [Perfiles corporativos](evidencia/2026-12-01/CIERRE-FALTANTES/perfiles-corporativos.md), [sucursal](evidencia/2026-12-01/CIERRE-FALTANTES/perfiles-sucursal.md), [autoservicio](evidencia/2026-12-01/CIERRE-FALTANTES/perfiles-autoservicio.md) y [cobertura](evidencia/2026-12-01/CIERRE-FALTANTES/perfiles-cobertura.md) documentan avances posteriores CF-05/06/07; revisar diferencias, sin reconstruir permisos por inferencia.
- [M01](evidencia/2026-12-01/CIERRE-FALTANTES/M01.md), [M03](evidencia/2026-12-01/CIERRE-FALTANTES/M03.md) y [M04](evidencia/2026-12-01/CIERRE-FALTANTES/M04.md) declaran aceptación técnica aislada. M04 está sin seguimiento Git al revisar. No acreditan piloto.
- CodeGraph ubica el contrato actual en `lib/rbac/functional-profiles.ts`, `lib/permissions.ts`, `lib/rbac/abac.ts` y guards `lib/rbac/require-role.ts`; se reutiliza la autorización existente.

Los 94 tests y la validación documental del documento fuente son evidencia histórica de esa investigación. En esta planificación se leyeron documentos y estructura; no se ejecutaron tests, build, proveedores ni conexiones DB.

## Decisiones de ejecución

1. RC identifica trabajo nuevo de reconciliación; AF identifica revisión por filas. No reemplazan ni renumeran CF ni tareas del mapa. Cada resultado enlaza su responsable CF original.
2. Reutilizar solo evidencia que cubra criterio, versión y entorno. Si sigue vigente, el incremento puede cerrarse documentalmente; repetir únicamente la parte afectada o no demostrada.
3. Una fila tiene tres dimensiones separadas: implementación, aceptación técnica aislada y aceptación operativa. SQL como fixture/oráculo no reemplaza servicios reales. Una prueba pura puede bastar para un cálculo puro.
4. Una corrección requiere brecha reproducida y un hijo S/M con máximo cinco archivos incluidos tests. No ejecutar padres amplios. Si una fila/lote excede una sesión, dividir por criterio antes de modificar aplicación.
5. Datos económicos durables, aislamiento empresa/sucursal/propiedad, segregación, auditoría, concurrencia e idempotencia según requisito. No usar ADMIN compartido para finanzas/compras/RH.
6. No modificar código durante este encargo de planificación. Migraciones, mensajes, timbrado y cambios operativos quedan para ejecución con autorización aplicable; preparar primero el resultado revisable.
7. No inventar vigencia normativa: si una corrección modifica reglas fiscales/laborales, contrastar fuentes oficiales vigentes al implementarla. Este plan no hace una revisión legal nueva.

## Dependencias y orden

```text
RC-01 → RC-02 + RC-03 → RC-04 → RC-05 → RC-06
RC-06 → RC-07 + RC-08 → RC-09 → AF (tabla ordenada)
RC-07 + RC-08 → RC-12 → RC-13
RC-08 → RC-14 → RC-16 (también RC-12/13)
AF aplicables + RC-14 → RC-15
Nómina → RC-10; Finanzas/Fuentes/Ventas → RC-11
RC-12/13/15/16 → RC-17 → autorización aplicable → RC-18
AF + RC-10/11/15/16/18 → RC-19 → RC-20
```

CF-09/M02 depende de CF-12/M05: la tabla AF respeta M05 antes de M02. El orden conservador serial de AF evita aceptar consumidores sin revisar antecedentes. Casos, fuentes, preguntas y perfiles conservan su responsable CF original. RC-10/11/12/14 pueden adelantarse al estar satisfechas sus dependencias; no esperan a completar toda la tabla.

## Verificación común

| Código | Comprobación y límite |
|---|---|
| VDOC | `pnpm.cmd exec tsx scripts/validate-faltantes.ts`; `pnpm.cmd run test:unit tests/unit/faltantes-traceability.test.ts --maxWorkers=1 --pool=threads`; `git diff --check`. El validador cubre los artefactos históricos de noviembre; complementar con unicidad/cobertura de inventario CF y equivalencias RC. No acredita operación. |
| VUNIT | `pnpm.cmd run test:unit <archivos seleccionados> --maxWorkers=1 --pool=threads`. Registrar archivo y comando concretos antes de ejecutar, sin separador adicional `--`. |
| VDB | `pnpm.cmd run test:integration <archivo seleccionado> --maxWorkers=1 --pool=threads` contra PostgreSQL aislado identificado; TLS válido. En el entorno que lo requiera, usar el comando Node con `--use-system-ca` documentado por CF-03, nunca desactivar TLS. |
| VE2E | `pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium <spec seleccionado>`; Next producción, sesión y API internas reales; proveedores de prueba explícitos. Respuestas simuladas acreditan solo UI. |
| VAPP | Si cambia aplicación: tests focales, `pnpm.cmd exec tsc --noEmit --incremental false`, `pnpm.cmd exec eslint <archivos>` y build de fase/candidato con `pnpm.cmd run build`. No repetir build por Markdown. |

Cada evidencia nueva: ID/criterio, HEAD y diff relevante, fecha, entorno saneado, comando exacto, exit, fixtures/IDs, antes/después, resultado y limpieza. No sumar corridas solapadas como casos diferentes. Una comprobación no aplicable requiere motivo por fila. La referencia opcional `references/definition-of-done.md` no existe en la skill local; esta barra y CF-02 fijan el terminado.

## Tareas de preparación

### RC-01 — Fijar la versión revisada

**Descripción:** Registrar HEAD, árbol local y vigencia de los artefactos; distinguir versión local, build aislado y despliegue.

**Criterios de aceptación:**
- [ ] HEAD y cambios ajenos inventariados sin incorporarlos.
- [ ] Registro separa evidencia histórica, nueva y entorno sin exponer secretos.
- [ ] Se identifican matriz de 239 filas y fuentes canónicas.

**Verificación:** git rev-parse HEAD; git status --short; cotejo de fuentes.

**Dependencias:** Ninguna.

**Archivos previstos:** `tasks/evidencia/2026-12-09/RECONCILIACION/baseline.md`.

**Tamaño:** S (1–2 archivos); si aparecen más, subdividir antes de ejecutar.

### RC-02 — Reconciliar fiscal, aguinaldo y días

**Descripción:** Comparar cada criterio de FIS-01/02/03, AGU-01/02/03/04, DIA-01/02 y OPS-02.nómina con su evidencia posterior; atender límites F.1/F.2/AGU-03C.3.

**Criterios de aceptación:**
- [ ] Cada ID y criterio tiene implementación, evidencia/versión, alcance y brecha o cierre justificado.
- [ ] Preview, HTTP/job, días, acumulados y dispersión se contrastan individualmente; padre no cierra por un test hijo.
- [ ] Faltantes se vinculan a filas CF o a correcciones S/M; no se reimplementan por casilla antigua.

**Verificación:** lectura por criterio de ambos planes/checklists y evidencia F.1; VDOC.

**Dependencias:** RC-01.

**Archivos previstos:** `tasks/evidencia/2026-12-09/RECONCILIACION/equivalencias-agu-dias.md`.

**Tamaño:** S (1–2 archivos); si aparecen más, subdividir antes de ejecutar.

### RC-03 — Reconciliar legal y reformas

**Descripción:** Resolver equivalencias LEG-01/02/03, REF-01–06, IMSS-LINK y cada hijo P2 contra noviembre y CF.

**Criterios de aceptación:**
- [ ] Cada ID, familia P2 e IMSS conserva requisito original y destino posterior explícito.
- [ ] La evidencia distingue ley vigente, política y simulación; cambios fiscales nuevos exigen fuentes oficiales al ejecutarse.
- [ ] Toda equivalencia parcial o ausente queda pendiente con responsable y criterio verificable.

**Verificación:** revisión cruzada de planes de origen y noviembre; VDOC.

**Dependencias:** RC-01.

**Archivos previstos:** `tasks/evidencia/2026-12-09/RECONCILIACION/equivalencias-legal-p2.md`.

**Tamaño:** S (1–2 archivos); si aparecen más, subdividir antes de ejecutar.

#### Checkpoint CP-1

- [ ] RC-01–03 verificadas y evidencia revisada; dependencias y límites conservados.
- [ ] VDOC sin errores nuevos; VAPP si cambió aplicación; sistema utilizable tras el incremento.

### RC-04 — Reconciliar operación y finanzas

**Descripción:** Completar la equivalencia de OPS, NOM, REC, INV, PROD, EXC, BAN, FIN y VAL originales.

**Criterios de aceptación:**
- [ ] No queda ID original sin relación explícita o brecha justificada.
- [ ] Se separan ensayo de ajuste, conteo físico, archivo bancario y pago real.
- [ ] Se registran los 217 requisitos históricos frente a las 239 identidades posteriores sin borrar ni fusionar IDs.

**Verificación:** comparación por criterio y revisión de links; VDOC.

**Dependencias:** RC-02, RC-03.

**Archivos previstos:** `tasks/evidencia/2026-12-09/RECONCILIACION/equivalencias-operacion.md`.

**Tamaño:** S (1–2 archivos); si aparecen más, subdividir antes de ejecutar.

### RC-05 — Incorporar avances CF posteriores

**Descripción:** Revisar CF-03/04, CF-05.a–g/corporativos, CF-06/07 y CF-08/10/11; corregir el desfase del resumen de diciembre sin ampliar su alcance.

**Criterios de aceptación:**
- [ ] Se enlazan runtime.md, harness.md, perfiles y M01/M03/M04 con HEAD, fecha y límites.
- [ ] Los estados contradictorios de documentos parciales se resuelven cronológicamente por evidencia suficiente, no por última frase encontrada.
- [ ] El M04 local sin seguimiento Git se identifica como evidencia pendiente de revisión; ninguna fila obtiene aceptación operativa por esta reconciliación.

**Verificación:** revisión de fichas y diff; VDOC.

**Dependencias:** RC-04.

**Archivos previstos:** `tasks/evidencia/2026-12-09/RECONCILIACION/estado-cf.md`, `docs/2026-12-09-investigacion-plan-consolidado.md`.

**Tamaño:** S (1–2 archivos); si aparecen más, subdividir antes de ejecutar.

### RC-06 — Actualizar el inventario de pendientes

**Descripción:** Enlazar equivalencias y evidencia CF a las 239 filas manteniendo su identidad y columnas históricas.

**Criterios de aceptación:**
- [ ] 239 IDs únicos, sin pérdidas, con responsable, evidencia y brecha individual.
- [ ] Aceptación técnica aislada y aceptación operativa se registran por separado; conteos se recalculan, no se copian.
- [ ] Cada brecha reproducida tiene hijo de corrección de máximo cinco archivos; los padres CF conservan sus IDs.

**Verificación:** VDOC; recuento Import-Csv por ID y estados; comparación de conjuntos con la matriz.

**Dependencias:** RC-05.

**Archivos previstos:** `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/inventario-239.csv`, `tasks/evidencia/2026-12-09/RECONCILIACION/estado-cf.md`, `tasks/todo-implementacion-faltantes.md`.

**Tamaño:** M (3–5 archivos); si aparecen más, subdividir antes de ejecutar.

#### Checkpoint CP-2

- [ ] RC-04–06 verificadas y evidencia revisada; dependencias y límites conservados.
- [ ] VDOC sin errores nuevos; VAPP si cambió aplicación; sistema utilizable tras el incremento.

### RC-07 — Actualizar el diagnóstico de runtime

**Descripción:** Revisar el diagnóstico CF-03 existente y obtener una lectura actual del destino efectivo identificado, incluido despliegue cuando sea accesible.

**Criterios de aceptación:**
- [ ] Se informa rol efectivo, bypass, propiedad, membresías, grants y journal con fecha/entorno saneados.
- [ ] Se conserva como histórico el hallazgo dueño/BYPASSRLS de diciembre; configuración local no acredita el proceso desplegado.
- [ ] Sin acceso al despliegue, la brecha queda abierta y no impide ensayos aislados.

**Verificación:** VDB de tests/integration/cierre-runtime-db.test.ts en aislado; catálogo destino mediante transacción READ ONLY y ROLLBACK.

**Dependencias:** RC-06.

**Archivos previstos:** `tasks/evidencia/2026-12-09/RECONCILIACION/runtime-actual.md`, `tests/integration/cierre-runtime-db.test.ts`.

**Tamaño:** S (1–2 archivos); si aparecen más, subdividir antes de ejecutar.

### RC-08 — Preparar el arnés vigente

**Descripción:** Reutilizar CF-04 con build de la versión elegida, sesiones independientes y base aislada; extender esquema solo según recorridos seleccionados.

**Criterios de aceptación:**
- [ ] Next + Better Auth + API interna + PostgreSQL reales y dos empresas; nunca URL operativa para fixtures.
- [ ] Baseline 0158 no se presenta como esquema actual completo; migraciones requeridas se revisan en copia desechable.
- [ ] Seed repetible, logout y limpieza comprobados; proveedores externos apagados salvo prueba habilitada.

**Verificación:** pnpm.cmd run build; VE2E tests/e2e/faltantes-smoke.spec.ts.

**Dependencias:** RC-06.

**Archivos previstos:** `playwright.faltantes.config.ts`, `tests/support/faltantes-auth.ts`, `tests/support/faltantes-fixtures.ts`, `tests/e2e/faltantes-smoke.spec.ts`.

**Tamaño:** M (3–5 archivos); si aparecen más, subdividir antes de ejecutar.

### RC-09 — Revalidar permisos funcionales

**Descripción:** Reutilizar matriz, enforcement, navegación y cobertura CF-05; verificar diferencias posteriores con sesiones de FINANZAS/COMPRAS/RH.

**Criterios de aceptación:**
- [ ] Cada perfil tiene permiso positivo y denegación en acciones exclusivas ajenas, vía API y URL directa.
- [ ] Identidad persistida, perfil inválido/ausente, segregación y redacción mantienen su contrato sin degradación a ADMIN.
- [ ] Cobertura se recalcula desde rutas actuales; 127 es una fotografía histórica, no un umbral fijo.

**Verificación:** VUNIT tests/unit/security/functional-profiles-policy.test.ts y tests/unit/security/functional-route-coverage.test.ts; VE2E tests/e2e/faltantes-corporativos.spec.ts.

**Dependencias:** RC-07, RC-08.

**Archivos previstos:** `tasks/evidencia/2026-12-09/RECONCILIACION/permisos.md`, `tests/unit/security/functional-route-coverage.test.ts`, `tests/e2e/faltantes-corporativos.spec.ts`.

**Tamaño:** M (3–5 archivos); si aparecen más, subdividir antes de ejecutar.

#### Checkpoint CP-3

- [ ] RC-07–09 verificadas y evidencia revisada; dependencias y límites conservados.
- [ ] VDOC sin errores nuevos; VAPP si cambió aplicación; sistema utilizable tras el incremento.

## Aceptación por filas: tareas AF

Cada entrada siguiente es una tarea concreta; su descripción es revisar los requisitos exactos de las filas enumeradas, reutilizar evidencia válida y cubrir únicamente la brecha pendiente. El texto normativo de cada requisito se toma de `Requisito` en el inventario CF-02. Todos los campos comunes siguientes forman parte de **cada** tarea AF; no son una autorización para ejecutar un módulo entero.

**Tres criterios de aceptación por tarea:**

- [ ] Cada ID asignado tiene ficha individual: requisito, responsable CF, evidencia vigente y decisión técnica; cualquier parte sin demostrar queda pendiente.
- [ ] Normal/vacío/error-recuperación y permisos positivos/negativos, empresa/sucursal/propiedad probados donde apliquen; resultado durable y auditoría/idempotencia/concurrencia según requisito, o justificación expresa de no aplicabilidad.
- [ ] Versiones, comandos/exit y limpieza registrados; no subir aceptación operativa. Un defecto abre hijo S/M independiente, cuyo cierre precede al cierre técnico del lote.

**Verificación por tarea:** revisar primero `Evidencia_tareas` y el `execution` del mapa para los comandos existentes; registrar selección concreta antes de correr. VUNIT para cálculo puro; VDB/VE2E para integración aplicable; VDOC al actualizar tracker. Una muestra no acepta el resto de IDs.

**Archivos previstos por tarea:** una ficha nueva `tasks/evidencia/2026-12-09/RECONCILIACION/<AF-ID>.md`, hasta dos pruebas focales del módulo identificado en `Evidencia_base`, inventario CF-02 y tracker de noviembre (máximo cinco). Archivo fuente solo en hijo correctivo separado. **Tamaño M, 3–5 archivos**; dividir si tres filas no caben en una sesión. Las tareas de fuentes/casos externos pueden terminar su ensayo aislado y mantener abierta la parte real hasta RC-10/11/19.

| Tarea | Módulo | Filas exactas | Responsable CF original | Dependencia |
|---|---|---|---|---|
| AF-01 | Vistas y permisos por persona | 19.1, 19.2, 19.3 | CF-05; CF-06 | RC-09 |
| AF-02 | Vistas y permisos por persona | 19.4, 19.5, 19.6 | CF-06; CF-05 | AF-01 |
| AF-03 | Vistas y permisos por persona | 19.7, 19.8 | CF-05; CF-07 | AF-02 |
| AF-04 | Organización y configuración del grupo | 01.01, 01.02, 01.03 | CF-08 | AF-03 |
| AF-05 | Organización y configuración del grupo | 01.04, 01.05, 01.06 | CF-08 | AF-04 |
| AF-06 | Workflows y ejecución operativa | 03.01, 03.02, 03.03 | CF-10 | AF-05 |
| AF-07 | Workflows y ejecución operativa | 03.04, 03.05, 03.06 | CF-10 | AF-06 |
| AF-08 | Workflows y ejecución operativa | 03.07 | CF-10 | AF-07 |
| AF-09 | Evidencia y verificación | 04.01, 04.02, 04.03 | CF-11 | AF-08 |
| AF-10 | Evidencia y verificación | 04.04, 04.05, 04.06 | CF-11 | AF-09 |
| AF-11 | Evidencia y verificación | 04.07, 04.08 | CF-11 | AF-10 |
| AF-12 | Excepciones, incidentes y acciones correctivas | 05.01, 05.02, 05.03 | CF-12 | AF-11 |
| AF-13 | Excepciones, incidentes y acciones correctivas | 05.04, 05.05, 05.06 | CF-12 | AF-12 |
| AF-14 | Excepciones, incidentes y acciones correctivas | 05.07, 05.08, 05.09 | CF-12 | AF-13 |
| AF-15 | Casos transversales de excepción | 05.C1, 05.C2, 05.C3 | CF-12;CF-25; CF-12;CF-26; CF-12;CF-27 | AF-14 |
| AF-16 | Casos transversales de excepción | 05.C4, 05.C5, 05.C6 | CF-12;CF-28; CF-12;CF-29; CF-12;CF-30 | AF-15 |
| AF-17 | Casos transversales de excepción | 05.C7 | CF-12;CF-31 | AF-16 |
| AF-18 | Centro de Control del Grupo | 02.01, 02.02, 02.03 | CF-09 | AF-17 |
| AF-19 | Centro de Control del Grupo | 02.04, 02.05, 02.06 | CF-09 | AF-18 |
| AF-20 | Operación diaria de sucursal | 06.01, 06.02, 06.03 | CF-13 | AF-19 |
| AF-21 | Operación diaria de sucursal | 06.04, 06.05, 06.06 | CF-13 | AF-20 |
| AF-22 | Operación diaria de sucursal | 06.07, 06.08, 06.09 | CF-13 | AF-21 |
| AF-23 | Operación diaria de sucursal | 06.10, 06.11, 06.12 | CF-13 | AF-22 |
| AF-24 | Food Safety, calidad y cumplimiento | 07.01, 07.02, 07.03 | CF-14 | AF-23 |
| AF-25 | Food Safety, calidad y cumplimiento | 07.04, 07.05, 07.06 | CF-14 | AF-24 |
| AF-26 | Food Safety, calidad y cumplimiento | 07.07, 07.08, 07.09 | CF-14 | AF-25 |
| AF-27 | Food Safety, calidad y cumplimiento | 07.10, 07.11 | CF-14 | AF-26 |
| AF-28 | Equipos y mantenimiento | 08.01, 08.02, 08.03 | CF-15 | AF-27 |
| AF-29 | Equipos y mantenimiento | 08.04, 08.05, 08.06 | CF-15 | AF-28 |
| AF-30 | Equipos y mantenimiento | 08.07, 08.08, 08.09 | CF-15 | AF-29 |
| AF-31 | Equipos y mantenimiento | 08.10, 08.11 | CF-15 | AF-30 |
| AF-32 | Preguntas de mantenimiento | 08.C1, 08.C2, 08.C3 | CF-15 | AF-31 |
| AF-33 | Preguntas de mantenimiento | 08.C4 | CF-15 | AF-32 |
| AF-34 | People / Workforce | 09.01, 09.02, 09.03 | CF-16 | AF-33 |
| AF-35 | People / Workforce | 09.04, 09.05, 09.06 | CF-16 | AF-34 |
| AF-36 | People / Workforce | 09.07, 09.08, 09.09 | CF-16 | AF-35 |
| AF-37 | People / Workforce | 09.10, 09.11, 09.12 | CF-16 | AF-36 |
| AF-38 | People / Workforce | 09.13, 09.14, 09.15 | CF-16 | AF-37 |
| AF-39 | People / Workforce | 09.16 | CF-16 | AF-38 |
| AF-40 | Nómina | 10.01, 10.02, 10.03 | CF-17 | AF-39 |
| AF-41 | Nómina | 10.04, 10.05, 10.06 | CF-17 | AF-40 |
| AF-42 | Nómina | 10.07, 10.08, 10.09 | CF-17 | AF-41 |
| AF-43 | Nómina | 10.10, 10.11, 10.12 | CF-17 | AF-42 |
| AF-44 | Nómina | 10.13, 10.14 | CF-17 | AF-43 |
| AF-45 | Compras y proveedores | 14.01, 14.02, 14.03 | CF-21 | AF-44 |
| AF-46 | Compras y proveedores | 14.04, 14.05, 14.06 | CF-21 | AF-45 |
| AF-47 | Compras y proveedores | 14.07, 14.08, 14.09 | CF-21 | AF-46 |
| AF-48 | Compras y proveedores | 14.10, 14.11, 14.12 | CF-21 | AF-47 |
| AF-49 | Compras y proveedores | 14.13 | CF-21 | AF-48 |
| AF-50 | Recepción de mercancía | 15.01, 15.02, 15.03 | CF-22 | AF-49 |
| AF-51 | Recepción de mercancía | 15.04, 15.05, 15.06 | CF-22 | AF-50 |
| AF-52 | Recepción de mercancía | 15.07, 15.08, 15.09 | CF-22 | AF-51 |
| AF-53 | Recepción de mercancía | 15.10, 15.11 | CF-22 | AF-52 |
| AF-54 | Catálogo, recetas y food cost | 11.01, 11.02, 11.03 | CF-18 | AF-53 |
| AF-55 | Catálogo, recetas y food cost | 11.04, 11.05, 11.06 | CF-18 | AF-54 |
| AF-56 | Catálogo, recetas y food cost | 11.07, 11.08, 11.09 | CF-18 | AF-55 |
| AF-57 | Catálogo, recetas y food cost | 11.10, 11.11, 11.12 | CF-18 | AF-56 |
| AF-58 | Catálogo, recetas y food cost | 11.13, 11.14 | CF-18 | AF-57 |
| AF-59 | Producción de alimentos | 12.01, 12.02, 12.03 | CF-19 | AF-58 |
| AF-60 | Producción de alimentos | 12.04, 12.05, 12.06 | CF-19 | AF-59 |
| AF-61 | Producción de alimentos | 12.07, 12.08, 12.09 | CF-19 | AF-60 |
| AF-62 | Producción de alimentos | 12.10, 12.11, 12.12 | CF-19 | AF-61 |
| AF-63 | Inventarios | 13.01, 13.02, 13.03 | CF-20 | AF-62 |
| AF-64 | Inventarios | 13.04, 13.05, 13.06 | CF-20 | AF-63 |
| AF-65 | Inventarios | 13.07, 13.08, 13.09 | CF-20 | AF-64 |
| AF-66 | Inventarios | 13.10, 13.11, 13.12 | CF-20 | AF-65 |
| AF-67 | Inventarios | 13.13, 13.14, 13.15 | CF-20 | AF-66 |
| AF-68 | Administración y cuentas por pagar | 16.01, 16.02, 16.03 | CF-23 | AF-67 |
| AF-69 | Administración y cuentas por pagar | 16.04, 16.05, 16.06 | CF-23 | AF-68 |
| AF-70 | Administración y cuentas por pagar | 16.07, 16.08, 16.09 | CF-23 | AF-69 |
| AF-71 | Administración y cuentas por pagar | 16.10, 16.11, 16.12 | CF-23 | AF-70 |
| AF-72 | Administración y cuentas por pagar | 16.13, 16.14, 16.15 | CF-23 | AF-71 |
| AF-73 | Administración y cuentas por pagar | 16.16, 16.17, 16.18 | CF-23 | AF-72 |
| AF-74 | Fuentes de ventas | 18.F1, 18.F2, 18.F3 | CF-34 | AF-73 |
| AF-75 | Fuentes de ventas | 18.F4, 18.F5 | CF-34 | AF-74 |
| AF-76 | Ventas y canales | 18.R1, 18.R2, 18.R3 | CF-34 | AF-75 |
| AF-77 | Ventas y canales | 18.R4, 18.R5, 18.R6 | CF-34 | AF-76 |
| AF-78 | Ventas y canales | 18.R7, 18.R8 | CF-34 | AF-77 |
| AF-79 | Finanzas, tesorería y control económico | 17.01, 17.02, 17.03 | CF-24 | AF-78 |
| AF-80 | Finanzas, tesorería y control económico | 17.04, 17.05, 17.06 | CF-24 | AF-79 |
| AF-81 | Finanzas, tesorería y control económico | 17.07, 17.08, 17.09 | CF-24 | AF-80 |
| AF-82 | Finanzas, tesorería y control económico | 17.10, 17.11, 17.12 | CF-24 | AF-81 |
| AF-83 | Finanzas, tesorería y control económico | 17.13, 17.14, 17.15 | CF-24 | AF-82 |
| AF-84 | Finanzas, tesorería y control económico | 17.16, 17.17, 17.18 | CF-24 | AF-83 |
| AF-85 | Finanzas, tesorería y control económico | 17.19, 17.20, 17.21 | CF-24 | AF-84 |
| AF-86 | Finanzas, tesorería y control económico | 17.22 | CF-24 | AF-85 |

**Checkpoints AF:** después de cada tres tareas AF realmente terminadas, y al terminar el último lote: revisar las tres fichas, correspondencia individual y VDOC; ejecutar regresión del recorrido y VAPP si hubo cambios de aplicación. No marcar por proximidad otras filas del módulo. Al cambiar de módulo, comprobar sus dependencias originales del mapa antes de aceptar; una dependencia incompleta abre pendiente explícito y permite continuar documentación independiente.

## Puertas externas y runtime operativo

Las tareas RC siguientes se ejecutan por dependencias, no por numeración. Proponer objetivos y preparar paquetes no depende de una respuesta externa; afirmar aceptación bancaria, fiscal, de carga o piloto sí depende de sus insumos específicos.

### RC-10 — Acreditar FiscalAPI remoto

**Descripción:** Ejecutar el recorrido fiscal faltante en sandbox remoto con el snapshot aprobado y correlación de respuesta.

**Criterios de aceptación:**
- [ ] Solicitud, respuesta y estado remoto se vinculan al snapshot sin datos sensibles en logs.
- [ ] Error, recuperación y reintento no duplican emisión; simulación local no sustituye sandbox.
- [ ] Si faltan credenciales, queda pendiente y continúa el trabajo independiente.

**Verificación:** VDB/VE2E fiscal dirigido; registrar comando real tras seleccionar arnés y cuenta sandbox.

**Dependencias:** Último lote de Nómina, RC-09.

**Archivos previstos:** `tasks/evidencia/2026-12-09/RECONCILIACION/fiscalapi-remoto.md`, `tests/integration/treasury-payment-runs-fiscalapi-db.test.ts`.

**Tamaño:** S (1–2 archivos); si aparecen más, subdividir antes de ejecutar.

### RC-11 — Acreditar una muestra bancaria real

**Descripción:** Validar layout y conciliación con muestra saneada del banco/canal identificado sin confundir exportación con pago.

**Criterios de aceptación:**
- [ ] Muestra identifica banco, layout, moneda, fechas y procedencia verificable.
- [ ] Cuadre origen/settlement/depósito y discrepancias quedan trazados por IDs.
- [ ] Archivo aceptado, pago y conciliación tienen estados y evidencia distintos.

**Verificación:** recorrido real importación/exportación sobre copia aislada; oráculo por sumas y referencias.

**Dependencias:** Últimos lotes de Finanzas y Fuentes/Ventas.

**Archivos previstos:** `tasks/evidencia/2026-12-09/RECONCILIACION/banco-real.md`.

**Tamaño:** S (1–2 archivos); si aparecen más, subdividir antes de ejecutar.

### RC-12 — Probar acceso inicial con runtime mínimo

**Descripción:** Preparar contrato CF-40 para auth, sesiones y lecturas previas al contexto tenant en réplica aislada.

**Criterios de aceptación:**
- [ ] Acceso inicial de Better Auth funciona sin conceder DML global.
- [ ] LOGIN mínimo sin propiedad/bypass y rechazo de configuración elevada donde corresponde.
- [ ] Dos empresas autenticadas y logout verifican permisos y aislamiento.

**Verificación:** VDB y VE2E smoke bajo runtime restringido; consultas de catálogo.

**Dependencias:** RC-07, RC-08.

**Archivos previstos:** `tasks/evidencia/2026-12-09/RECONCILIACION/runtime-auth.md`, `tests/integration/cierre-runtime-db.test.ts`, `tests/support/faltantes-fixtures.ts`.

**Tamaño:** M (3–5 archivos); si aparecen más, subdividir antes de ejecutar.

#### Checkpoint de puertas 3

- [ ] Resultados de las últimas 2–3 tareas terminadas revisados contra objetivos previos; pendientes externos visibles.
- [ ] VDOC y comprobaciones de aplicación afectada pasan; no se atribuye un build antiguo a la versión actual.

### RC-13 — Probar contexto de peticiones y jobs

**Descripción:** Completar contrato CF-40 con transacciones de pool y trabajos durables en copia aislada.

**Criterios de aceptación:**
- [ ] Contexto no se filtra entre empresas tras commit/rollback y reutilización de conexión.
- [ ] Jobs obtienen empresa/sucursal y permisos explícitos; reintentos conservan idempotencia.
- [ ] Grants efectivos se inventarían por dominio; IF EXISTS histórico no demuestra concesión aplicada.

**Verificación:** VDB runtime; ensayo Inngest de prueba y oráculo durable sin notificaciones reales.

**Dependencias:** RC-12.

**Archivos previstos:** `tasks/evidencia/2026-12-09/RECONCILIACION/runtime-jobs.md`, `tests/integration/cierre-runtime-db.test.ts`, `tests/integration/cierre-runtime-jobs.test.ts (nuevo si hace falta)`.

**Tamaño:** M (3–5 archivos); si aparecen más, subdividir antes de ejecutar.

### RC-14 — Fijar objetivos de recuperación y carga

**Descripción:** Preparar protocolo CF-37 con objetivos de servicio, RPO/RTO y escenarios acordados antes de medir.

**Criterios de aceptación:**
- [ ] Escalas de 3/8/15 sucursales, usuarios/concurrencia y mezcla de operaciones definidos por separado, con métricas de error/latencia.
- [ ] RPO/RTO y umbrales tienen responsable y aprobación registrada; no se inventan valores.
- [ ] Rama/origen de restauración, destino aislado, limpieza y oráculos de integridad quedan identificados.

**Verificación:** revisión del protocolo y confirmación de objetivos con responsable operativo.

**Dependencias:** RC-08.

**Archivos previstos:** `tasks/evidencia/2026-12-09/RECONCILIACION/protocolo-val02.md`.

**Tamaño:** S (1–2 archivos); si aparecen más, subdividir antes de ejecutar.

### RC-15 — Medir carga concurrente

**Descripción:** Ejecutar CF-38 sobre recorridos integrados ya acreditados.

**Criterios de aceptación:**
- [ ] Escalas de 3/8/15 sucursales medidas con usuarios/concurrencia, mezcla y duración del protocolo acordados.
- [ ] Resultados se comparan con umbrales sin cambiarlos después de medir.
- [ ] Se comprueban duplicados, integridad monetaria y aislamiento; fallos abren corrección pequeña.

**Verificación:** runner de carga seleccionado en RC-14, métricas crudas y oráculos DB; no sustituir con SELECT acotado.

**Dependencias:** RC-14, todos los lotes funcionales aplicables.

**Archivos previstos:** `tasks/evidencia/2026-12-09/RECONCILIACION/carga.md`, `scripts/cierre-carga.ts (nuevo si hace falta)`.

**Tamaño:** S (1–2 archivos); si aparecen más, subdividir antes de ejecutar.

#### Checkpoint de puertas 6

- [ ] Resultados de las últimas 2–3 tareas terminadas revisados contra objetivos previos; pendientes externos visibles.
- [ ] VDOC y comprobaciones de aplicación afectada pasan; no se atribuye un build antiguo a la versión actual.

### RC-16 — Restaurar una rama real

**Descripción:** Ejecutar CF-39 en destino aislado con restauración efectiva y comprobación funcional.

**Criterios de aceptación:**
- [ ] Restauración real desde fuente identificada con tiempos y punto recuperado.
- [ ] RPO/RTO medidos contra objetivos; conteos, saldos, snapshots y login verificados.
- [ ] Limpieza confirmada; SAVEPOINT/rollback no cuenta como restauración.

**Verificación:** operación de restore de proveedor en rama desechable; smoke y cuadre antes/después.

**Dependencias:** RC-14, RC-12, RC-13.

**Archivos previstos:** `tasks/evidencia/2026-12-09/RECONCILIACION/restore.md`.

**Tamaño:** S (1–2 archivos); si aparecen más, subdividir antes de ejecutar.

### RC-17 — Preparar el paquete operativo

**Descripción:** Entregar CF-40 concreto con configuración, grants diferenciales, smoke y reversión probados.

**Criterios de aceptación:**
- [ ] Destino y versión exactos, diferencias mínimas por dominio y secuencia de ejecución.
- [ ] No se reaplican migraciones 0156–0187 por lectura de checklist antiguo ni se usa db:push.
- [ ] Paquete ensayado en réplica y listo para aprobación concreta si no existe autorización aplicable.

**Verificación:** revisión de SQL/configuración y ensayo reversible en réplica; build de la versión candidata.

**Dependencias:** RC-12, RC-13, RC-15, RC-16.

**Archivos previstos:** `tasks/evidencia/2026-12-09/RECONCILIACION/paquete-operativo.md`, `tasks/evidencia/2026-12-09/RECONCILIACION/grants-diff.sql`.

**Tamaño:** S (1–2 archivos); si aparecen más, subdividir antes de ejecutar.

### RC-18 — Comprobar el runtime operativo

**Descripción:** Aplicar el paquete aprobado cuando exista autorización aplicable y verificar el proceso real.

**Criterios de aceptación:**
- [ ] Cambio de privilegios/configuración y smoke corresponden a la versión aprobada.
- [ ] Rol efectivo, auth, tenant/sucursal y jobs se verifican en proceso publicado.
- [ ] Desviación activa el rollback probado; secretos no quedan en evidencia.

**Verificación:** catálogo del destino y smoke con cuentas controladas; registrar resultado y reversión si aplica.

**Dependencias:** RC-17, autorización concreta aplicable al destino.

**Archivos previstos:** `tasks/evidencia/2026-12-09/RECONCILIACION/operacion.md`.

**Tamaño:** S (1–2 archivos); si aparecen más, subdividir antes de ejecutar.

#### Checkpoint de puertas 9

- [ ] Resultados de las últimas 2–3 tareas terminadas revisados contra objetivos previos; pendientes externos visibles.
- [ ] VDOC y comprobaciones de aplicación afectada pasan; no se atribuye un build antiguo a la versión actual.

### RC-19 — Ejecutar el piloto humano

**Descripción:** Completar CF-41 con unidades y personas reales identificadas, después de satisfacer las puertas aplicables.

**Criterios de aceptación:**
- [ ] Personas, funciones y unidades reales del alcance están identificadas; cobertura de las ocho unidades o límite explícito.
- [ ] Día completo: operación, excepciones, cierre, recuperación y revisión por responsables.
- [ ] Cada fila se acepta operativamente solo con evidencia propia; parciales conservan brecha.

**Verificación:** recorridos reales acompañados y acta por fila; verificar específicamente 20.1 y 20.2.

**Dependencias:** RC-10, RC-11, RC-15, RC-16, RC-18, todos los lotes funcionales.

**Archivos previstos:** `tasks/evidencia/2026-12-09/RECONCILIACION/piloto.md`, `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/inventario-239.csv`.

**Tamaño:** S (1–2 archivos); si aparecen más, subdividir antes de ejecutar.

### RC-20 — Cerrar trazabilidad y puerta final

**Descripción:** Completar CF-42 reconciliando estados sin convertir pruebas/documentos en aceptación operativa.

**Criterios de aceptación:**
- [ ] 239 filas con decisión individual; pendientes impiden declarar cierre total.
- [ ] Checklists de octubre/noviembre y resumen actual enlazan evidencia con alcance correcto.
- [ ] Build, regresión y límites externos de la versión final documentados; aprobación humana de cierre registrada.

**Verificación:** VDOC, unitarias/regresiones aplicables, tipos/lint afectados y pnpm.cmd run build de la versión final.

**Dependencias:** RC-19.

**Archivos previstos:** `tasks/todo-consolidado-faltante.md`, `tasks/todo-implementacion-faltantes.md`, `docs/2026-12-09-investigacion-plan-consolidado.md`, `tasks/evidencia/2026-12-09/RECONCILIACION/cierre.md`.

**Tamaño:** M (3–5 archivos); si aparecen más, subdividir antes de ejecutar.

#### Checkpoint de puertas 11

- [ ] Resultados de las últimas 2–3 tareas terminadas revisados contra objetivos previos; pendientes externos visibles.
- [ ] VDOC y comprobaciones de aplicación afectada pasan; no se atribuye un build antiguo a la versión actual.

## Cobertura y cierre

Los 86 lotes AF cubren exactamente 237 filas; RC-19 cubre explícitamente las filas restantes `20.1` y `20.2` (grupo/validación). RC-14/15/16/19 desarrollan CF-37/38/39/41 sin sustituir restauración o piloto con pruebas documentales.

No hay tareas nuevas marcadas completas: los resultados existentes se citan como antecedentes. La ejecución comienza por RC-01 y reconciliación; **CF-12/M05** es el siguiente recorrido de módulo recomendado por las fichas CF anteriores, sujeto a RC-05/06.

## Riesgos y mitigaciones

| Riesgo | Impacto | Mitigación |
|---|---|---|
| Rehacer implementación por checklist viejo | Alto | Equivalencia por criterio antes de código. |
| Resumen de diciembre omite avances CF | Alto | RC-05: estados fechados y alcance técnico/operativo separado. |
| Runtime dueño con bypass / grants omitidos | Alto | Diagnóstico vigente, auth inicial y jobs aislados, paquete diferencial antes del cambio. |
| Baseline 0158 incompleto para algunos recorridos | Alto | Esquema por recorrido y migraciones revisadas en copia; no ejecutar sobre operativo. |
| Evidencia técnica demasiado amplia para una fila | Alto | Ficha individual; un test agregado no acepta requisitos ajenos. |
| Trabajo compartido y artefactos sin Git | Medio | Conservar diff inicial; M04 y tests locales se revisan explícitamente sin adjudicarse su autoría. |
| Lote supera cinco archivos o una sesión | Medio | Dividir antes de implementar; no bajar criterios para cerrar. |
| Insumos externos faltantes | Alto | Mantener puerta concreta abierta y continuar tareas independientes. |

## Decisiones pendientes para ejecución

- Acceso al proceso desplegado, versión objetivo y autorización aplicable a cambios operativos.
- Muestra bancaria saneada con origen y layout; cuenta sandbox FiscalAPI y alcance de prueba.
- Responsables que aprueben métricas de carga, RPO/RTO y duración/mezcla del ensayo.
- Personas y unidades del piloto; aceptación de límites si el piloto no cubre las ocho unidades.
- No se requiere resolver estos puntos para completar la planificación o reconciliación documental.

## Paralelización posible

RC-02 y RC-03 pueden revisarse independientemente tras RC-01; RC-07/08 tras RC-06. La aceptación AF usa por defecto el orden conservador de la tabla; solo separar módulos tras verificar dependencias originales y evitar edición simultánea del inventario/tracker. Restore, grants y cambios operativos requieren coordinación secuencial. No se han delegado tareas en esta planificación.

## Revisión antes de implementar

- [x] Tareas con criterios, verificación, dependencias y tamaño; checkpoints cada 2–3 terminadas.
- [x] 239 identidades asignadas y evidencia histórica separada de operación.
- [x] Plan ICP previo conservado.
- [x] Revisión y aprobación para iniciar incrementos locales: invocación del usuario de incremental-implementation el 2026-12-10; cambios operativos conservan sus condiciones específicas.
