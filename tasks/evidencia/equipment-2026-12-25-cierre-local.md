# Equipos — desbloqueo y cierre de verificación local

Continuación solicitada por el usuario. Se resolvieron los bloqueos de verificación encontrados al cerrar Equipos, conservando los cambios de trabajo existentes. La certificación externa sigue diferida expresamente; no se aplicaron migraciones ni se ejecutaron fixtures en bases remotas.

## Correcciones

- Tres helpers de RH/Ventas ahora admiten `userBranchId` opcional, igual que `AccessContext`. No cambia la resolución de alcance: un gerente sin sucursal no obtiene acceso a otro empleado ni a lotes de otra sucursal. Salud mental conserva el acceso propio previsto por su contrato. Commits `b870e539` y `fb47727b`.
- El expediente de Equipos estrecha el tipo del rol recibido antes de evaluar permisos. No usa una aserción de tipo ni habilita escritura cuando falta el rol. Los recorridos de administrador y solo lectura pasan. Commit `8425f2a0`.
- El helper de servidor captura el puerto numérico después de validar `address()`; el callback de apagado ya no depende de un valor con tipo `string | AddressInfo`. Se incorporó únicamente esta corrección al índice, dejando fuera las opciones de entorno que ya estaban modificadas. Commit `8cf131ba`.
- La prueba de finiquitos incorpora `transaction`/`execute` en su doble de base para acompañar el uso actual de `withCompanyContext`. No se modificó la lógica de cálculo ni se relajó el control de tenant.
- El script de instrumentación local existente en `app/layout.tsx` conserva dirección y configuración, con carga `async` para evitar `no-sync-scripts`. El bloque ya estaba modificado antes de esta entrega y se dejó sin incorporar al commit; no se versionó su configuración local.

## Verificación

| Control | Resultado |
|---|---|
| `pnpm.cmd exec tsc --noEmit --pretty false`, heap 8 GB | Exit 0 sobre el repositorio completo. La ejecución inicial localizó los errores adicionales de helpers, rol y puerto; la final quedó sin diagnósticos. |
| `pnpm.cmd run lint`, heap 8 GB | Exit 0: cero errores y 2.082 advertencias. No se declara eliminada la deuda de advertencias. |
| `pnpm.cmd run build`, heap 8 GB y red autorizada | Exit 0. Compilación en 3.7 minutos, revisión de tipos aprobada y generación de 504 páginas completada. |
| Regresiones `mental-health-optional-branch`, `ref03-mental-health-leave`, `ref04-ref05-severance` y `af52-m12-cedis-m18-tpv-batches-scope` | 15 casos distintos aprobados en cuatro archivos: los ocho casos de salud mental y los siete finales de finiquitos/lotes. Incluyen contexto sin sucursal y rechazo antes de efectos de escritura. |
| `node node_modules/@playwright/test/cli.js test --config playwright.equipment.config.ts` | Exit 0: 17 recorridos completos, incluida vista de solo lectura sin editar/baja/alta de garantía. |
| ESLint focalizado en archivos de la corrección y `git diff --check` | Exit 0; advertencias anteriores en el expediente y layout. |

Salidas locales: `.tmp/equipment-local-closure-types-final.log`, `.tmp/equipment-local-closure-lint.log` y `.tmp/equipment-local-closure-build.log`. La aprobación global corresponde al workspace verificado, con las modificaciones existentes conservadas. No se mezclaron esas modificaciones en los commits propios.

## Estado final

Los bloqueos globales registrados en las fases anteriores quedaron resueltos en esta verificación local. La evidencia histórica no se reescribe: este documento actualiza el estado actual. Siguen pendientes el esquema desplegado/migración 0211, RLS y conexiones independientes, sesión Next real, conciliación de alertas legadas y piloto financiero integrado. Estos puntos forman la certificación externa diferida, no un error oculto de compilación.
