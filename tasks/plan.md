# Implementation Plan: Cierre de Brechas RBAC, Alcance por Sucursal y Vistas por Rol

**Fecha:** 2026-11-27
**Fuente:** Auditoría en vivo de los 5 roles del seed (`SUPER_ADMIN`, `ADMIN`, `GERENTE`, `SUPERVISOR`, `EMPLEADO`) en `https://pulso-horeca.netlify.app` + contraste con código fuente (`lib/permissions.ts`, `lib/rbac/*`, `proxy.ts`, `app/dashboard/**`, `app/api/**`).
**Continuidad:** Complementa y actualiza el trabajo base ya completado de `RP-01`/`RP-02` (`lib/permissions.ts`, `lib/rbac/resource-scope.ts`, `lib/rbac/abac.ts`, `lib/branch-scope.ts`) documentado en `tasks/plan-vistas-roles-permisos.md`.

## Overview

Cerrar las brechas de autorización, fugas de datos entre roles/sucursales e inconsistencias de interfaz detectadas en los 5 roles del seed (`SUPER_ADMIN`, `ADMIN`, `GERENTE`, `SUPERVISOR` y `EMPLEADO`), preservando compatibilidad con `OWNER` y `READONLY`. Cada tarea se entrega como una rebanada vertical pequeña (1–5 archivos) con pruebas unitarias o de contrato que validan tanto el acceso positivo como el negativo antes de tocar la siguiente fase.

## Architecture Decisions

1. **Una sola fuente de verdad (`lib/permissions.ts` + `lib/rbac/resource-scope.ts`):** Reutilizar la matriz `PERMISSIONS` (`executive`, `payroll`, `billing`, `financial-summary`, `users`, `settings`, `reports`) y `resolveBranchScope` / `resolveResourceScope` / `requirePermissionApi` ya existentes; no introducir una nueva tabla de permisos paralela.
2. **Fail-closed en rutas (`ROUTE_PERMISSIONS`):** Toda ruta sensible bajo `/dashboard/*` debe tener entrada explícita en `lib/rbac/permissions.ts` antes de evaluar `/dashboard`, y `OWNER` debe incluirse explícitamente en todas las rutas administrativas/operativas equivalentes a `SUPER_ADMIN`/`ADMIN`.
3. **Defensa en profundidad (Proxy + Server Component + API):** Ocultar enlaces en el sidebar nunca sustituye autorización en servidor. Toda página de servidor sensible autoriza *antes* de consultar la BD, y toda API aplica rol + alcance (`COMPANY` / `BRANCH` / `OWN` / `NONE`).
4. **Cero fuga de credenciales o PII en listados:** `/api/users` nunca devuelve `pinCode`; `/api/branches` omite `inviteToken` y `managerInviteToken` a roles sin permiso de invitación; `/api/employees` aplica rol, sucursal y enmascaramiento de campos salariales/fiscales.
5. **Preservación del árbol de trabajo:** Existen cambios en progreso ajenos en `components/labor/`, `app/dashboard/labor/` y servicios de excepciones; no sobrescribirlos ni usar `git add -A`.

## Dependency Graph

```text
Phase 1 — Foundation: Rutas explícitas y contención de Ejecutivo / Nómina
  Task 1 (M): Catálogo explícito ROUTE_PERMISSIONS + OWNER + limpieza /billing
    ├── Task 2 (S): Contención de página /dashboard/executive y ExecutiveDecisionDeck
    ├── Task 3 (M): Migrar APIs /api/executive/* (lecturas) a permiso `executive`
    └── Task 4 (S): Migrar APIs /api/executive/* (escrituras/brief/refresh) a `executive`
  [Checkpoint 1: Rutas críticas, Ejecutivo y Nómina cerrados]

Phase 2 — Cierre de fugas en APIs (paralelizable tras Task 1)
  Task 5 (M): Corregir doble bug en /api/budgets (ADMIN+ ven 3 sucursales; EMPLEADO 403)
  Task 6 (M): Proteger /api/employees y /api/employees/[id] (rol + sucursal/own + masking)
  Task 7 (M): Proteger /api/users y /api/users/[id] (rol + sucursal + jerarquía + sin pinCode)
  Task 8 (S): Limpiar tokens en /api/branches y acotar /api/workflows/today + POST /api/sales/cuts
  Task 9 (M): Proteger /api/civil-protection/*, /api/group/branches-qsr y GET /api/company/operating-config
  [Checkpoint 2: Cero fugas cross-rol / cross-sucursal en APIs]

Phase 3 — Vistas de entrada, navegación y controles fieles al rol
  Task 10 (M): Redirección post-login por rol y home seguro para EMPLEADO (/sign-in + /dashboard)
  Task 11 (M): Acotar UI de /dashboard/team, UserEditSheet y actualizar RolePermissionMatrix
  Task 12 (M): Alinear AppSidebar, CTAs de /dashboard/workflows y FinanceSubnav con ROUTE_PERMISSIONS
  Task 13 (S): Alinear TierBanner (/company/subscription) y botón de saldo base en bank-accounts
  [Checkpoint 3: UI, sidebar y CTAs coinciden 100% con permisos efectivos]

Phase 4 — Pulido y verificación automatizada multi-rol
  Task 14 (S): Correcciones UI menores (iniciales NavUser, nombres legibles en Profile, hydration #418)
  Task 15 (M): Spec E2E Playwright multi-rol con contextos aislados para los 5 roles (+ READONLY)
  [Checkpoint 4: Suite verde, build limpio y listo para preview/revisión]
```

