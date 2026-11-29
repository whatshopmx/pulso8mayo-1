---
target: app/dashboard/page.tsx
command: audit
score: 11
score_max: 20
p0: 0
p1: 5
p2: 3
p3: 0
validation: source-only
---

# Auditoría técnica del dashboard

## Veredicto de integridad

**No aprobado todavía.** Existe un sistema coherente y específico para HORECA: pulso de aperturas, dotación, frío NOM-251, ventas y excepciones por sucursal. Sin embargo, varios estados expresan una certeza que los datos no sostienen: éxito al vaciar una búsqueda, ausencia de excepciones financieras sin fuente conectada y monitoreo “en vivo” sin actualización periódica del contenido.

El detector de Impeccable devolvió **0 hallazgos** en los archivos de entrada, matriz, banner, avisos, tarjetas de área y bitácora. Esto no prueba accesibilidad ni integridad funcional: las incidencias siguientes se verificaron leyendo las condiciones y los componentes. No se detectaron falsos positivos que descartar.

## Alcance y límites

Entrada `/dashboard`, shell compartido y componentes que renderiza directamente. Se inspeccionaron también los tokens de `app/globals.css`, el botón compartido y el generador de reportes. No es una auditoría de todas las rutas bajo `/dashboard`.

Evaluación sobre el árbol de trabajo actual, que contiene cambios previos del usuario. No se modificó código de producto.

La navegación del navegador a `localhost:3000/dashboard` y `localhost:3001/dashboard` falló con `ERR_CONNECTION_REFUSED`. El intento de arrancar Next.js encontró el puerto 3000 ocupado y después un bloqueo de `.next/dev/lock` perteneciente a otra instancia. No se detuvo esa instancia ni se borró el bloqueo.

**No verificado en ejecución:** capturas desktop/móvil, desbordamientos reales, zoom 200%, orden de foco, anuncios de lector de pantalla, contraste compuesto en ambos temas, consola del dashboard, Core Web Vitals y tamaño del bundle. Las puntuaciones son provisionales y describen la implementación inspeccionada; no certifican WCAG ni rendimiento de producción.

## Salud de implementación

| Dimensión | Puntos / 4 | Evidencia principal |
|---|---:|---|
| Accesibilidad | 2 | Botones dentro de enlaces; movimiento reducido global sin alternativa de carga para esqueletos |
| Rendimiento | 2 | Bibliotecas PDF importadas desde el componente cliente inicial |
| Responsive | 2 | Acciones de 32–36 px; layout usa breakpoints, pero falta validación visual |
| Theming | 3 | Tokens semánticos y variantes oscuras consistentes en los widgets inspeccionados |
| Integridad | 2 | Estados vacíos y actualización de información comunican certezas incorrectas |
| **Total provisional** | **11 / 20** | **Aceptable; requiere trabajo significativo** |

**8 incidencias: 0 P0, 5 P1, 3 P2, 0 P3.** Priorizar veracidad de los estados y del reporte exportado.

## Hallazgos P1 — mayores

### 1. La búsqueda puede convertir alertas existentes en un mensaje de normalidad

- **Ubicación:** `components/dashboard/live/live-command-matrix.tsx:129–138`.
- **Categoría:** Integridad.
- **Evidencia:** `filteredBranches` combina búsqueda y filtro. Cuando queda vacío, el texto depende solamente de `filterMode === "ISSUES_ONLY"` y anuncia “Todas las unidades operan bajo parámetros normales”.
- **Reproducción derivada del código:** tener una sucursal con alerta, activar “Con Alertas” y buscar un nombre inexistente. El contador puede seguir indicando alertas mientras el panel afirma normalidad.
- **Impacto:** un responsable puede dejar de atender incidencias que siguen abiertas.
- **Recomendación:** distinguir cero incidencias globales de cero coincidencias de búsqueda; ofrecer limpiar búsqueda y conservar el total real.
- **Comando:** `$impeccable harden dashboard`.

### 2. Finanzas muestra ausencia de problemas sin tener una fuente conectada

