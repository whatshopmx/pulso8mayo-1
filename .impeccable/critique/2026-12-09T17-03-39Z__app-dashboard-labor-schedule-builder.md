---
target: dashboard/labor/shifts y dashboard/labor/schedule-builder
total_score: 23
max_score: 40
na_heuristics:
audit_score: 12
p0_count: 1
p1_count: 4
timestamp: 2026-12-09T17-03-39Z
slug: app-dashboard-labor-schedule-builder
---
Método: dos evaluaciones independientes (A: /root/design_review; B: /root/technical_audit).

Evaluación estática provisional. No se pudo validar la interfaz renderizada. No se modificó código de producto.

Las dos rutas comparten una implementación: app/dashboard/labor/schedule-builder/page.tsx:4 redirige a /dashboard/labor/shifts. Las puntuaciones corresponden a esa única superficie.

## Diagnóstico

El modelo empleado × día, las vacaciones y los conflictos laborales son específicos de la operación HORECA mexicana. La mayor debilidad es el cierre del trabajo: la pantalla crea borradores y promete publicación, pero no conecta una acción para publicar. Cuatro métricas genéricas anteceden la tarea y mezclan catálogo total con semana filtrada; su jerarquía visual queda pendiente de comprobar.

### Heurísticas de diseño

| Heurística | /4 | Hallazgo |
|---|---:|---|
| Visibilidad del estado | 2 | Conflictos sin distinguir comprobación fallida |
| Lenguaje del usuario | 3 | Turnos y sucursal claros; LFT sin ayuda contextual |
| Control y libertad | 2 | Falta publicar |
| Consistencia | 2 | Semana/sucursal no pasan a asignación masiva |
| Prevención de errores | 3 | Vista previa, revalidación y confirmaciones |
| Reconocimiento | 2 | Contexto perdido entre pestañas |
| Eficiencia | 2 | Selección individual de empleados en lote |
| Estética y minimalismo | 2 | Métricas y avisos redundantes; provisional sin render |
| Recuperación | 3 | Editor conserva datos al fallar |
| Ayuda | 2 | Publicación prometida sin acción ni guía |
| Total | 23/40 | Requiere mejoras |

### Auditoría técnica

| Dimensión | /4 | Hallazgo |
|---|---:|---|
| Accesibilidad | 3 | Semántica y Radix; nombres repetidos |
| Rendimiento | 2 | Búsqueda remota por tecla y filtrado semanal cliente |
| Responsive | 2 | Móvil pierde horas y vacaciones |
| Theming | 3 | Tokens coherentes; modo oscuro sin comprobar |
| Integridad | 2 | Publicación, cancelados y validación |
| Total | 12/20 | Trabajo significativo pendiente |

Las puntuaciones son provisionales, basadas en código. No equivalen a conformidad WCAG ni medición de rendimiento.

## Hallazgos priorizados

1. **P0 — Crear borradores sin poder publicar.** ShiftEditorDialog.tsx:99 inicia DRAFT y promete publicación; WeeklyMatrixView.tsx:235 y ShiftCell.tsx:200 no ofrecen esa acción, aunque hooks/use-shifts.ts implementa publishShifts. El gerente no puede cerrar el flujo anunciado dentro de estas rutas. Conectar Revisar y publicar semana con alcance, cantidad de borradores, conflictos y resultado. Comando: $impeccable harden.

2. **P1 — Validación fallida aparece como ausencia de conflictos.** components/labor/shifts/ShiftSchedulerContainer.tsx:104 captura el fallo y limpia validación; hooks/use-shift-validation.ts:70 restablece isValid y listas vacías. El KPI :278 dice Sin conflictos esta semana. Separar pendiente, verificado y fallido, con reintento. Comando: $impeccable harden.

3. **P1 — Plantillas y lote pierden semana y sucursal.** ShiftTemplatePlanner.tsx:21 y :27 inicializan sucursal vacía y semana actual sin heredar filtros. ShiftSchedulerContainer.tsx:334 y :349 sólo refrescan/cambian pestaña. Una creación puede quedar fuera de la semana visible y parecer perdida. Heredar contexto y abrir el rango aplicado al terminar. Comando: $impeccable harden.