---

## Task List

### Phase 1: Foundation — Rutas explícitas y contención de Ejecutivo / Nómina

## Task 1: Cerrar comodín `/dashboard` en `ROUTE_PERMISSIONS` y alinear `OWNER`

**Description:** Agregar entradas explícitas en `ROUTE_PERMISSIONS` para todas las rutas sensibles que hoy caen al comodín `/dashboard` (`/dashboard/executive`, `/dashboard/budgets`, `/dashboard/exceptions`, `/dashboard/civil-protection`, `/dashboard/labor/payroll`, `/dashboard/compliance/payroll`, `/dashboard/my-tasks`, `/dashboard/notifications`), eliminar la ruta muerta `/dashboard/billing` (o sustituirla por `/dashboard/company/subscription`), e incluir `OWNER` en todas las rutas de dirección/operación correspondientes.

**Acceptance criteria:**
- [ ] `hasAccess('EMPLEADO', path)` devuelve `false` para `/dashboard/executive`, `/dashboard/budgets`, `/dashboard/exceptions`, `/dashboard/civil-protection`, `/dashboard/labor/payroll` y `/dashboard/compliance/payroll`.
- [ ] `hasAccess(role, '/dashboard/executive')`, `hasAccess(role, '/dashboard/labor/payroll')` y `hasAccess(role, '/dashboard/compliance/payroll')` devuelven `true` únicamente para `SUPER_ADMIN`, `OWNER` y `ADMIN`.
- [ ] `OWNER` tiene acceso explícito consistente con `SUPER_ADMIN`/`ADMIN` en `ROUTE_PERMISSIONS` y `getDefaultDashboard('OWNER')` sigue retornando una ruta accesible.

**Verification:**
- [ ] Tests pass: `pnpm test:unit lib/rbac/__tests__/permissions.test.ts`
- [ ] Typecheck passes: `pnpm exec tsc --noEmit`
- [ ] Manual check: confirmar en `proxy.ts` que rutas denegadas devuelven HTTP 403 con enlace a `getDefaultDashboard(role)`.

**Dependencies:** None

**Files likely touched:**
- `lib/rbac/permissions.ts`
- `lib/rbac/__tests__/permissions.test.ts`
- `proxy.ts` (solo si el tipo `UserRole` o manejo de `OWNER` requiere ajuste)

**Estimated scope:** Medium (2–3 files)

---

## Task 2: Bloquear carga de datos en `/dashboard/executive` antes de consultar servicios

**Description:** Añadir verificación explícita de permiso `executive:read` en el Server Component `app/dashboard/executive/page.tsx` *antes* de invocar `ExecutiveTwinEngine`, `CrossBranchService`, `MorningBriefService` y `ExecutiveDecisionService`, evitando fugas por SSR/RSC aunque se omita el proxy. Pasar `canResolve` a `ExecutiveDecisionDeck` para que los controles de firma respondan a capacidad real.

**Acceptance criteria:**
- [ ] Un actor sin `executive:read` (`GERENTE`, `SUPERVISOR`, `EMPLEADO`, `READONLY`) es rechazado/redirigido antes de ejecutar cualquier query de Twin, Morning Brief o Decisiones.
- [ ] `SUPER_ADMIN`, `OWNER` y `ADMIN` conservan acceso completo a los 3 modos (`cockpit`, `economics`, `liquidity`).
- [ ] Un test unitario con spies verifica cero llamadas a `ExecutiveTwinEngine.getLatest` / `MorningBriefService.getLatest` / `ExecutiveDecisionService.list` cuando el actor no tiene permiso.

**Verification:**
- [ ] Tests pass: `pnpm test:unit lib/rbac/__tests__/executive-page-guard.test.ts`
- [ ] Typecheck passes: `pnpm exec tsc --noEmit`
- [ ] Manual check: navegar a `/dashboard/executive` como `juan@pulso.mx`, `ana@pulso.mx` y `pedro@pulso.mx` devuelve 403; `carlos@pulso.mx` y `maria@pulso.mx` cargan normalmente.

**Dependencies:** Task 1

**Files likely touched:**
- `app/dashboard/executive/page.tsx`
- `components/dashboard/executive/executive-decision-deck.tsx`
- `lib/rbac/__tests__/executive-page-guard.test.ts` (nuevo)

**Estimated scope:** Small (3 files)

---

## Task 3: Migrar endpoints de lectura/decisión `/api/executive/{twin,feed,reason,decisions}` al recurso `executive`