- **Ubicación:** `components/dashboard/group-area-overview.tsx:24–35,75–100`; `components/dashboard/area-card.tsx:93–97`.
- **Categoría:** Integridad.
- **Evidencia:** Finanzas se agrega explícitamente fuera de `ExceptionDomain`; los comentarios confirman que no tiene fuente de excepciones. El array vacío termina en el mismo estado “Sin excepciones abiertas” y check verde que un área efectivamente evaluada.
- **Impacto:** confunde falta de cobertura con ausencia de incidencias financieras.
- **Recomendación:** incorporar un estado de cobertura distinto: “Sin monitoreo de excepciones disponible”, con acceso al área y sin indicador de éxito.
- **Comando:** `$impeccable harden dashboard`.

### 3. El reporte exportado no representa el contexto seleccionado

- **Ubicación:** `components/compliance/report-generator.tsx:18–37`; `app/api/analytics/compliance/route.ts:28–44`.
- **Categoría:** Integridad / manejo de errores.
- **Evidencia:** la petición no envía sucursal ni fechas, aunque el endpoint admite esos parámetros. El PDF imprime literalmente `Organization: Pulso Demo`. Tampoco se comprueba `res.ok` ni la forma de la respuesta antes de construir las métricas.
- **Impacto:** el usuario puede exportar un documento atribuido a otra organización y con alcance distinto al que ve en pantalla. Una respuesta JSON de error podría producir valores ausentes; un error de texto falla al parsearse.
- **Recomendación:** usar organización real, definir y mostrar explícitamente el alcance del reporte, transmitir los filtros pertinentes y validar estado HTTP y datos antes de generar el PDF. El endpoint debe resolver también el alcance autorizado por rol; el código inspeccionado selecciona todas las sucursales de la empresa cuando no recibe una válida.
- **Comando:** `$impeccable harden dashboard`.

### 4. La bitácora anida botones dentro de enlaces

- **Ubicación:** `components/dashboard/recent-workflows-table.tsx:120–158`; `components/ui/button.tsx:45–58`.
- **Categoría:** Accesibilidad.
- **Evidencia:** las cinco variantes de acción renderizan `<Link><Button>…</Button></Link>`. `Button` produce un botón nativo salvo que reciba `asChild`.
- **Impacto:** dos controles anidados para una sola navegación pueden duplicar paradas de teclado y crear ambigüedad de rol y activación para tecnologías asistivas.
- **Estándar:** HTML prohíbe contenido interactivo dentro de un enlace. Revisar además el resultado contra WCAG 2.1.1 y 4.1.2 con teclado y árbol accesible; no se afirma aquí una prueba de conformidad ejecutada.
- **Recomendación:** un único enlace con estilo de botón mediante `<Button asChild><Link … /></Button>`, como ya hace la matriz.
- **Comando:** `$impeccable harden dashboard`.

### 5. “En vivo” describe una instantánea sin actualización de los datos

- **Ubicación:** `components/dashboard/live/live-command-section.tsx:12–31`; `components/dashboard/live/live-pulse-banner.tsx:97–104`; `components/dashboard-session-provider.tsx:47–48`.
- **Categoría:** Integridad.
- **Evidencia:** el servidor obtiene `getLivePulse` al renderizar y pasa props. Los componentes inspeccionados no tienen polling, suscripción o renovación temporal del contenido. El intervalo del proveedor únicamente vuelve a consultar la sesión; no refresca los widgets.
- **Impacto:** mantener abierta la pantalla durante el turno deja cifras antiguas bajo “Monitoreo activo”, sin indicar cuándo se consultaron.
- **Recomendación:** establecer una cadencia de actualización con estados de error y antigüedad, mostrar “Actualizado a…” y permitir actualizar manualmente. Si el producto decide mantener una instantánea, ajustar la promesa del texto.
- **Comando:** `$impeccable harden dashboard`.

## Hallazgos P2 — menores

### 6. Objetivos táctiles pequeños de forma recurrente

