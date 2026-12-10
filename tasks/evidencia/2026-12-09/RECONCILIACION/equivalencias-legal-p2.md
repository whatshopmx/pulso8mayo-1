# RC-03 — Equivalencias LEG/REF, IMSS y P2

Fecha: 2026-12-10. Base documental `64f248e3`; código de aplicación heredado y árbol compartido. Estado: **reconciliación documental aceptada**, no aceptación funcional de los frentes originales. No se consultan ni se actualizan normas: LAW/POLICY/INITIATIVE describen la separación de estados del producto, no una opinión de vigencia al día de hoy.

## Legal y reformas: criterio conservado

El plan de noviembre no declara equivalencias exactas para LEG-01–03 ni REF-01–06. La búsqueda literal en ese plan/mapa no encuentra esos IDs; CodeGraph sí localiza implementación relacionada. Por eso se conserva cada requisito original y se abre su aceptación propia, incluso si no tiene fila explícita en la matriz de 239 requisitos.

| ID original y criterios | Implementación/evidencia localizada | Destino y decisión |
|---|---|---|
| LEG-01: ley con fuente, override no más laxo, auditoría y consumo guardar→recargar→calcular | FIS-02 cubre selector fiscal, no overrides laborales. SEC-05.resto.configuracion inventaría tenant_operating_config/policy_overrides (abfa78e, 28-nov) | Relación parcial CF-08/01.04–06 según inventario, no cierre por RLS. G-LEG-01 pendiente por criterio. |
| LEG-02: OFF/WIRING/READY por sucursal, fuente/fecha, auditoría, null no crea obligación | Tabla electronic_registry_readiness y SEC-05.resto.equipo; evidencia SEC-05.resto acredita aislamiento de dominio, no edición/lectura de este dato | G-LEG-02; conservar tabla. No inventar fila equivalente ni borrar por ausencia de consumidor acreditado. |
| LEG-03: límites diarios/semanales, fecha efectiva, ley/política/iniciativa y conteos medidos | Contratos/validadores laborales existentes; FIS-02 declara topes operativos heredados fuera de su aceptación | G-LEG-03: pruebas por límites y vecinos, docs y UI afectadas. Conexión a CF-16/09.* según criterio; no asumir que NOM-02.b los cubre todos. |
| REF-01: puesto/sucursal recuperables, evaluación/estado/fuente, auditoría y 401/403/cross-tenant | CodeGraph: evaluateAndSaveLeySilla en lib/services/compliance/ley-silla-persistence-service.ts y schema labor-reforms.ts; servicio puro existente | G-REF-01: evaluar→guardar→recargar con sesión y dos empresas. Presencia de insert y log no acredita atomicidad de ambos. |
| REF-02: política explícita, fecha válida, selección/vencimiento, actor y consumidor UI | createOffHoursEvent y selectOffHoursCompensatoryRest en lib/services/off-hours-event-persistence-service.ts; guarda legalStatus POLICY | G-REF-02; no presentar la política como ley ni declarar aceptación del endpoint solo por el servicio. |
| REF-03: reutilizar permisos, política/iniciativa, privacidad, saldo aprobado concurrente y retorno por rol | MentalHealthLeaveService devuelve solicitud/estado; esquema de permisos e historia NOM-02.c1 ya existen | G-REF-03; demostrar integración real con leaveRequests y dos solicitudes concurrentes. Servicio puro no acredita persistencia ni saldo. |
| REF-04: inputs/resultado/fecha/fuente/actor; prima IA opt-in; RH autoriza e historia | simulateAndSaveSeverance y authorizeSeveranceSimulation en lib/services/severance-simulation-service.ts; prima opt-in false por defecto | G-REF-04. FIS-03/CONSOLIDACION (189376a, 16-nov) solo prueban calculadora aislada, no todo el circuito autorizado. |
| REF-05: caller real de baja, snapshot autorizado, transparencia, reintento sin doble obligación | linkAuthorizedSeveranceToTermination existe; tracker IMSS identifica baja real por PUT /api/employees/[id] → updateEmployee, no por el antiguo offboard sin callers | G-REF-05: usar ese recorrido al probar; el helper de enlace no demuestra ejecución por el caller real ni atomicidad con la baja. |
| REF-06: plazo/política, dedupe evento/destinatario/ventana/tenant, observabilidad y docs | executeLaborReformRemindersJob en lib/inngest/functions/cron-labor-reform-reminders.ts; consulta eventos pendientes, dedupe por usuario/título y envío inyectable | G-REF-06: prueba durable real, carrera/reintento/aislamiento y cobertura de plazos aplicables de REF-02/03. No enviar notificaciones reales para verificar. |

Estas son brechas de acreditación, no una conclusión de que falte toda la implementación. Antes de corregir negocio: reproducir, fijar contrato y dividir.

## IMSS-LINK

