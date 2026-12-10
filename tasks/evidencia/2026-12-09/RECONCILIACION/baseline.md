# RC-01 — Línea base de reconciliación

Ejecución: 2026-12-10 (America/Mexico_City). Carpeta 2026-12-09 identifica el plan de origen. Estado: **aceptado documentalmente**; ninguna fila operativa aceptada.

## Identidad y autorización

- HEAD de aplicación al comenzar: `ffaa05e5308f02fd62c8b745775bbc6c2a188a29`.
- Plan preservado en `9bcfe0674a1144c43ca19586953a822c83d35ad8`; no cambia código de aplicación.
- Rama local creada: `chore/consolidado-reconciliacion-20261210`, desde `main`.
- El usuario invocó incremental-implementation tras recibir el plan: autoriza iniciar incrementos locales y satisface su revisión previa. Los cambios operativos conservan sus condiciones específicas.
- Git index vacío antes de empezar. Solo los cinco documentos del plan se incluyeron en el commit anterior; archivos ajenos permanecen fuera del índice.
- El árbol es compartido y cambió durante la lectura: la captura siguiente es la observada tras guardar el plan, no un manifiesto inmutable de otra sesión.

## Árbol ajeno observado

```text
 M app/dashboard/error.tsx
 M app/dashboard/labor/page.tsx
 M app/layout.tsx
 M components/app-sidebar.tsx
 M components/dashboard/live/live-command-matrix.tsx
 M components/sales/financial-kpi-cards.tsx
 M lib/api/__tests__/communications-publish-scope.test.ts
 M plans/2026-12-01-correccion-seed-y-funcionamiento.md
 M playwright.seed-audit.config.ts
 M tasks/evidencia/seed-audit-2026-12-01/implementation.md
 M tasks/todo-auditoria-seed-2026-12-01.md
 M tests/integration/helpers/sales-runtime-next-server.ts
 M tests/support/assignment-browser-server.ts
?? .impeccable/critique/2026-12-08T15-42-49Z__app-dashboard-inventory-suppliers-page-tsx.md
?? .impeccable/critique/2026-12-09T00-17-18Z__app-dashboard-labor-shifts-page-tsx.md
?? .impeccable/critique/2026-12-09T00-17-23Z__app-dashboard-labor-schedule-builder-page-tsx.md
?? .impeccable/critique/2026-12-09T14-53-28Z__app-dashboard-labor-shifts-page-tsx.md
?? .impeccable/critique/2026-12-09T16-14-52Z__app-dashboard-exceptions-page-tsx.md
?? .impeccable/critique/shots/verify-dialog.png
?? .impeccable/critique/shots/verify-shifts-1440.png
?? .impeccable/critique/shots/verify-shifts-390.png
?? .twtest/
?? debug.log
?? plans/2026-12-01-recepcion-transferencias-destino.md
?? scripts/headroom-codex.ps1
?? scripts/tmp-verify-dialog.mjs
?? scripts/tmp-verify-shifts.mjs
?? tasks/evidencia/2026-12-01/CIERRE-FALTANTES/M04.md
?? tests/e2e/faltantes-m04.spec.ts
?? tests/e2e/financial-kpi-coverage.spec.ts
?? tests/integration/treasury-payment-runs-fiscalapi-db.test.ts
```

No se incorporan esos cambios, M04 ni su prueba local por el mero hecho de existir. La documentación puede inspeccionarse para reconciliar su alcance; su aceptación requiere RC-05.

## Fuentes canónicas y alcance

| Fuente | Uso |
|---|---|
| plans/2026-plan-consolidado-trabajo-faltante.md y tasks/todo-consolidado-faltante.md | Criterios e IDs originales de octubre, no estado vigente único |
| plans/2026-11-11-plan-implementacion-faltantes.md | 86 tareas base y dependencias posteriores |
| tasks/mapa-implementacion-faltantes.json | 128 hijos y 214 registros con aceptación documental/aislada |
| docs/matriz-cumplimiento-sistema-2026-11-11.csv | 239 identidades de requisitos; Estado_nuevo no es certificación de despliegue |
| tasks/evidencia/2026-12-01/CIERRE-FALTANTES/contrato.md e inventario-239.csv | Contrato por fila, responsables y brechas |
| tasks/evidencia/2026-12-01/CIERRE-FALTANTES/runtime.md, harness.md y perfiles | Antecedentes aislados fechados; no conexión publicada actual |
| tasks/plan.md y tasks/todo.md | Secuencia RC/AF autorizada para esta ejecución |

## Verificaciones nuevas

| Comando/control | Resultado | Alcance |
|---|---|---|
| git rev-parse HEAD; git status --short; git branch --show-current | Exit 0; identidades y captura anteriores | Solo checkout local |
| pnpm.cmd exec tsx scripts/validate-faltantes.ts | Exit 0; 239 filas, 86 base, 128 hijos, 214 aceptados, 0 errores | Integridad documental |
| pnpm.cmd run test:unit tests/unit/faltantes-traceability.test.ts --maxWorkers=1 --pool=threads | Exit 0; 1 archivo, 11/11; 642 ms | Parser, referencias y contrato documental |
| Import-Csv de inventario y matriz; unicidad, responsables, brechas y comparación de conjuntos de ID | 239/239 IDs únicos; 0 diferencias; 0 responsables/brechas vacíos; matriz 0 aceptados | Ninguna aceptación operativa nueva |
| Lectura de drizzle/meta/_journal.json | Última entrada 0190_inv_rem14_batch_storage_location | Journal local; no demuestra aplicación remota |
| git diff --cached --check antes del commit del plan | Exit 0 | Documentación preparada; sin secretos de configuración |

Los datos de 0190 no sustituyen la captura histórica de 0187. RC-07 debe consultar el destino efectivo con fecha propia. No se ejecutó build nuevo ni suite global: este incremento solo cambia documentación. Tampoco hubo acceso DB, proveedor, mensajes, migraciones ni despliegue.

## Salida y siguiente tarea

RC-01 tiene identidad, fuentes y límites comprobados. RC-02 y RC-03 continúan con equivalencia por criterio; un test existente no acepta automáticamente un padre ni una fila.
