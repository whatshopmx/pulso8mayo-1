# AF-15 y CP-AF-15 — Casos Transversales de Excepción (`05.C1`, `05.C2`, `05.C3`)

- **Commit de código y pruebas:** `716ec3da` (`chore/consolidado-reconciliacion-20261210`)
- **Build verificado (candidato aislado `.worktrees/af04-validation`):** `1YtHOJEoYvX672GtQ19n4`
- **Archivos tocados (4):**
  1. `lib/services/evidence-subject-service.ts`
  2. `app/api/exceptions/[id]/evidence/route.ts`
  3. `tests/unit/exceptions/exception-evidence-cross-subject.test.ts`
  4. `tests/unit/exceptions/exc05-canonical-ui-actions-v3.test.ts`

## Hallazgo y remediación

La auditoría transversal de excepciones y evidencias (`05.C1–05.C3`) reprodujo dos brechas graves:
- **Borrado cruzado de evidencias entre dominios/sujetos (`DELETE /api/exceptions/[id]/evidence`):** la ruta verificaba acceso a la excepción `id`, pero llamaba a `EvidenceSubjectService.removeEvidence({ user, evidenceId })` sin comprobar que `evidenceId` perteneciera a `EXCEPTION` ni a `id`. Además, `removeEvidence` sólo validaba permiso de lectura (`validateSubjectAccess`), permitiendo que un `GERENTE` (que tiene `accounting:read`, no `accounting:update`) borrara lógicamente evidencias financieras (`INVOICE`/`PAYMENT`) con `HTTP 200`, o borrara evidencias de otra excepción.
- **Inyección de URLs inseguras / SSRF (`POST /api/exceptions/[id]/evidence` JSON):** aceptaba esquemas arbitrarios (`javascript:`, `data:text/html`) y direcciones locales/privadas (`http://127.0.0.1`).

### Cambios aplicados
- `lib/services/evidence-subject-service.ts`: `removeEvidence` ahora acepta y valida `expectedSubjectType` y `expectedEntityId` (`404` si no coinciden) y exige permiso de escritura específico del dominio dueño (`accounting:update`, `exceptions:update`, `inventory:update`) antes de ejecutar el soft-delete.
- `app/api/exceptions/[id]/evidence/route.ts`: `DELETE` pasa `expectedSubjectType: "EXCEPTION"` y `expectedEntityId: id`; `POST` (JSON) exige `isSafePublicEvidenceUrl` (`https:` público, bloqueando `javascript:`, `data:`, HTTP plano y hosts locales/privados con `400`).
- `tests/unit/exceptions/exc05-canonical-ui-actions-v3.test.ts`: actualización del mock de `@/lib/api/exception-access` para exponer `assertExceptionOwnerInScope` (introducido en `AF-13`), manteniendo verde toda la regresión de excepciones.

## Verificación

- **RED (`tests/unit/exceptions/exception-evidence-cross-subject.test.ts`):** 2 fallan / 0 pasan (`GERENTE` borraba evidencia `INVOICE` con `200` vía ruta de excepciones).
- **GREEN (`tests/unit/exceptions/`):** 4/4 archivos, **10/10 pruebas pasan** (`assignees-route`, `exceptions-write-scope`, `exception-evidence-cross-subject`, `exc05-canonical-ui-actions-v3`).
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 4 archivos.
- **TypeScript + Next.js Build (`.worktrees/af04-validation`):** `next build` exitoso, Build ID `1YtHOJEoYvX672GtQ19n4`.
- **Resumen CP-AF-15 (lote `AF-13`–`AF-15`):**
  - `AF-13` (`05.04–05.06`, commit `1336a34d`, Build `WF7MlCmQWnQNbeD1sx0hX`).
  - `AF-14` (`05.07–05.09`, commit `e61d73fa`, incidentes/remediación 5/5, Build `NcoKUBJF-8kjK4cAtHxk6`).
  - `AF-15` (`05.C1–05.C3`, commit `716ec3da`, excepciones 10/10, Build `1YtHOJEoYvX672GtQ19n4`).

## Alcance y límites

Este incremento cierra técnicamente `AF-15` (`05.C1`, `05.C2`, `05.C3`) y el checkpoint `CP-AF-15` en candidato aislado. Los casos transversales restantes continúan en `AF-16`/`AF-17` (`05.C4–05.C7`). No certifica aceptación operativa ni puertas finales `RC-18`/`RC-19`.