**Description:** Reemplazar `requirePermissionApi("reports", "read" | "manage")` por `requirePermissionApi("executive", "read" | "reason" | "resolve")` en los 4 handlers principales de `app/api/executive/`, cerrando la fuga donde `GERENTE`, `SUPERVISOR` y `READONLY` podían leer el gemelo ejecutivo, feed, razonamiento y decisiones de la empresa directamente vía API.

**Acceptance criteria:**
- [ ] `GET /api/executive/twin`, `GET /api/executive/feed`, `GET/POST /api/executive/reason` y `GET/POST /api/executive/decisions` responden `403` para `GERENTE`, `SUPERVISOR`, `EMPLEADO` y `READONLY`.
- [ ] `SUPER_ADMIN`, `OWNER` y `ADMIN` reciben `200` manteniendo intacto el contrato JSON `{ success, data }`.
- [ ] Las denegaciones se registran sin ejecutar consultas de negocio ni llamadas a modelos de IA.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/executive/executive-api-auth.test.ts`
- [ ] Typecheck passes: `pnpm exec tsc --noEmit`
- [ ] Manual check: `GET /api/executive/twin` y `GET /api/executive/decisions` con cookies de `juan@pulso.mx` y `pedro@pulso.mx` devuelven `403`.

**Dependencies:** Task 1

**Files likely touched:**
- `app/api/executive/twin/route.ts`
- `app/api/executive/feed/route.ts`
- `app/api/executive/reason/route.ts`
- `app/api/executive/decisions/route.ts`
- `tests/unit/executive/executive-api-auth.test.ts` (nuevo)

**Estimated scope:** Medium (5 files)

---

## Task 4: Proteger endpoints restantes de `/api/executive/{brief/latest,brief/history,twin/refresh}`

**Description:** Asegurar que los 3 handlers restantes del módulo ejecutivo (`brief/latest`, `brief/history` y `twin/refresh`) exijan `requirePermissionApi("executive", "read" | "refresh")` antes de leer briefs o recalcular el gemelo ejecutivo.

**Acceptance criteria:**
- [ ] `GET /api/executive/brief/latest`, `GET /api/executive/brief/history` y `POST /api/executive/twin/refresh` responden `403` a `GERENTE`, `SUPERVISOR`, `EMPLEADO` y `READONLY`.
- [ ] `POST /api/executive/twin/refresh` no dispara recálculos en segundo plano cuando el rol es denegado.
- [ ] `SUPER_ADMIN`, `OWNER` y `ADMIN` mantienen funcionalidad completa.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/executive/executive-api-auth.test.ts`
- [ ] Typecheck passes: `pnpm exec tsc --noEmit`

**Dependencies:** Task 3

**Files likely touched:**
- `app/api/executive/brief/latest/route.ts`
- `app/api/executive/brief/history/route.ts`
- `app/api/executive/twin/refresh/route.ts`
- `tests/unit/executive/executive-api-auth.test.ts`

**Estimated scope:** Small (4 files)

---

### Checkpoint 1: After Tasks 1–4
- [ ] `pnpm test:unit lib/rbac/__tests__/ tests/unit/executive/` en verde
- [ ] `pnpm exec tsc --noEmit` sin errores
- [ ] Ningún rol fuera de `SUPER_ADMIN`/`OWNER`/`ADMIN` puede abrir `/dashboard/executive`, `/dashboard/labor/payroll`, `/dashboard/compliance/payroll` ni sus APIs ejecutivas
- [ ] Revisar avance con el usuario antes de pasar a Phase 2

---

### Phase 2: Cierre de Fugas de Datos en APIs (Paralelizable)

## Task 5: Corregir doble bug de permisos y alcance en `/api/budgets`

**Description:** Corregir dos defectos simultáneos en `app/api/budgets/route.ts`: (1) `GET` actualmente valida `hasPermission(role, "inventory", "read")`, permitiendo a `EMPLEADO` leer presupuestos — cambiar a permiso financiero/reportes que excluya a `EMPLEADO`; (2) `sessionBranchId ?? requestedBranch ?? null` encierra a `SUPER_ADMIN` y `ADMIN` en su sucursal del seed (Condesa) ocultándoles Polanco y Roma — reemplazar por `resolveBranchScope(user.role, sessionBranchId, requestedBranch)`.

