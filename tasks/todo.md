# TODO: Cierre de Brechas RBAC, Alcance por Sucursal y Vistas por Rol

Plan detallado: `tasks/plan.md` · Auditoría en vivo: `rbac-roles-audit.md` (2026-11-27)
Reglas transversales: una sola política (`lib/permissions.ts` + `lib/rbac/*`) · fail-closed en rutas y APIs · defensa en profundidad (proxy + RSC + API) · cero `pinCode`/tokens de invitación expuestos · usar siempre `pnpm` · preservar cambios ajenos en `components/labor/` y `app/dashboard/labor/`.

---

## Phase 1: Foundation — Rutas explícitas y contención de Ejecutivo / Nómina

- [x] **Task 1 (M)** — Cerrar comodín `/dashboard` en `ROUTE_PERMISSIONS` y alinear `OWNER` *(commit `c6a819d`)*
  - [x] Registrar explícitamente `/dashboard/executive`, `/dashboard/budgets`, `/dashboard/exceptions`, `/dashboard/civil-protection`, `/dashboard/labor/payroll`, `/dashboard/compliance/payroll`, `/dashboard/my-tasks` y `/dashboard/notifications` en `lib/rbac/permissions.ts`
  - [x] Retirar ruta muerta `/dashboard/billing` (y alinear `/dashboard/company/subscription`)
  - [x] Incluir `OWNER` explícitamente en todas las rutas administrativas/operativas equivalentes a `SUPER_ADMIN`/`ADMIN`
  - **Verify:** ✅ `permissions.test.ts` (29/29 passed)

- [x] **Task 2 (S)** — Bloquear carga de datos en `/dashboard/executive` antes de consultar servicios *(dep: Task 1, commit `e920d6b`)*
  - [x] Verificar `executive:read` en `app/dashboard/executive/page.tsx` antes de consultar Twin, Morning Brief, Ranking y Decisiones
  - [x] Pasar `canResolve` a `components/dashboard/executive/executive-decision-deck.tsx`
  - [x] Agregar test con spies confirmando cero queries prohibidas en `lib/rbac/__tests__/executive-page-guard.test.ts`
  - **Verify:** ✅ `executive-page-guard.test.ts` (7/7 passed)

- [x] **Task 3 (M)** — Migrar `/api/executive/{twin,feed,reason,decisions}` al recurso `executive` *(dep: Task 1, commit `9cd2ec1`)*
  - [x] Cambiar `reports:read`/`manage` → `executive:read`/`reason`/`resolve` en `twin`, `feed`, `reason` y `decisions`
  - [x] Crear suite negativa/positiva en `tests/unit/executive/executive-api-auth.test.ts`
  - **Verify:** ✅ `executive-api-auth.test.ts` (8/8 passed)

- [x] **Task 4 (S)** — Proteger `/api/executive/{brief/latest,brief/history,twin/refresh}` *(dep: Task 3)*
  - [x] Exigir `requirePermissionApi("executive", "read" | "refresh")` antes de leer briefs o recalcular Twin
  - [x] Crear `tests/unit/executive/executive-brief-refresh-auth.test.ts`
  - **Verify:** ✅ `executive-brief-refresh-auth.test.ts` (7/7 passed; 13/13 archivos, 168 passed)

### Checkpoint 1 (Tasks 1–4)
- [x] `pnpm test:unit lib/rbac/__tests__/ tests/unit/executive/` en verde (13/13 archivos, 168 passed, 0 failed)
- [x] `tsc --noEmit` focalizado sobre archivos de Phase 1 (exit 0, 0 errores) y `eslint` (0 errores)
- [x] Ejecutivo y Nómina cerrados por URL y API para `GERENTE`, `SUPERVISOR`, `EMPLEADO` y `READONLY` (commits `c6a819d`, `e920d6b`, `9cd2ec1`, `5c803b2`)

---

## Phase 2: Cierre de Fugas de Datos en APIs *(paralelizable tras Task 1)*

- [x] **Task 5 (M)** — Corregir doble bug en `/api/budgets` *(dep: Task 1, commit `7afcab3`)*
  - [x] Reemplazar check `inventory:read` por `financial-summary:read` (403 a `EMPLEADO`, `SUPERVISOR`, `READONLY`)
  - [x] Reemplazar `sessionBranchId ?? requestedBranch ?? null` por `resolveBranchScope(user.role, sessionBranchId, requestedBranch)` para que `SUPER_ADMIN`/`OWNER`/`ADMIN` vean las 3 sucursales
  - [x] Crear `tests/unit/budgets/budgets-auth.test.ts`
  - **Verify:** ✅ `budgets-auth.test.ts` (9/9 passed)

