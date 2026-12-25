# G-LEG-02 y G-REF-01..03 — Readiness electrónico, Ley Silla, eventos fuera de jornada y salud mental: alcance por sucursal, tenant y privacidad

- **Fecha:** 2026-12-24
- **Alcance (5 archivos):**
  1. `app/api/compliance/electronic-registry/route.ts` (`G-LEG-02`) — Rechaza consultas cross-branch de `GERENTE`/`SUPERVISOR` (`403`) y valida `assertBranchOfCompany` en `GET` y `PUT` (`400` para sucursal ajena).
  2. `app/api/compliance/ley-silla/route.ts` (`G-REF-01`) — Rechaza consultas cross-branch (`403`) y valida `assertBranchOfCompany` en `GET` y `POST`.
  3. `app/api/labor/off-hours-events/route.ts` (`G-REF-02`) — Rechaza consultas cross-branch (`403`) y valida `assertBranchOfCompany` en `GET` y `POST`.
  4. `app/api/labor/mental-health-leave/route.ts` (`G-REF-03`) — Bloquea `READONLY` en `POST` y consultas de terceros (`403`), y valida pertenencia al tenant (`404`) + `resolveBranchScope` (`403`) sobre el empleado objetivo para roles de sucursal (`GERENTE`/`SUPERVISOR`).
  5. `tests/unit/compliance/g-leg-ref-scope-privacy.test.ts` — Regresión TDD para los 4 endpoints (4 casos).

## Evidencia de verificación
- **RED:** `node node_modules/vitest/vitest.mjs run tests/unit/compliance/g-leg-ref-scope-privacy.test.ts` -> 4 fallos / 0 pasan (`200` en lugar de `403`).
- **GREEN:** `node node_modules/vitest/vitest.mjs run tests/unit/compliance/g-leg-ref-scope-privacy.test.ts` -> **4/4** pasan (`1` archivo).
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 5 archivos.

## Revisión complementaria `G-P2-CTL`
- Auditadas `app/api/executive/brief/latest`, `brief/history`, `twin`, `twin/refresh` y `decisions`: todas exigen `requirePermissionApi("executive", "read"|"refresh"|"resolve")` acotado por `user.companyId`.

## Límites
- Cierre técnico aislado (V1); no sustituye aceptación operativa ni piloto (`RC-18`/`RC-19`).
