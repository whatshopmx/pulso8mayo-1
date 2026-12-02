# Contrato operativo del demo

Versión: `2026-12-02.1`. La fuente legible por código es `scripts/seed-demo-contract.ts`.

Cada proceso de seed captura un instante inmutable, en ISO UTC, y deriva su día civil en `America/Mexico_City`. Para repetir un ensayo se puede definir `DEMO_SEED_NOW` en el entorno del proceso, por ejemplo `2026-12-02T18:00:00Z`. Una fecha inválida detiene el arranque. Este reloj sólo pertenece a scripts de demo; no cambia la fecha de la aplicación.

Los helpers `seedDate` y `seedWorkday` usan ese instante por defecto. Las fases que todavía construyen fechas con `new Date()` deben migrarse en SA-12 antes de declarar cumplido el contrato. La aleatoriedad por namespace sigue siendo determinista al reiniciar sus estados; no se prometen UUID idénticos.

| ID lógico | Sucursal | Ejecutor | Revisor | Hechos y resultado esperado |
|---|---|---|---|---|
| condesa-healthy | Condesa | EMPLEADO | GERENTE | Apertura revisada, temperatura en rango y stock suficiente; sin excepción activa. |
| polanco-review | Polanco | EMPLEADO | SUPERVISOR | Temperatura fuera de rango y stock bajo, con evidencia y revisión pendiente. |
| roma-corrected | Roma | EMPLEADO | ADMIN | Desviación, acción correctiva y revisión cerrada; conservar el historial. |

Estos son requisitos de los fixtures, no una certificación de los datos actuales. SA-13–SA-16 deben enlazar hechos reales del seed con estos IDs y comprobar sus resultados. La cobertura esperada es una operación por sucursal, con pasos pertinentes y responsables elegibles. Si falta personal para un rol o turno, se debe registrar falta de cobertura: una cuenta EMPLEADO no sustituye automáticamente al supervisor o gerente.

Los escenarios adversos adicionales requieren ID lógico, motivo y resultado esperado. Un pendiente no cuenta como aprobado, una evidencia ausente no se sustituye por una URL ficticia y una corrección no borra la desviación original. El manifiesto no guarda credenciales, conexiones ni tokens.

La vigencia temporal, los hechos diarios y las proyecciones finales se validarán en SA-12 y SA-19. Este documento no autoriza un reset sobre una base de producción ni envíos externos.
