# Continuación — Reconciliación del consolidado

Fuente del objetivo: [investigación 2026-12-09](../docs/2026-12-09-investigacion-plan-consolidado.md). Este anexo registra el avance posterior a la reorganización externa de tasks/plan.md y tasks/todo.md hacia contabilidad. El árbol compartido conserva la copia del consolidado en tasks/plan-reconciliacion-consolidado-2026-12-09.md y tasks/todo-reconciliacion-consolidado-2026-12-09.md; esos archivos y el nuevo plan principal no se modifican ni se incorporan al commit de este avance.

Registro previo y división por caller: [AF-05.e4a](evidencia/2026-12-09/RECONCILIACION/AF-05-writers.md), commit e1f2ecfc. Las tareas registradas allí conservan sus IDs y criterios; este anexo complementa su estado. Los criterios de aceptación operativa, RC-18/RC-19 y puerta final continúan pendientes.

- [x] **AF-05.e4a:** Matriz de escritores directos, inicialización/herramientas y callers alternativos; 41 hashes, veinte escrituras directas en doce archivos de aplicación. Sin inferir bypass HTTP por ausencia de enlaces en el índice.
- [x] **AF-05.e4b1:** [Atomicidad IMSS](evidencia/2026-12-09/RECONCILIACION/AF-05-imss-atomicity.md): lectura bloqueada, lote e historial en una transacción. Tres archivos, 3d787151. RED 5 pasan/2 fallan; GREEN 366/366, M01 5/5 con rollback/reintento/no-op/cadena entre endpoints; tipos/build/lint sin errores y limpieza cerrada. Build tBj5zve-vbRtj3JM-VP3i.
- [ ] **AF-05.e4b2:** Motivo explícito desde captura IMSS/API, identidad/perfil funcional persistidos y lectura con procedencia. Separar guardias y preparación de fixtures del cambio API/UI si el conjunto supera cinco archivos.
  - [x] **AF-05.e4b2a:** [Guardia funcional IMSS](evidencia/2026-12-09/RECONCILIACION/AF-05-imss-access.md), tres archivos, 7f1038ad: actor/empresa/perfil canónicos, branches:read/update. FINANZAS persistido pasa de 200/registro modificado/un evento a 403/SQL intacto/cero eventos; consulta sin configuración. 386/386, M01 5/5, tipos/build/lint sin errores y limpieza cerrada; candidato aislado de contabilidad concurrente. No amplía perfiles ni delega a GERENTE.
  - [ ] **AF-05.e4b2b:** Preparar fixtures SQL/callers con motivo y dobles de autenticación vigentes por separado; no alterar política de negocio para satisfacer fixtures legados.
  - [ ] **AF-05.e4b2c:** Motivo validado y persistido desde servicio/API/formulario, errores recuperables y pruebas; hasta cinco archivos incluyendo test de rutas y M01, después de preparar fixtures.
  - [ ] **AF-05.e4b2d:** Consulta IMSS con sujeto/procedencia/autor/motivo y permisos, proyección pública y prueba SQL; presentación/recuperación y M01 en grupo de hasta cinco archivos. Mantener la integración general en e5.
- [ ] **AF-05.e4c:** Asignación por join/WhatsApp: identidad/capacidad de invitación, actor/motivo reales y pertenencia/asignación/auditoría atómicas. Dividir por canal antes de modificar.
- [ ] **AF-05.e4d:** Motivo, actor, permisos, atomicidad y carreras en costeo/conteo ciego; separar recorridos.
- [ ] **AF-05.e4e:** Bootstrap onboarding/companies frente a usuario ya asociado, repetición y fallo parcial; contrastar llamadas legadas antes de cambiar firmas.
- [ ] **AF-05.e4f:** Delimitar suscripción simulada y emisión de invitación; reproducir guardias con proveedores simulados y enlazar el frente correspondiente, sin mensajes/pagos reales.
- [ ] **AF-05.e5:** Consulta integrada con procedencia/permisos/paginación y contraste con dominios críticos de AUD-02; no inventar razones/diffs/identidades históricos.
- [ ] **AF-05 / 01.06:** Parciales mientras falten los criterios anteriores. El cierre aislado de b1 no acepta todos los writers ni operación.