- [x] **Task 6 (M)** — Proteger `/api/employees` y `/api/employees/[id]` *(dep: Task 1, commit `efc0091`)*
  - [x] `GET /api/employees`: bloquear `EMPLEADO` (403), forzar `resolveBranchScope` para `GERENTE`/`SUPERVISOR` y redactar salario para `SUPERVISOR`/`READONLY`
  - [x] `GET /api/employees/[id]`: exigir rol gerencial en alcance o propio `id === session.user.id`, aplicando masking de salario/PII fiscal
  - [x] `PUT` / `DELETE /api/employees/[id]`: exigir rol autorizado + sucursal + jerarquía + `auth.user.id` en auditoría
  - [x] Crear `tests/unit/employees/employees-auth.test.ts`
  - **Verify:** ✅ `employees-auth.test.ts` (24/24 passed)

- [x] **Task 7 (M)** — Proteger `/api/users` y `/api/users/[id]` *(dep: Task 1, commit `1422d64`)*
  - [x] Eliminar `pinCode` de todas las respuestas de `UserService`, `GET /api/users` y `GET/PATCH /api/users/[id]`
  - [x] Aplicar `resolveBranchScope` en `GET /api/users` (403 para `EMPLEADO`; `GET /api/users/[id]` permite solo self para `EMPLEADO`)
  - [x] En `PATCH` / `DELETE /api/users/[id]`: verificar `target.companyId === auth.tenantId`, `hasPermission`, sucursal y jerarquía (actual y nuevo rol)
  - [x] Crear `tests/unit/users/users-auth.test.ts`
  - **Verify:** ✅ `users-auth.test.ts` (22/22 passed)

- [x] **Task 8 (S)** — Limpiar tokens en `/api/branches` y acotar `/api/workflows/today` + `POST /api/sales/cuts` *(dep: Task 1, commit `e386c48`)*
  - [x] Omitir `managerInviteToken` e `inviteToken` en `GET /api/branches` para roles sin permiso de invitación y filtrar sucursales visibles por alcance
  - [x] Aplicar `resolveBranchScope` en `GET /api/workflows/today`
  - [x] Aplicar `resolveBranchScope` (fail-closed + bloqueo cross-sucursal) en `POST /api/sales/cuts`
  - [x] Crear `tests/unit/rbac/branch-and-today-scope.test.ts`
  - **Verify:** ✅ `branch-and-today-scope.test.ts` (18/18 passed)

- [x] **Task 9 (M)** — Proteger `/api/civil-protection/*`, `branches-qsr`, `group/exceptions` y `operating-config` *(dep: Task 1)*
  - [x] **9a:** Añadir rol + `resolveBranchScope` en `app/api/civil-protection/{kpis,drills,extinguishers,exits}/route.ts` + `tests/unit/rbac/civil-protection-auth.test.ts`
  - [x] **9b:** Bloquear `EMPLEADO` en `GET /api/group/branches-qsr`, `GET /api/group/exceptions` y exigir `settings:read` en `GET /api/company/operating-config` + `tests/unit/rbac/misc-api-guards.test.ts`
  - **Verify:** ✅ `civil-protection-auth.test.ts` (5/5 passed) · `misc-api-guards.test.ts` (14/14 passed)

### Checkpoint 2 (Tasks 5–9)
- [x] Todas las suites unitarias de Phase 1 + Phase 2 en verde (`19/19` archivos, `260 passed`, `0 failed`)
- [x] `tsc --noEmit` focalizado sobre los 22 archivos de Phase 2 (exit 0, 0 errores) y `eslint` (0 errores)
- [x] Cero fugas de datos cross-rol o cross-sucursal en las APIs auditadas (`budgets`, `employees`, `users`, `branches`, `workflows/today`, `sales/cuts`, `civil-protection/*`, `group/*`, `operating-config`)

---

## Phase 3: Vistas de Entrada, Navegación y Controles Fieles al Rol

- [x] **Task 10 (M)** — Redirección post-login por rol y destino seguro para `EMPLEADO` *(dep: Task 1, commits `5c12afb`, `d57f3ce`, `fbcc0e7`)*
  - [x] Resolver destino post-login con `getDefaultDashboard(role)` (validando `callbackUrl` local y autorizado)
  - [x] Proteger `app/dashboard/page.tsx` para que `EMPLEADO` redirija a `/dashboard/workflows` antes de cargar *Comando de Red*
  - [x] Habilitar autoservicio laboral completo para `EMPLEADO` (`/dashboard/labor/shift-changes`, `/dashboard/labor/vacations`, `/dashboard/labor/leave`) y blindar `/api/shift-change-requests` (sin auto-aprobación ni `pinCode`)
  - [x] Acotar `SUPERVISOR` en Finanzas a operación de piso (`/dashboard/finance/petty-cash` + `/dashboard/sales`)
  - [x] Crear `lib/rbac/__tests__/post-login-routing.test.ts` y `tests/unit/rbac/shift-change-requests-auth.test.ts`
  - **Verify:** ✅ `post-login-routing.test.ts` (10/10) · `shift-change-requests-auth.test.ts` (5/5) · `permissions.test.ts` (30/30)