Se conserva [plan IMSS](../../../plan-imss.md) y [tracker IMSS](../../../todo-imss.md). Tasks 1–18 y checkpoint final figuran cerrados históricamente; 0121 tiene GO/aplicación declarados el 24-oct en evidencia/imss-foundation-2026-10-24/README.md. No se reejecuta migración ni se reinicia el circuito. El contrato mantiene generar ≠ registrar: solo acuse confirma. El layout conserva límite de importabilidad no validada contra portal; un layout preparado después en el plan ICP no acepta automáticamente una importación real.

La nota «sin RLS en esta fase» del tracker es histórica: SEC-05.nomina posterior incorpora imss_files/imss_movements en 0181. RC-07 debe contrastar estado del destino; no quitar RLS ni restaurar la fase anterior. CF-16/17 y piloto solo toman lo que corresponda a sus requisitos; un acuse real o validación del portal, si se exige, queda puerta externa explícita.

## P2: equivalencia por unidad ejecutable

Fuentes: Fase 7 de tasks/cierre-sistema-2026-10-17/cierresistemapulsoplan.md; tabla P2 del plan de octubre; plan/mapa/tracker de noviembre. «Aceptado» en tracker significa el entorno declarado en su ficha, no despliegue.

| Original / subtarea mínima | Destino posterior y evidencia | Pendiente original que debe acreditarse |
|---|---|---|
| OPE-01 UI/schedule | OPE-00 → OPE-01.a; evidencia/2026-11-28/OPE-01.a/README.md | Horario/zona/responsable/vigencia y permisos; CF-15/08.*; reutilizar prueba válida y cubrir versión/entorno faltante. |
| OPE-01 job→orden→cierre/próxima ocurrencia | OPE-01.b; evidencia/2026-11-28/OPE-01.b/README.md | Reintento, unicidad, cierre y reloj controlado; CF-15, runtime desplegado RC-13/18. |
| OPE-02 downtime | OPE-02; evidencia/2026-11-28/OPE-02/README.md | Dos averías/reparaciones reales en ensayo aislado; duración e historia. |
| OPE-02 costo/reparar-reemplazar | OPE-02 + COM-01 original | Relación de OS/factura/costo y comparación; analytics puro no demuestra circuito pagable. |
| OPE-03 aceite | OPE-03.aceite; ficha 28-nov | Lectura/unidad/límite/recambio y acción fuera de rango; CF-13/operación aplicable. |
| OPE-03 cocina | OPE-03.cocina; ficha 28-nov | Estación/responsable/ejecución/evidencia/verificador; plantilla no es ejecución. |
| OPE-03 salón | OPE-03.salon; ficha 28-nov | Normal/rechazo/evidencia ausente sin falso cierre. |
| OPE-03 gerente | OPE-03.gerente; ficha 28-nov | Pendientes y alcance por sucursal. |
| OPE-03 handoff | OPE-03.handoff; ficha 28-nov | Origen/receptor, aceptación distinta, reintento sin pérdida; CF-13/operación. |
| COM-01 compra→obligación | No hay COM-01 explícito en noviembre; REC-03, APR-01.compra/factura, BAN-04, FIN-04 son complementarios | G-P2-COM.compra: requisición/OC/recepción/CFDI, delegación/presupuesto y diferencia/reclamo/nota sin deuda duplicada; CF-21/22/23. |
| COM-01 servicio→obligación | APR-01.compra incluye OC/OS (6c46701d + árbol, 27-nov); mantenimiento y CxP existen | G-P2-COM.servicio: OS/cotización/conformidad/factura→tesorería con centro y vencimiento, normal y diferencia; CF-15/23. |
| APR-01 factura | APR-01.factura; evidencia/2026-11-27/APR-01/README.md | Autoridad/motivo/evidencia, cambio material y entrada alternativa; CF-23/19.*. |
| APR-01 gasto | APR-01.gasto; misma ficha | Misma política en UI/servidor, invalidación y dos actores. |
| APR-01 OC | APR-01.compra; misma ficha | Mantener especialización OC y su autoridad. |
| APR-01 OS | APR-01.compra; misma ficha cubre explícitamente OS | No exigir un sexto hijo por nombre: revisar el criterio OS individual de la ficha existente. |
| APR-01 nómina | APR-01.nomina + NOM-03; misma ficha | Aprobación de snapshot, versión y capacidad funcional RH vigentes. |
| APR-01 pago | APR-01.pago; misma ficha | Segregación/segunda firma y no ejecutar pago solo por aprobar documento. |
| PER-01 owner | PER-01.owner → CF-05, perfiles-corporativos.md | 19.1, sesión independiente y alcance. |
| PER-01 operaciones | PER-01.operaciones → CF-05, misma ficha | 19.2; no convertir ausencia de perfil en permiso departamental. |
| PER-01 supervisor | PER-01.supervisor → CF-06, perfiles-sucursal.md | 19.3, cartera/sucursal autorizada. |
| PER-01 gerente | PER-01.gerente → CF-06, misma ficha | 19.4, alcance de sucursal. |
| PER-01 finanzas | PER-01.finanzas + CF-05.a–g/corporativos | 19.5; ADMIN compartido de noviembre no basta al contrato nuevo. |
| PER-01 compras | PER-01.compras + CF-05.a–g/corporativos | 19.6, capacidades exclusivas y denegación positiva. |
| PER-01 RH | PER-01.rh + CF-05.a–g/corporativos | 19.7, salarios/PII y nómina con segregación. |
| PER-01 colaborador | PER-01.colaborador → CF-07, perfiles-autoservicio.md | 19.8; propiedad y compañero inaccesible. READONLY se verifica en alcance aplicable. |
| AUT-01 outbox/extractores | Sin sucesor AUT-01 explícito; INV-01, PROD-02 y evidencia original complementan | G-P2-AUT.outbox: workflow→outbox→extractor→efecto, caída/tenant/señal terminal. |
| AUT-01 SLA | EXC-03.b; ficha de excepciones posterior | Job completo/reintento, escalamiento único y señal terminal; CF-12/25–31 y RC-13/18. |
| AUT-01 hold-time | PROD-02 y rutas de operación | G-P2-AUT.holdtime: recorrido durable por lote con reloj, caída y señal responsable. |
| AUT-01 mantenimiento | OPE-01.b | Misma aceptación job anterior; no duplicar implementación. |
| AUT-01 snapshots | INV-04 y FIN-02.a/b | G-P2-AUT.snapshots: desencadenador/job→snapshot, reintento/versiones y fallo terminal, no solo llamada directa. |
| CTL-01 dashboard | Sin sucesor CTL-01 explícito; VAL M02, EXC-04 y FIN-01/02 complementan | G-P2-CTL.dashboard: KPI→detalle, alcance/fecha/cobertura, sin dato no es salud perfecta; CF-09. |
| CTL-01 comparación | VAL M02 y snapshots financieros | G-P2-CTL.comparacion: comparar las mismas fuentes/fecha/ámbito y calidad; CF-09. |
| CTL-01 brief persistido | morning_briefs tiene RLS en SEC-05.resto.grupo | G-P2-CTL.brief: generar/repetir idempotente, owner/SLA y ausencia visible; RLS no prueba esos criterios. |
| INT-01 POS | INT-01 mapeo, INT-02.pos e INT-03; fichas 28-nov | Archivo→corte/mix/settlement/depósito, procedencia y no duplicados; CF-34, RC-11. |
| INT-01 terminal | BAN-05/06 e INT-03; no hijo INT-02.terminal explícito | G-P2-INT.terminal: formato concreto/identidad y cuadre hasta banco, conservar faltante si no hay muestra. |
| INT-01 agregador | INT-02.uber/rappi/didi/otros + INT-03 | Cada fuente disponible por separado; no afirmar API directa ni control remoto por importar archivo. |