4. **P1 — Cancelado es un filtro imposible.** FilterToolbar.tsx:147 ofrece CANCELLED, pero hooks/use-weekly-schedule.ts:106 excluye cancelados siempre. Matriz y exportación quedan vacías aun cuando existan registros. Respetar el filtro o retirar esa opción si la exclusión es deliberada. Comando: $impeccable harden.

5. **P1 — Asignación masiva exige seleccionar todo individualmente.** ShiftTemplatePlanner.tsx:107 enumera empleados sin búsqueda, selección colectiva ni identificación de sucursal/puesto; elegir sucursal no filtra esa lista. Esto penaliza cadenas de 3–15 sucursales y aumenta confusión con homónimos. Filtrar por sucursal por defecto, buscar e incorporar Seleccionar resultados. Comando: $impeccable distill.

6. **P2 — Móvil pierde disponibilidad preventiva.** EmployeeWeekMatrix.tsx:207 muestra turnos por día sin vacaciones, horas acumuladas ni empleados sin turno que sí aparecen en escritorio :124. Mantener resumen de horas y ausencias al asignar. Comando: $impeccable adapt.

7. **P2 — Áreas táctiles compactas.** ShiftCell.tsx:153 usa 32 px; menú :194 y tabs ShiftSchedulerContainer.tsx:288 usan 40 px. Ampliar áreas a 44×44 para operación en tablet. Esto incumple la meta del playbook, pero no demuestra por sí solo una infracción WCAG AA. Comando: $impeccable adapt.

8. **P2 — Búsqueda y consulta sin acotar por semana.** FilterToolbar.tsx:65 actualiza filtros por tecla y hooks/use-shifts.ts:43 consulta cada cambio. ShiftSchedulerContainer.tsx:45 no envía weekStart/weekEnd; filtra después en cliente. Estabilizar búsqueda y consultar intervalo activo. Hay riesgo de peticiones/transferencia creciente, sin latencia cuantificada. Comando: $impeccable optimize.

Conteo consolidado, sin duplicar hallazgos entre A/B: 1 P0, 4 P1, 3 P2, 0 P3.

## Fortalezas

- Matriz empleado/día con horas y vacaciones alineada con la planeación de un gerente.
- Vista previa y revalidación en asignación masiva; errores de guardado conservan el editor abierto.
- Tablas semánticas, caption, scope, labels, foco visible y tokens de tema. El diálogo base ya dispone de scroll y límite de altura; no hay evidencia de modal inaccesible por falta de scroll.

## Carga cognitiva y personas

Carga moderada semanal y alta en lote cuando crece el catálogo: se pierde contexto y la lista completa no tiene segmentación. Los siete días son una estructura natural y no un fallo automático por cantidad de opciones.

El gerente pasa de una planeación asistida por horas/vacaciones a incertidumbre al cambiar de pestaña y a un final sin publicar. El propietario multisucursal recibe métricas con denominadores diferentes. El usuario experto necesita N selecciones individuales. El usuario de lector de pantalla encuentra nombres repetidos Agregar turno sin empleado/fecha (ShiftCell.tsx:78), aunque la tabla sí aporta encabezados.

Observaciones menores: hasta 500 resultados de lote sin resumen colapsable; Completa el catálogo y recarga sin enlace directo. El editor conserva tres columnas en móvil: riesgo por verificar, no recorte demostrado.

## Detector y alcance comprobado

detect.mjs --json sobre app/dashboard/labor/shifts, app/dashboard/labor/schedule-builder y components/labor/shifts: tres ejecuciones con código 0, resultado [], cero reglas y falsos positivos. Se incluyeron los nueve archivos del directorio de componentes. El detector limpio no valida corrección funcional.

Chrome tuvo errores de perfil en subagentes; en el agente principal, crear la página agotó 30 segundos sin conservar pestaña. CUA no encontró navegadores. bsk no conectó por incompatibilidad de protocolo. Por tanto no hay capturas, contraste medido, teclado real, Core Web Vitals, consola, dark mode ni render desktop/móvil. No hubo overlay.

## Próximos pasos propuestos

$impeccable harden para publicación, validación, contexto y cancelados; $impeccable distill para selección masiva; $impeccable adapt para paridad móvil/áreas táctiles; $impeccable optimize para consultas; $impeccable polish al finalizar. Repetir audit tras las correcciones.

Preguntas para priorizar: ¿cerrar primero publicación/validación o simplificar asignación masiva? ¿abordar cinco problemas funcionales o los ocho hallazgos?
