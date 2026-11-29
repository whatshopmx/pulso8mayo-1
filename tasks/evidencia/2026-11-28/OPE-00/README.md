# Evidencia de aceptación — `OPE-00` (Rastrear writers y recorridos operativos)

- **Fecha:** 2026-11-28
- **Base Git (`HEAD`):** `552488c`
- **Ticket:** `OPE-00` — *Rastrear writers y recorridos operativos* (`R / S`, depende de `P0-03`, verificación `D`).
- **Estado:** `aceptado` (`D`).

## Mapa de writers, tablas y recorridos operativos (Frente 6)

| Subfrente / Ticket | Archivos y tablas localizados | Clasificación | Decisión de implementación |
|---|---|---|---|
| **OPE-01.a / OPE-01.b** (Recurrencias y generador de mantenimiento) | Esquema: `lib/db/schema/equipment.ts` (`equipment_maintenance_schedules`, `equipment_maintenance_history`). Lectura: `lib/services/equipment-service.ts:391` (`getEquipmentById` solo lee programaciones activas). Rutas: `app/api/equipment/maintenance/route.ts`, `upcoming/route.ts`, `[id]/maintenance/route.ts`. Cron: `lib/inngest/functions/cron-execute-schedules.ts` (solo workflows, no mantenimiento). | **No localizado (writer ni generador)** | Crear writer/API `app/api/equipment/maintenance/schedules/route.ts` + `lib/services/maintenance-schedule-service.ts` + migración candidata `0173` (zona, responsable, vigencia, clave de ocurrencia única) + cron durable Inngest. |
| **OPE-02** (Historial de mantenimiento y recomendación reparar/reemplazar) | `equipment_maintenance_history` + `app/api/equipment/[id]/maintenance/route.ts` + `app/api/equipment/stats/route.ts`. | **Parcial** | Ampliar con cálculo explicable de downtime, costo acumulado, reincidencia y recomendación reparar/reemplazar sin inventar recomendación ante historial vacío. |
| **OPE-03.aceite** (Medición de aceite / TPM) | Sin tabla ni servicio dedicado localizado en `lib/db/schema` ni `app/api`. | **No localizado** | Crear registro/servicio/API de medición de aceite con unidad, límite vigente, recambio con responsable, acción fuera de rango e historial con evidencia. |
| **OPE-03.cocina / salon / gerente** (Rutinas y checklists) | `lib/services/workflow-execution-service.ts`, `app/api/workflows/*`, `app/api/operations/scheduled/route.ts`, `templates/`. | **Parcial (base localizada)** | Aceptar recorridos reales con estación/responsable/ejecución/verificación/evidencia y aislamiento por sucursal. |
| **OPE-03.handoff** (Entrega de turno) | Sin tabla ni servicio dedicado localizado (`shift_handoffs`). | **No localizado** | Implementar modelo y API de entrega de turno con pendientes trazables, aceptación explícita del receptor e idempotencia. |
| **OPE-04** (Disponibilidad delivery online/offline) | Sin tabla, servicio ni ruta localizada (fila `06.10` única marcada "Sin implementación localizada" en matriz). | **No localizado** | Implementar registro manual de disponibilidad por canal (`UBER_EATS`, `RAPPI`, `DIDI_FOOD`, etc.) con estado, motivo, actor, hora y alerta por umbral. |
| **CMP-01** (Planes correctivos con historial) | `app/api/compliance/nom-035/action-plan/route.ts`, `[id]/route.ts`, `lib/services/compliance/nom035-service.ts`, adaptador `nom035-action-plan.ts`. | **Parcial** | Extender cierre con acción/evidencia/verificador, historial de reaperturas y desacoplamiento de cierre mutuo con `exceptions`. |
