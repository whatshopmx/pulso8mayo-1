# Correcciones del planificador de turnos

Las rutas `/dashboard/labor/shifts` y `/dashboard/labor/schedule-builder` comparten la misma interfaz; la segunda conserva su redirección a la primera. Se implementaron los ocho hallazgos del informe del 9 de diciembre de 2026, preservando los cambios que ya existían en el workspace.

| Hallazgo | Cambio | Implementación |
|---|---|---|
| Publicación ausente | Revisar y publicar muestra el número de borradores visibles, el alcance y los conflictos. Vuelve a leer y validar antes de confirmar. Los fallos conservan el diálogo y exigen revisar otra vez. | `components/labor/shifts/WeeklyMatrixView.tsx` |
| Validación fallida presentada como éxito | Estados pendiente, validando, verificado y error; acción Reintentar validación. Las respuestas obsoletas no sustituyen la semana vigente. | `hooks/use-shift-validation.ts`, `ShiftSchedulerContainer.tsx` |
| Semana/sucursal perdidas | Plantillas y lote heredan la semana, sucursal y rol activos. El resultado abre la semana y sucursal realmente aplicadas y limpia filtros que podrían ocultar los nuevos borradores. | `ShiftSchedulerContainer.tsx`, `ShiftTemplatePlanner.tsx` |
| Cancelados imposibles de consultar | La vista puede incluir cancelados y exportarlos. Se mantienen fuera de horas activas y validación. El helper semanal conserva su exclusión predeterminada para otros consumidores. | `hooks/use-weekly-schedule.ts`, `EmployeeWeekMatrix.tsx` |
| Selección masiva lenta | Personal acotado a sucursal, búsqueda por nombre/puesto, contexto de puesto/sucursal, Seleccionar resultados y Limpiar selección. Cambiar de sucursal limpia selecciones previas. | `ShiftTemplatePlanner.tsx` |
| Móvil sin disponibilidad | Selector de día y lista de todo el personal visible, con horas de la semana, vacaciones aprobadas y personas sin turno. | `EmployeeWeekMatrix.tsx` |
| Controles compactos | Áreas operativas de al menos 44 px, nombres accesibles con empleado y fecha, y editor que reorganiza sus campos en móvil. | `ShiftCell.tsx`, `EmployeeWeekMatrix.tsx`, `ShiftEditorDialog.tsx` |
| Consultas por tecla e historial completo | Lectura remota acotada a semana y sucursal. Búsqueda, rol y estado se aplican localmente; escribir no genera consultas. La validación conserva el contexto semanal aunque la matriz esté filtrada. | `ShiftSchedulerContainer.tsx` |

El servicio devuelve IDs en `userName` y `branchName`; se resuelven con el catálogo ya cargado antes de buscar, mostrar y exportar. Una regresión con esa respuesta realista falló antes de la corrección y comprueba los nombres visibles y el CSV después de corregirla, sin consultas adicionales.

## Verificación

- Las 12 regresiones nuevas de comportamiento pasan, junto con la prueba de capturas en 1440, 1024 y 390 px. Se verificaron publicación por alcance, fallos y reintento, bloqueos de validación, respuesta obsoleta, cancelados, navegación al rango aplicado, selección por sucursal, cero consultas al escribir, disponibilidad móvil y áreas táctiles.
- Recorrido combinado: **32 pruebas de navegador aprobadas** (13 nuevas, cuatro de asignación masiva, siete de exportación y ocho de plantillas). Las expectativas anteriores se actualizaron para cancelados visibles, búsqueda local y selección de elementos dentro de la tabla.
- Tras resolver los nombres del contrato real y corregir IDs repetidos en los datos simulados de exportación, se repitieron las **31 pruebas funcionales** y todas pasaron. Las capturas ya revisadas se conservaron porque la composición no cambió. Registro final: `.tmp/shifts-final-behavior.log`.
- Dos pruebas unitarias del selector semanal pasan. La prueba de inclusión de cancelados falló antes de corregir el helper y pasó después.
- ESLint pasa para componentes, hooks y pruebas modificados. `git diff --check` no encontró errores de whitespace en el alcance.
- Inspección visual de los tres tamaños: sin desbordamiento horizontal del documento. Se usan componentes reales con fronteras HTTP simuladas, sin escrituras a una base real. El fixture no incluye el shell completo ni la carga de fuentes de Next.
- La suite unitaria focalizada de turnos, catálogo, exportación y reglas obtuvo 102/103. Falla el caso existente de plantilla nocturna `23:00–07:00` en `tests/unit/shifts/template-apply.test.ts`; el servicio y la política que evalúa ese caso no fueron modificados.
- La suite unitaria general se interrumpió después de múltiples fallos fuera de este cambio, incluidos mocks de finanzas, inventario y permisos.

### Bloqueos globales

El build se ejecutó con el mecanismo existente `PULSO_REPORT_BROWSER_TEST=1` para no sobrescribir el directorio del servidor de desarrollo. El primer intento tuvo errores de conexión de fuentes; el reintento fuera del sandbox eliminó esos errores y confirmó tres exportaciones de esquema ausentes:

- `civilProtectionExits` y `civilProtectionExtinguishers` en `app/api/compliance/audit-dossier/route.ts`.
- `payrollItems` en `app/api/sat/certificates/route.ts`.

No se modificaron esas rutas ni el esquema. El typecheck global agotó el heap predeterminado de 2 GB; se inició un reintento con 6 GB y se detuvo para liberar recursos de las pruebas de navegador. No se afirma que el typecheck global esté limpio.

## Evidencia reproducible

```powershell
pnpm.cmd exec playwright test --config tests/playwright-shifts-audit.config.ts
pnpm.cmd test:unit tests/unit/shifts/week-selection.test.ts --maxWorkers=1
pnpm.cmd test:unit tests/unit/shifts tests/unit/labor/shift-rules-mx.test.ts tests/unit/labor/scheduler-catalog.test.ts tests/unit/labor/shift-export.test.ts --maxWorkers=2
```

Capturas: `.tmp/shifts-audit-1440.png`, `.tmp/shifts-audit-1024.png`, `.tmp/shifts-audit-390.png`. Registros: `.tmp/shifts-final-tests.log` (recorrido con capturas), `.tmp/shifts-final-behavior.log` (31 pruebas funcionales de la versión final), `.tmp/shifts-export-final.log` (exportación con IDs únicos).

No se volvió a puntuar la crítica; las puntuaciones archivadas describen la situación anterior a estas correcciones.