- [x] **Task 11 (M)** — Acotar UI de `/dashboard/team`, `UserEditSheet` y `RolePermissionMatrix` *(dep: Task 7)*
  - [x] Ocultar acciones en `/dashboard/team` sobre filas no gestionables por jerarquía/sucursal y corregir desactivación (`DELETE /api/users/[id]`)
  - [x] Mostrar todos los roles reales en `UserEditSheet` limitando los asignables al nivel del actor
  - [x] Actualizar `RolePermissionMatrix` en español derivando directamente de `hasPermission` / `hasAccess`
  - [x] Crear `tests/unit/team/team-permissions-ui.test.ts`
  - **Verify:** ✅ `team-permissions-ui.test.ts` (4/4 passed)

- [x] **Task 12 (M)** — Derivar Sidebar, CTAs de Workflows y `FinanceSubnav` desde `ROUTE_PERMISSIONS` *(dep: Task 1, 11)*
  - [x] Filtrar cada ítem de `components/app-sidebar.tsx` con `filterSidebarSections` (`hasAccess`), ocultar secciones vacías y limpiar `groupLabel` huérfanos
  - [x] Exponer `/dashboard/team` para `GERENTE`; `/dashboard/my-tasks`, `/dashboard/labor/shift-changes`, `/dashboard/labor/vacations` y `/dashboard/labor/leave` para `EMPLEADO`
  - [x] Ocultar **«+ Nuevo flujo»** e **«Historial»** en `app/dashboard/workflows/page.tsx` según `hasAccess`
  - [x] Filtrar tabs y menú Configuración (incl. `/dashboard/company/operating-config`) en `components/finance/finance-subnav.tsx` con `hasAccess`
  - [x] Crear `lib/ui/__tests__/sidebar-visibility.test.ts` (invariante cero-403 sobre los 7 roles)
  - **Verify:** ✅ `sidebar-visibility.test.ts` (11/11 passed)

- [x] **Task 13 (S)** — Alinear controles de escritura en `TierBanner` y `bank-accounts` *(dep: Task 1)*
  - [x] Pasar `canManageBilling` desde `app/dashboard/company/subscription/page.tsx` y ocultar botones «Subir a…» / «Cambiar de plan» en `components/company/tier-banner.tsx` cuando `!hasPermission(role, 'billing', 'manage')`
  - [x] Proteger el botón de edición de saldo base (`setAnchorDialog`) con `canEdit` en `app/dashboard/finance/settings/bank-accounts/page.tsx`
  - **Verify:** ✅ `tsc --noEmit` (0 errores) · `eslint` (0 errores)

### Checkpoint 3 (Tasks 10–13)
- [x] Suites unitarias Phase 1–3 en verde (`23/23` archivos, `291 passed`, `1 todo`, `0 failed`)
- [x] `eslint` (0 errores) y `tsc --noEmit` focalizado sobre los 24 archivos de Phase 3 (exit 0, 0 errores)
- [x] Invariante verificado: cero enlaces visibles en sidebar o submenús que arrojen 403 en cualquiera de los 7 roles

---

## Phase 4: Pulido y Verificación Automatizada Multi-Rol

- [ ] **Task 14 (S)** — Correcciones UI menores *(dep: Task 10)*
  - [ ] Reemplazar fallback `"CN"` por iniciales reales del usuario en `components/nav-user.tsx`
  - [ ] Mostrar nombres de empresa y sucursal (en vez de UUIDs crudos) en `/dashboard/profile`
  - [ ] Localizar y corregir error de hidratación React `#418` en roles fijados a sucursal
  - **Verify:** `pnpm exec tsc --noEmit` · `pnpm run lint` · consola limpia en navegador

- [ ] **Task 15 (M)** — Spec E2E Playwright multi-rol con contextos aislados *(dep: Tasks 1–14)*
  - [ ] Crear `tests/e2e/role-permissions-matrix.spec.ts` cubriendo los 5 roles del seed en contextos independientes
  - [ ] Validar landing, sidebar sin 403, rutas prohibidas (403), scope de sucursal en APIs y consola sin `#418`/`#185`
  - **Verify:** `pnpm test:e2e tests/e2e/role-permissions-matrix.spec.ts --project=chromium`

### Checkpoint 4: Complete
- [ ] `pnpm test:unit`, `pnpm exec tsc --noEmit`, `pnpm run lint` y `pnpm run build` en verde
- [ ] `tests/e2e/role-permissions-matrix.spec.ts` verde para los 5 roles
- [ ] Revisión final y aprobación del usuario antes de desplegar

---

## Decisiones Cerradas
- [x] **Q1 (`SUPERVISOR` en Finanzas):** Restringido a operación de piso (**Caja Chica** + **Cortes de Ventas**); Finanzas corporativas desde `GERENTE`.
- [x] **Q2 (`EMPLEADO` post-login y autoservicio):** Redirige directo a `/dashboard/workflows` y expone en sidebar **Flujos** (`Dashboard`, `Mis Tareas`, `Ejecución Rápida`, `Incidentes`, `Evidencias`) + **Personal** (`Cambios de Turno`, `Vacaciones`, `Permisos y Ausencias`).
- [x] **Q3 (Ejecutivo y Nómina):** Exclusivo para `SUPER_ADMIN` / `OWNER` / `ADMIN`.