**Acceptance criteria:**
- [ ] `GET /api/budgets` responde `403` para `EMPLEADO`.
- [ ] `GET /api/budgets` para `SUPER_ADMIN` y `ADMIN` sin `branchId` devuelve filas de las **3 sucursales** (Condesa, Polanco, Roma), y con `?branchId=<id>` filtra correctamente a esa sucursal.
- [ ] `GET /api/budgets` para `GERENTE`/`SUPERVISOR` ignora `?branchId=<otra>` y devuelve únicamente su sucursal asignada (o lista vacía si `scope.kind === "NONE"`).

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/budgets/budgets-auth.test.ts`
- [ ] Typecheck passes: `pnpm exec tsc --noEmit`
- [ ] Manual check: abrir `/dashboard/budgets` como `carlos@pulso.mx` y verificar que aparecen Condesa, Polanco y Roma; como `pedro@pulso.mx` recibe 403.

**Dependencies:** Task 1

**Files likely touched:**
- `app/api/budgets/route.ts`
- `tests/unit/budgets/budgets-auth.test.ts` (nuevo)

**Estimated scope:** Small (2 files)

---

## Task 6: Proteger `/api/employees` y `/api/employees/[id]` con rol, alcance y enmascaramiento

**Description:** Cerrar las fugas críticas en `app/api/employees/route.ts` y `app/api/employees/[id]/route.ts`, que hoy solo llaman `requireTenant()`. Exigir rol gerencial para el listado y aplicar `resolveBranchScope` (impidiendo que `GERENTE`/`SUPERVISOR` vean otras sucursales); en `[id]`, permitir `GET` solo a gerencia dentro de su alcance o al propio empleado (`id === session.user.id`), exigir permiso de escritura en `PUT`/`DELETE` y enmascarar campos salariales/fiscales según `lib/rbac/employee-permissions.ts`.

**Acceptance criteria:**
- [ ] `GET /api/employees` devuelve `403` para `EMPLEADO`, y filtra estrictamente a la sucursal asignada para `GERENTE` y `SUPERVISOR` (ignorando `?branchId` de otra sucursal).
- [ ] `GET /api/employees/[id]` con `includeSalary=true` o `includeDocuments=true` deniega (`403`) si un `EMPLEADO` pide otro `id`, o si un `GERENTE`/`SUPERVISOR` pide un empleado de otra sucursal.
- [ ] `PUT /api/employees/[id]` y `DELETE /api/employees/[id]` devuelven `403` a `EMPLEADO`, `READONLY` y `SUPERVISOR` (y `GERENTE` no puede modificar usuarios de otra sucursal ni roles superiores).

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/employees/employees-auth.test.ts`
- [ ] Typecheck passes: `pnpm exec tsc --noEmit`
- [ ] Manual check: `GET /api/employees` como `pedro@pulso.mx` devuelve 403; como `ana@pulso.mx` devuelve solo empleados de Polanco.

**Dependencies:** Task 1

**Files likely touched:**
- `app/api/employees/route.ts`
- `app/api/employees/[id]/route.ts`
- `lib/services/employee-service.ts` (solo si requiere projection/branch filter adicional)
- `tests/unit/employees/employees-auth.test.ts` (nuevo)

**Estimated scope:** Medium (3–4 files)

---

## Task 7: Proteger `/api/users` y `/api/users/[id]` con rol, alcance, jerarquía y DTO seguro

**Description:** Blindar `app/api/users/route.ts` y `app/api/users/[id]/route.ts`: eliminar `pinCode` de todas las respuestas, acotar `GET /api/users` por sucursal para `GERENTE`/`SUPERVISOR` y restringir el listado completo a `users:read` autorizado (sin exponer usuarios de otras sucursales a `EMPLEADO`). En `PATCH`/`DELETE /api/users/[id]`, verificar pertenencia al tenant del objetivo *antes* de escribir, exigir `users:update`/`users:delete`, validar jerarquía (`canManageRole`) y permitir cambio de rol solo si el actor domina tanto el rol actual como el nuevo rol.

**Acceptance criteria:**
- [ ] Ninguna respuesta de `GET /api/users` ni `GET /api/users/[id]` incluye `pinCode`.
- [ ] `GET /api/users` para `GERENTE` (Condesa) devuelve únicamente usuarios de Condesa; `EMPLEADO` recibe `403` (o solo su propio registro si algún selector lo exige, nunca otros usuarios ni otras sucursales).
- [ ] `PATCH /api/users/[id]` y `DELETE /api/users/[id]` validan `target.companyId === auth.tenantId`, `hasPermission`, sucursal y jerarquía: `EMPLEADO`/`SUPERVISOR` reciben `403`, `GERENTE` no puede editar/desactivar a `ADMIN`/`SUPER_ADMIN` ni a usuarios de Polanco/Roma, y `ADMIN` no puede editar/desactivar a `SUPER_ADMIN`/`OWNER`.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/users/users-auth.test.ts`
- [ ] Typecheck passes: `pnpm exec tsc --noEmit`
- [ ] Manual check: como `juan@pulso.mx` en `/dashboard/team`, solo aparecen usuarios de Condesa sin `pinCode` en payload de red.

**Dependencies:** Task 1

**Files likely touched:**
- `app/api/users/route.ts`
- `app/api/users/[id]/route.ts`
- `lib/services/user-service.ts` (proyección sin `pinCode` y filtro opcional de sucursal)
- `tests/unit/users/users-auth.test.ts` (nuevo)

**Estimated scope:** Medium (4 files)

---

## Task 8: Ocultar tokens de invitación en `/api/branches` y acotar `/api/workflows/today` + `POST /api/sales/cuts`

**Description:** Cerrar tres fugas puntuales de sucursal y tokens: (1) en `GET /api/branches`, redactar `managerInviteToken` (solo `SUPER_ADMIN`/`OWNER`/`ADMIN`) y `inviteToken` (solo `SUPER_ADMIN`/`OWNER`/`ADMIN`, y `GERENTE` únicamente para su sucursal), y filtrar sucursales visibles cuando el rol es acotado; (2) aplicar `resolveBranchScope` en `GET /api/workflows/today`; (3) aplicar `enforceBranchScope` en `POST /api/sales/cuts` para impedir que un `GERENTE`/`SUPERVISOR` registre cortes en otra sucursal.

**Acceptance criteria:**
- [ ] `GET /api/branches` nunca entrega `managerInviteToken` ni `inviteToken` a `EMPLEADO`, `SUPERVISOR` o `READONLY`.
- [ ] `GET /api/workflows/today` sin `?branchId=` devuelve solo la sucursal asignada para `GERENTE`, `SUPERVISOR` y `EMPLEADO`, y las 3 sucursales para `SUPER_ADMIN`/`OWNER`/`ADMIN`.
- [ ] `POST /api/sales/cuts` rechaza o fuerza la sucursal asignada cuando un `GERENTE`/`SUPERVISOR` intenta enviar un `branchId` ajeno.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/rbac/branch-and-today-scope.test.ts`
- [ ] Typecheck passes: `pnpm exec tsc --noEmit`

