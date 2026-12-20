# AF-42 — Endurecimiento transversal: Ventas, IA de inventario, Reportes externos y Notificaciones de prueba

- **Rama:** `chore/consolidado-reconciliacion-20261210`
- **Commit código/pruebas:** `c2015d72`
- **Build aislado (`.worktrees/af04-validation`):** `W8tg39T8zRCbt2h_IS9Oy`

## Alcance (5 archivos)
1. `app/api/sales/analytics/route.ts` — Aplica `resolveBranchScope` + `assertBranchOfCompany` para impedir que `GERENTE`/`SUPERVISOR` consulte analítica de ventas de otra sucursal o de toda la empresa.
2. `app/api/ai/inventory-insights/route.ts` — Agrega `INVENTORY_INSIGHTS_ROLES` (`403` para `EMPLEADO`), aplica `resolveBranchScope` + `assertBranchOfCompany` y limpia `error: any`.
3. `app/api/external-reports/generate/route.ts` — Agrega `OWNER` a `EXTERNAL_REPORT_ROLES`, aplica `resolveBranchScope` (`403` si `GERENTE`/`SUPERVISOR` intenta emitir JWT para otra sucursal) y `assertBranchOfCompany` (`403`/`404` si sucursal ajena).
4. `app/api/notifications/test-whatsapp/route.ts` — Agrega `TEST_WHATSAPP_ROLES` (`SUPER_ADMIN | OWNER | ADMIN | GERENTE`, `403` para `EMPLEADO`/`SUPERVISOR`/`READONLY`) y valida `resolveBranchScope` cuando `GERENTE` dispara notificaciones hacia otro usuario.
5. `tests/unit/security/af42-cross-domain-rbac-branch-scope.test.ts` — Regresión TDD para los 4 endpoints (4 casos).

## Evidencia de verificación
- **RED:** `node node_modules/vitest/vitest.mjs run tests/unit/security/af42-cross-domain-rbac-branch-scope.test.ts` -> 4 fallos / 0 pasan antes del endurecimiento.
- **GREEN:** `node node_modules/vitest/vitest.mjs run tests/unit/security/af42-cross-domain-rbac-branch-scope.test.ts` -> **4/4** pasan (`1` archivo).
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 5 archivos.
- **Build + TypeScript (`.worktrees/af04-validation`):** `Compiled successfully`, TypeScript y 494 páginas generadas sin errores. `BUILD_ID`: `W8tg39T8zRCbt2h_IS9Oy`.

## Límites
- No realiza envíos reales de WhatsApp ni sustituye `AF-05` ni las puertas `RC-10..RC-20`.