## Registro de brechas sin sucesor exacto

G-LEG-01/02/03 y G-REF-01–06 conservan cada fila de la primera tabla como aceptación propia. Los G-P2 conservan cada subrecorrido de la segunda. **Criterios comunes (tres):** (1) cubrir íntegramente el criterio de su tabla; (2) ficha con versión/entorno/normal-vacío-error/permiso/alcance aplicables; (3) resultado durable, recuperación y limpieza, sin promover aceptación operativa. **Verificación:** VUNIT de reglas, VDB para persistencia/concurrencia y VE2E de interfaz/sesión cuando aplique, comandos seleccionados al iniciar. **Dependencias:** las originales de LEG/REF/P2; G-LEG-03 precede REF-01/02/03; REF-04 precede REF-05; REF-02/03 preceden REF-06; integración usa RC-08/09/12/13.

Cada hijo de aceptación toca ficha + hasta dos pruebas + tracker (S/M, máximo cuatro); si hay implementación faltante, abrir hijo correctivo de máximo cinco archivos antes de editar. RC-06 enlazará este registro para no perder requisitos que las 239 filas no expresan literalmente. No se inventan IDs de matriz.

## Verificación y checkpoint

- Cotejo completo de LEG-01–03, REF-01–06, IMSS-LINK y las nueve familias P2 del plan de octubre; ningún ID se cierra por equivalencia nominal.
- Lectura de servicios persistentes localizados con CodeGraph, fichas APR/OPE/SEC y estado IMSS; no revalidación con búsquedas de símbolos.
- VDOC de RC-01: validador 0 errores, unitarias de trazabilidad 11/11. RC-02 añadió 94/94 focales (6 archivos), sin cambiar los artefactos que valida VDOC.
- CP-1: RC-01/02/03 revisadas y límites conservados. VAPP no aplica a documentos; no se declara build actual, piloto ni despliegue.