**Dependencies:** Task 1

**Files likely touched:**
- `app/api/branches/route.ts`
- `app/api/workflows/today/route.ts`
- `app/api/sales/cuts/route.ts`
- `tests/unit/rbac/branch-and-today-scope.test.ts` (nuevo)

**Estimated scope:** Small (4 files)

---

## Task 9: Proteger APIs de Protección Civil, `branches-qsr`, `group/exceptions` y `operating-config`

**Description:** Agregar validación de rol y alcance en endpoints que hoy permiten lecturas corporativas o financieras a `EMPLEADO`: (1) `app/api/civil-protection/{kpis,drills,extinguishers,exits}/route.ts` (bloquear `EMPLEADO`, exigir `resolveBranchScope` en lecturas y escritura gerencial en `POST`); (2) `GET /api/group/branches-qsr` y `GET /api/group/exceptions` (bloquear `EMPLEADO`); (3) `GET /api/company/operating-config` (exigir `settings:read` o roles administrativos/gerenciales que realmente lo necesiten, bloqueando `EMPLEADO`).

**Acceptance criteria:**
- [ ] `EMPLEADO` recibe `403` en `/api/civil-protection/*`, `/api/group/branches-qsr`, `/api/group/exceptions` y `/api/company/operating-config`.
- [ ] `GERENTE` y `SUPERVISOR` quedan acotados a su sucursal en `/api/civil-protection/*` aunque pasen `?branchId=<otra>`.
- [ ] `SUPER_ADMIN`, `OWNER` y `ADMIN` conservan acceso completo.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/rbac/misc-api-guards.test.ts`
- [ ] Typecheck passes: `pnpm exec tsc --noEmit`

**Dependencies:** Task 1

**Files likely touched:**
- `app/api/civil-protection/kpis/route.ts`
- `app/api/civil-protection/drills/route.ts`
- `app/api/civil-protection/extinguishers/route.ts`
- `app/api/civil-protection/exits/route.ts`
- `app/api/group/branches-qsr/route.ts` *(si supera 5 archivos, separar `group/exceptions` + `operating-config` en subtarea 9b)*

**Estimated scope:** Medium (5 files + subtarea 9b de 3 files)

---

### Checkpoint 2: After Tasks 5–9
- [ ] Todas las suites unitarias nuevas de Phase 2 y `lib/rbac/__tests__/` en verde
- [ ] `pnpm exec tsc --noEmit` sin errores
- [ ] `pnpm run build` compila limpio
- [ ] Verificación negativa: `EMPLEADO` no obtiene datos de `/api/budgets`, `/api/employees`, `/api/users`, `/api/branches` (tokens), `/api/group/branches-qsr`, `/api/company/operating-config`, `/api/civil-protection/*`

---

### Phase 3: Vistas de Entrada, Navegación y Controles Fieles al Rol

## Task 10: Redirección post-login por rol y destino seguro para `EMPLEADO`

**Description:** Corregir el flujo de aterrizaje tras iniciar sesión para que respete `getDefaultDashboard(role)` (en lugar de enviar siempre a `/dashboard`), y proteger `app/dashboard/page.tsx` para que un `EMPLEADO` que entre directo a `/dashboard` sea redirigido a `/dashboard/workflows` (o vea únicamente su vista personal de tareas según decisión en Open Questions #2), eliminando la exposición del *Comando de Red en Vivo*, faltantes de caja, enlaces 403 y flujos asignados a otros compañeros.

**Acceptance criteria:**
- [ ] Iniciar sesión como `pedro@pulso.mx` (`EMPLEADO`) aterriza directamente en `/dashboard/workflows` (o vista personal acordada) sin pasar por *Comando de Red en Vivo*.
- [ ] Abrir `https://.../dashboard` directo como `EMPLEADO` nunca renderiza ni serializa `LiveCommandSection`, `GroupAreaOverview` (tarjetas de Finanzas/Inventario/Personal) ni `RecentActivity` de otros usuarios.
- [ ] Un parámetro `?callbackUrl=` solo se respeta si es ruta local y `hasAccess(role, callbackUrl)` es `true` (sin open redirect ni bucle 403).

**Verification:**
- [ ] Tests pass: `pnpm test:unit lib/rbac/__tests__/post-login-routing.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: login con los 5 usuarios del seed y validar URL final y contenido de pantalla.

**Dependencies:** Task 1

**Files likely touched:**
- `app/sign-in/page.tsx`
- `lib/ui/auth-feedback.ts`
- `app/dashboard/page.tsx`
- `lib/rbac/__tests__/post-login-routing.test.ts` (nuevo)

**Estimated scope:** Medium (4 files)

---

## Task 11: Acotar UI de `/dashboard/team`, `UserEditSheet` y actualizar `RolePermissionMatrix`

**Description:** Alinear la pantalla `/dashboard/team` con las reglas reales de Task 7: ocultar acciones de edición/desactivación sobre filas cuya jerarquía no domina el actor (p. ej. `GERENTE` no ve menú sobre `ADMIN`/`SUPER_ADMIN`; `ADMIN` no ve menú sobre `SUPER_ADMIN`/`OWNER`), incluir todos los roles reales (`SUPER_ADMIN`, `OWNER`, `ADMIN`, `GERENTE`, `SUPERVISOR`, `EMPLEADO`, `READONLY`) filtrados por los asignables en `UserEditSheet`, y actualizar `RolePermissionMatrix` en español con los permisos reales del sistema.

**Acceptance criteria:**
- [ ] En `/dashboard/team`, `GERENTE` solo ve usuarios de su sucursal, solo puede invitar a su sucursal, y no ve acciones habilitadas sobre roles iguales o superiores.
- [ ] `UserEditSheet` conserva correctamente roles como `SUPERVISOR`, `READONLY`, `OWNER` y `SUPER_ADMIN` sin degradarlos ni ofrecer opciones que el actor no puede asignar.
- [ ] `RolePermissionMatrix` muestra todos los roles del dominio en español y refleja con exactitud que `GERENTE` sí accede al Builder y que `EXECUTIVE`/`PAYROLL` son de `ADMIN+`.

**Verification:**
- [ ] Tests pass: `pnpm test:unit components/team/__tests__/team-permissions-ui.test.ts`
- [ ] Typecheck passes: `pnpm exec tsc --noEmit`
- [ ] Manual check: abrir `/dashboard/team` como `carlos@pulso.mx`, `maria@pulso.mx` y `juan@pulso.mx`.

**Dependencies:** Task 7

**Files likely touched:**
- `app/dashboard/team/page.tsx`
- `components/team/user-edit-sheet.tsx`
- `components/team/role-permission-matrix.tsx`
- `components/team/__tests__/team-permissions-ui.test.ts` (nuevo)

**Estimated scope:** Medium (4 files)

---

## Task 12: Derivar visibilidad del Sidebar, CTAs de Workflows y `FinanceSubnav` desde `ROUTE_PERMISSIONS`

**Description:** Eliminar todos los enlaces visibles en la navegación que hoy conducen a HTTP 403: filtrar cada enlace de `AppSidebar` con `hasAccess(userRole, item.url)` (ocultando automáticamente *Constructor* y *Plantillas* a `SUPERVISOR`, *Dirección & P&L* a `GERENTE`/`SUPERVISOR`, *Nómina* a `GERENTE`/`SUPERVISOR`, y exponiendo *Equipo* `/dashboard/team` a `GERENTE` dentro de *Personal* o un grupo accesible); ocultar los botones **«+ Nuevo flujo»** e **«Historial»** en `/dashboard/workflows` cuando el rol no tiene acceso; ocultar **«Objetivos y semáforos de costo»** (y rutas no autorizadas) en `FinanceSubnav`.

**Acceptance criteria:**
- [ ] Ningún enlace visible en `AppSidebar` ni en `FinanceSubnav` para cualquiera de los 5 roles (+ `READONLY`) apunta a una ruta con `hasAccess === false`.
- [ ] `SUPERVISOR` deja de ver *Constructor*, *Plantillas* y **«+ Nuevo flujo»**; `GERENTE` tiene un enlace visible y funcional hacia `/dashboard/team` y deja de ver *Dirección & P&L* y *Nómina*.
- [ ] `EMPLEADO` no ve **«+ Nuevo flujo»** en `/dashboard/workflows` y tiene acceso claro a *Mis Tareas* (`/dashboard/my-tasks`) y *Vacaciones* (`/dashboard/labor/vacations`).

**Verification:**
- [ ] Tests pass: `pnpm test:unit lib/ui/__tests__/sidebar-visibility.test.ts` (invariante: todo `href` visible cumple `hasAccess(role, href) === true`)
- [ ] Typecheck passes: `pnpm exec tsc --noEmit`
- [ ] Manual check: inspeccionar sidebar expandido con los 5 roles.

**Dependencies:** Task 1, Task 11

**Files likely touched:**
- `components/app-sidebar.tsx`
- `lib/ui/sidebar-visibility.ts`
- `app/dashboard/workflows/page.tsx`
- `components/finance/finance-subnav.tsx`
- `lib/ui/__tests__/sidebar-visibility.test.ts` (nuevo)

**Estimated scope:** Medium (5 files)

---

## Task 13: Alinear controles de escritura en `TierBanner` y `bank-accounts` con permisos reales

**Description:** Evitar promesas falsas en pantallas de solo lectura: (1) en `components/company/tier-banner.tsx`, consultar el rol de sesión y ocultar los botones **«Subir a Executive»** y **«Cambiar de plan»** cuando `!hasPermission(role, 'billing', 'manage')` (para que `ADMIN` vea el plan en solo lectura, coherente con el `403` de `POST /api/company/subscription`); (2) en `app/dashboard/finance/settings/bank-accounts/page.tsx`, envolver el botón de edición de saldo base (`setAnchorDialog`) con `canEdit` para que roles `< ADMIN` vean texto plano en lugar de un modal que falla al guardar.

**Acceptance criteria:**
- [ ] `ADMIN` (`maria@pulso.mx`) ve `/dashboard/company/subscription` con su plan actual y capacidades, pero sin botones activos de cambio de plan; `SUPER_ADMIN` y `OWNER` sí los ven.
- [ ] En `/dashboard/finance/settings/bank-accounts`, el saldo base solo abre el diálogo de edición cuando `canEdit === true` (`ADMIN+`).
- [ ] Si `SUPERVISOR` queda excluido de cuentas bancarias según Open Question #1, la ruta y la API también lo bloquean consistentemente.

**Verification:**
- [ ] Tests pass: `pnpm test:unit` (suites de permisos/UI)
- [ ] Typecheck passes: `pnpm exec tsc --noEmit`
- [ ] Manual check: abrir `/dashboard/company/subscription` como `maria@pulso.mx` vs `carlos@pulso.mx`.

**Dependencies:** Task 1

**Files likely touched:**
- `components/company/tier-banner.tsx`
- `app/dashboard/finance/settings/bank-accounts/page.tsx`

**Estimated scope:** Small (2 files)

---

### Checkpoint 3: After Tasks 10–13
- [ ] `pnpm test:unit` y `pnpm run lint` limpios
- [ ] `pnpm run build` compila limpio
- [ ] Cero enlaces visibles que lleven a 403 en los 5 roles del seed
- [ ] Revisar experiencia visual de cada rol en local/preview con el usuario

---

### Phase 4: Pulido y Verificación Automatizada Multi-Rol

## Task 14: Correcciones UI menores detectadas en auditoría visual

**Description:** Resolver tres defectos visuales detectados en todos los roles: (1) calcular iniciales reales del usuario en `components/nav-user.tsx` en lugar del fallback fijo `"CN"`; (2) mostrar nombres legibles de empresa y sucursal (en vez de UUIDs crudos) en `app/dashboard/profile/profile-client.tsx`; (3) investigar y corregir el `Minified React error #418` de hidratación observado en consola para `GERENTE`, `SUPERVISOR` y `EMPLEADO`.

**Acceptance criteria:**
- [ ] El avatar en el pie del sidebar muestra iniciales reales (`CM`, `MG`, `JL`, `AM`, `PS`) en lugar de `CN`.
- [ ] `/dashboard/profile` muestra nombre de la empresa y de la sucursal en lugar de UUIDs crudos.
- [ ] Cero errores de hidratación React `#418` en consola al cargar `/dashboard` y `/dashboard/workflows` con los 5 roles.

**Verification:**
- [ ] Typecheck & lint pass: `pnpm exec tsc --noEmit && pnpm run lint`
- [ ] Manual check: inspeccionar consola del navegador y capturas de `/dashboard` y `/dashboard/profile`.

**Dependencies:** Task 10

**Files likely touched:**
- `components/nav-user.tsx`
- `app/dashboard/profile/page.tsx`
- `app/dashboard/profile/profile-client.tsx`
- Archivo causante de hidratación `#418` (a localizar al iniciar la tarea)

**Estimated scope:** Small (3–4 files)

---

## Task 15: Suite E2E Playwright multi-rol con contextos aislados

**Description:** Crear un spec Playwright dedicado (`tests/e2e/role-permissions-matrix.spec.ts`) que inicie sesión en contextos independientes con los 5 roles del seed (`carlos@pulso.mx`, `maria@pulso.mx`, `juan@pulso.mx`, `ana@pulso.mx`, `pedro@pulso.mx`) y valide automáticamente: URL de aterrizaje, que ningún enlace del sidebar responda 403, bloqueo 403 de rutas prohibidas, ausencia de datos de otras sucursales en DOM/APIs, y ausencia de errores de consola (`#418`, `#185`).

**Acceptance criteria:**
- [ ] El spec usa contextos de navegador independientes por rol (sin reutilizar `storageState` de admin).
- [ ] Verifica tanto rutas permitidas (200 sin 403 ni errores) como rutas prohibidas (403 explícito) y APIs críticas de lectura (sin escribir datos en BD).
- [ ] Pasa de forma determinista contra servidor local (`PLAYWRIGHT_TEST_BASE_URL`).

**Verification:**
- [ ] E2E passes: `pnpm test:e2e tests/e2e/role-permissions-matrix.spec.ts --project=chromium`
- [ ] Full unit suite & build pass: `pnpm test:unit && pnpm run build`

**Dependencies:** Tasks 1–14

**Files likely touched:**
- `tests/e2e/role-permissions-matrix.spec.ts` (nuevo)

**Estimated scope:** Medium (1–2 files)

---

### Checkpoint 4: Complete
- [ ] Todos los criterios de aceptación de Tasks 1–15 cumplidos
- [ ] `pnpm test:unit`, `pnpm exec tsc --noEmit`, `pnpm run lint` y `pnpm run build` en verde
- [ ] `tests/e2e/role-permissions-matrix.spec.ts` en verde para los 5 roles
- [ ] Recorrido de verificación read-only listo para preview y aprobación de publicación

---

## Parallelization Opportunities

- **Seguro paralelizar tras Task 1:** Tasks 2, 5, 6, 7, 8 y 9 tocan rutas y APIs completamente independientes (salvo que compartan helpers de `lib/rbac/` ya creados).
- **Seguro paralelizar en Phase 3:** Task 10 (login/home), Task 11 (team UI) y Task 13 (TierBanner/bank-accounts) no colisionan en archivos.
- **Debe ser secuencial:** Task 1 → (Tasks 2–12); Task 3 → Task 4 (comparten archivo de test); Task 7 → Task 11 (contrato de `/api/users`); Tasks 1–14 → Task 15 (E2E final).

## Risks and Mitigations

| Risk | Impact | Mitigation |
| :--- | :---: | :--- |
| Cerrar `/dashboard` comodín rompe rutas auxiliares legítimas (`/my-tasks`, `/notifications`, `/profile`, `/execute`) | High | Task 1 registra explícitamente todas las rutas comunes existentes en `app/dashboard/` antes de cerrar el comodín y valida con test exhaustivo en `permissions.test.ts`. |
| Restringir `/api/users` o `/api/branches` rompe selectores de UI que leen catálogos (p. ej. filtro de sucursal o nombre de asignado) | High | En Task 7 y Task 8, conservar el contrato básico `{ id, name }` donde haga falta y redactar únicamente campos sensibles (`pinCode`, `inviteToken`, `managerInviteToken`) y datos de otras sucursales. |
| Cambios en `app/dashboard/labor/*` colisionan con trabajo no commiteado en el workspace | Medium | No tocar `app/dashboard/labor/page.tsx` ni `components/labor/*`; el cierre de `/dashboard/labor/payroll` se hace en `lib/rbac/permissions.ts` (`ROUTE_PERMISSIONS`) sin editar archivos laborales en curso. |
| `ADMIN` pierde capacidad de gestionar presupuestos o equipo por filtro de sucursal | Medium | Task 5 usa `resolveBranchScope` (que devuelve `ALL` para `COMPANY` scope) y Task 7 valida jerarquía explícita con tests para `SUPER_ADMIN`, `OWNER`, `ADMIN` y `GERENTE`. |

## Open Questions (Pendientes de confirmación del usuario)

1. **Alcance de `SUPERVISOR` en Finanzas:** Actualmente `SUPERVISOR` accede a todo `/dashboard/finance/*` (incluyendo Tesorería, Resultados P&L y Cuentas bancarias propias). ¿Debe quedar restringido únicamente a *Caja Chica* (`/dashboard/finance/petty-cash`) y *Cortes de Ventas* (`/dashboard/sales`), o conservar lectura financiera de su sucursal? *(Impacta Task 1 y Task 12).*
2. **Vista de entrada para `EMPLEADO`:** ¿Prefieres redirigirlo directamente a `/dashboard/workflows` (como ya define `getDefaultDashboard`), o renderizar una vista simplificada propia ("Mis tareas / Mi turno") en `/dashboard`? *(Impacta Task 10).*
3. **Exclusividad de `/dashboard/executive` y Nómina (`/labor/payroll`, `/compliance/payroll`):** ¿Confirmas que ambos quedan exclusivos para `SUPER_ADMIN` / `OWNER` / `ADMIN` (cerrando acceso a `GERENTE`, `SUPERVISOR` y `EMPLEADO`)? *(Default adoptado en Tasks 1–4; avisar si `GERENTE` requiere lectura parcial).*