- **Ubicación:** `components/dashboard/live/live-command-matrix.tsx:90,98,109,331,343`; `components/dashboard/live/live-rush-alerts.tsx:139`; `components/dashboard/recent-workflows-table.tsx:121`; `components/dashboard/area-card.tsx:106,131`.
- **Categoría:** Responsive.
- **Evidencia:** tamaños declarados `h-8`, `h-9` y mínimos de 36 px en filtros, acciones de alertas y navegación.
- **Impacto:** menor precisión al tocar en tablet durante la operación.
- **Estándar:** no alcanzan la recomendación de 44 × 44 px del playbook ni el objetivo AAA de WCAG 2.5.5. Esto **no demuestra** un fallo AA de 2.5.8, cuyo mínimo es 24 px y admite excepciones.
- **Recomendación:** áreas interactivas de al menos 44 px en dispositivos táctiles, conservando una presentación compacta en escritorio. Confirmar dimensiones computadas y separación.
- **Comando:** `$impeccable adapt dashboard`.

### 7. Movimiento reducido usa una anulación global sin alternativa para esqueletos

- **Ubicación:** `app/globals.css:220–236`; `components/dashboard/live/live-command-section.tsx:43`.
- **Categoría:** Accesibilidad / movimiento.
- **Evidencia:** todas las animaciones pasan a `0.01ms`; solo spinners e indicadores SVG ocupados se exceptúan. El esqueleto del pulso es `animate-pulse` y `aria-hidden`, sin un estado de carga accesible asociado en esa sección.
- **Impacto:** quien reduce movimiento recibe bloques estáticos sin una señal equivalente que comunique que esa sección sigue cargando.
- **Recomendación:** detener ping y pulso decorativos de forma específica; conservar cambios de estado claros y proporcionar un texto/estado de carga accesible por sección. Evitar anunciar cada bloque del esqueleto.
- **Comando:** `$impeccable animate dashboard`.

### 8. Exportar PDF incorpora dependencias antes de necesitarlas

- **Ubicación:** `components/compliance/report-generator.tsx:7–8`; `app/dashboard/page.tsx:61`.
- **Categoría:** Rendimiento.
- **Evidencia:** `jspdf` y `jspdf-autotable` se importan estáticamente en el componente cliente montado desde la cabecera. No existe una frontera de carga bajo demanda en ese componente.
- **Impacto:** el grafo cliente inicial incluye código que solo se usa cuando se exporta. No se cuantificó el coste de descarga, parseo o ejecución.
- **Recomendación:** importar ambas bibliotecas dentro de la acción de exportar, mantener feedback de generación y medir el bundle de producción antes/después.
- **Comando:** `$impeccable optimize dashboard`.

## Patrones y prácticas positivas

Los principales problemas son de estado y confianza: “sin datos”, “sin coincidencias”, “sin incidencias” y “actualizado” necesitan estados distintos. Los tamaños táctiles pequeños también se repiten entre widgets.

Mantener: tokens semánticos con variantes oscuras, tipografía Geist compartida, ausencia de sombras en los widgets revisados, búsquedas con nombre accesible, filtros con `aria-pressed`, severidad con texto accesible además del color, consultas independientes con Suspense, límites de errores en las secciones principales y controles explícitos de sucursal y ejecución por rol en la entrada/bitácora. La bitácora limita la consulta a diez filas y los datos del pulso se obtienen en servidor.

## Orden recomendado

1. **P1 — `$impeccable harden dashboard`:** corregir mensajes vacíos, cobertura financiera, exportación, controles anidados y frescura de datos.
2. **P2 — `$impeccable adapt dashboard`:** ajustar objetivos táctiles y verificar desktop, tablet, móvil y zoom al 200%.
3. **P2 — `$impeccable animate dashboard`:** alternativas intencionales para movimiento reducido y carga.
4. **P2 — `$impeccable optimize dashboard`:** cargar PDF bajo demanda y medir en producción.
5. **`$impeccable polish dashboard`:** pasada final después de resolver lo funcional.

Se pueden ejecutar uno por uno, todos juntos o en el orden que prefieras. Repetir `$impeccable audit dashboard` tras los cambios, con servidor accesible, para confirmar las correcciones y sustituir esta evaluación provisional por evidencia de ejecución.
