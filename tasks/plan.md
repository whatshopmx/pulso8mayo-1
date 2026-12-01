# Implementation Plan: Cierre de Brechas RBAC, Alcance por Sucursal y Vistas por Rol

> Plan nuevo 2026-12-01: [Corrección de seed y funcionamiento observado](../plans/2026-12-01-correccion-seed-y-funcionamiento.md), SA-00–SA-21; cubre AUD-01–AUD-13. Sólo planificación; implementación pendiente. [Checklist separado](todo-auditoria-seed-2026-12-01.md).

> Plan adicional 2026-12-01: [Cierre verificable de faltantes](#plan-de-cierre-verificable-de-faltantes--2026-12-01), CF-01–CF-42; ejecución incremental autorizada.

> Extensión actual: [Corrección integral QSR, 2026-11-30](#extensión-vigente-corrección-integral-para-piloto-qsr--2026-11-30). Conserva el plan previo; la secuencia de contención y los IDs QSR complementan su alcance.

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

---

# Extensión vigente: Corrección integral para piloto QSR — 2026-11-30

**Estado:** ejecución incremental iniciada; consultar el checklist para entregas y verificaciones. **Fuente:** [auditoría técnica y operativa](../.tmp/auditoria-qsr-2026-11-30.txt). **Seguimiento:** [checklist QSR](todo.md#corrección-integral-qsr--2026-11-30).
**Cliente:** una marca con 3–15 sucursales, dueño/operador y administración central, Monterrey/Nuevo León.

Esta extensión continúa el cierre de permisos y agrega integridad operacional, datos y capacidad de piloto. Conserva las Tasks 1–15 y su estado: Tasks 14–15 siguen pendientes hasta verificación. Los IDs QSR son distintos para evitar confundir el nuevo trabajo con lo ya entregado. Las decisiones cerradas del checklist anterior prevalecen sobre las antiguas preguntas abiertas; no se reabre acceso financiero a SUPERVISOR.

## Objetivo y decisiones de partida

1. Corregir los 14 hallazgos con evidencia reproducible; no declarar listo un módulo por tener pantallas, código o pruebas que sólo buscan strings.
2. Empezar por contención y protección de datos. Primero inventario/CFDI, después permisos y calidad de cifras, después experiencia y expansión.
3. Mantener carga de archivos nativos como tarea. Frecuencia de entrega y granularidad son independientes; adjuntar no equivale a validar ni a completar cobertura. Los conectores POS/correo quedan como expansión posterior al contrato de ingesta.
4. Usar cantidades decimales coherentes con lotes, conservando precisión explícita y dinero en centavos. Persistir asignaciones reales de lote/costo; nunca sustituir varias caducidades por una sola.
5. CFDI: partir de propietario único por documento y rechazo de conflicto ajeno. La política de RFC compartido debe resolverse antes de cambiar la unicidad; una misma razón social en varios tenants no se soporta implícitamente.
6. Reutilizar políticas de permisos, notificaciones, cifrado, aprobaciones y correcciones existentes. Descubrir los archivos marcados «confirmar» antes de editar; no crear módulos paralelos porque el plan mencione un nombre propuesto.
7. Fecha civil, instante y día operativo son contratos distintos. Por defecto conservar el corte calendario actual; elegir la hora de cierre del piloto con su operación real, sin asumir 04:00 para todos.
8. Caja chica: configurar la política de autorización con el cliente y distinguir registro directo de segunda firma. No inventar un umbral monetario universal.
9. Mantener desactivadas capacidades fiscales/normativas/bancarias sin su validación propia. Eso reduce el alcance del piloto, pero no resuelve ni cierra la tarea pendiente.
10. Preparar migraciones aditivas y diagnóstico antes de correcciones históricas. No borrar, reatribuir ni recalcular registros operativos sin evidencia y revisión de un dry-run.

## Orden de entrega y puertas

| Entrega | Tareas | Resultado exigido |
|---|---|---|
| E0: base y contención | QSR-01–06 | Evidencia permanente, fallos financieros diagnosticados y operaciones inseguras controladas; diagnóstico histórico preparado |
| E1: transferencias | QSR-07–11 | Cantidades fraccionarias, lotes/costos conservados, alcance correcto y procedimiento de reparación |
| E2: fiscal | QSR-12–15 | Colisiones ajenas rechazadas, identidad fiscal propia y reparación verificable; proveedor productivo sólo tras su validación |
| E3: permisos y datos | QSR-16–27 | Audiencias/publicaciones correctas, períodos de ventas honestos, cobertura de tareas, fechas y reportes |
| E4: administración y expansión | QSR-28–38 | Alta/asistencia, caja chica, primer banco cuando haya contrato, acceso regional cuando se habilite y rutina del dueño |
| E5: aceptación | QSR-39–40 + Tasks 14–15 previas | Recorridos autenticados, suite/build y recuperación probados; aprobación del paquete de despliegue |

Prioridad de ejecución: QSR-01 → QSR-04/QSR-05 → QSR-06; cerrar cuanto antes QSR-12 y después QSR-07–10. QSR-02–03 son necesarios para validar finanzas, pero no retrasan la contención de los P0. Continuar con las dependencias de cada área. Los números son identificadores estables, no una promesa de duración. Se puede adelantar trabajo independiente en una misma sesión sin lanzar agentes adicionales. No fijar semanas hasta resolver especificaciones bancarias, metodología normativa, datos de prueba y alcance efectivo del piloto.

Las dependencias de QSR-39–40 se evalúan contra la matriz de capacidades del piloto. Transferencias, buzón fiscal, mensajería externa, reporte normativo, layouts bancarios y acceso regional sólo se habilitan al completar íntegramente su cadena. Si quedan fuera, la puerta de cierre exige demostrar su bloqueo en servidor y mantener abiertas sus tareas. Esto no reduce los criterios del módulo que sí se habilita.

## Dependencias principales

```text
Fixtures y base (01–03) → contención (04–05) → diagnóstico histórico (06)
Transferencias: 07 → 08 → 09 → 11; autorización 10
Fiscal: 12 → 13 → 14 → 15
Comunicaciones: 16 → 17 → 18
Ventas: 19 → 20 → 21 → 22 → 23
Fechas: 24 → 25; 24 + alta 28 → asistencia 29
NOM-035: 26 → 27 (habilitación normativa condicionada)
Caja chica: 30 → 31
Banco: 32 → 33 (especificación/aceptación externa)
Regional: 34 → 35 → 36 → 37 (opcional para piloto sin operador regional)
Rutina: 23 + 29 + 31 → 38
Verificación 39 → paquete de piloto 40
```

## Contrato de verificación para todas las tareas

- Cada arreglo se verifica con caso válido, caso inválido y alcance permitido/denegado. Los seis casos de auditoría se invierten para exigir resultado seguro, no se cuentan como seis arreglos ya hechos.
- Ejecutar primero la suite focalizada indicada; si cambia esquema o persistencia, probar SQL real y concurrencia donde aplique. PGlite complementa, pero no sustituye probar el rol runtime y RLS en Postgres aislado.
- Integración: usar `TEST_DATABASE_URL` en `.env.test`; nunca redirigir silenciosamente a la base operativa ni usar `db:push`. Aplicar migraciones revisadas con el migrador del repo en base aislada.
- En cada punto de control: tests de los dominios afectados, lint de los archivos tocados y typecheck. El comando que pasó en auditoría fue `node --max-old-space-size=6144 node_modules/typescript/bin/tsc --noEmit --incremental false`.
- Build al cerrar entregas y antes de integrar/publicar: `pnpm run build`; detener el dev server propio antes de construir porque comparten `.next`.
- Conservar evidencias por ID: código/commit, pruebas, migración y ensayo de recuperación cuando corresponda. Si un criterio no pasó, la tarea sigue abierta. No degradar tests ni aceptar listas de strings como prueba de aislamiento.
- Las tareas se estiman S (1–2 archivos) o M (3–5). Los archivos indicados son candidatos; si el alcance real supera cinco o mezcla subsistemas independientes, dividir la tarea antes de implementar.
- Contener un defecto no equivale a repararlo. Registrar también estado de datos históricos: limpio, reparado, excluido con explicación o pendiente. Ningún registro ambiguo se «normaliza» inventando fechas/costos.
- No ejecutar pagos, enviar comunicaciones reales, cargar credenciales reales al proveedor ni alterar datos productivos durante pruebas. La aprobación de despliegue o corrección de datos se pide sobre el paquete concreto, al final.

## Tareas ejecutables

<a id="qsr-01"></a>

### QSR-01: Trasladar las seis reproducciones a pruebas permanentes

**Área:** Base · **Hallazgos:** P2-14 · **Tamaño:** M · **Dependencias:** Ninguna.

Conservar fixtures y evidencia de auditoría en rutas permanentes. Introducir las assertions del comportamiento correcto junto con cada arreglo, mostrando rojo antes y verde después en la rama de trabajo.

**Aceptación:**

- [ ] Cada uno de los seis defectos tiene fixture reproducible y caso de autorización/negocio definido.
- [ ] No se integra una suite deliberadamente roja: la regresión corregida se entrega en el mismo cambio que su arreglo.

**Verificación:** Pruebas focalizadas contra fixtures locales; SQL real aislado para los dos P0. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `tests/unit/qsr/audit-controls.test.ts`; `tests/unit/qsr/transfer-traceability.test.ts`; `tests/unit/qsr/fiscal-tenant-isolation.test.ts`.

<a id="qsr-02"></a>

### QSR-02: Reparar los fixtures de programación de pagos

**Área:** Base · **Hallazgos:** P2-14 · **Tamaño:** S · **Dependencias:** [QSR-01](#qsr-01).

Ajustar el simulador transaccional a las consultas reales y diagnosticar el listado vacío sin relajar las reglas de pertenencia.

**Aceptación:**

- [x] Los cuatro casos fallidos de payment-scheduling quedan explicados y verdes.
- [x] Se prueban contraparte ajena, cuenta ajena, obligación libre y obligación retenida, incluyendo rollback.

**Verificación:** Ejecutar payment-scheduling y confirmar con SQL aislado cualquier cambio en lógica de pagos. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `tests/unit/finance/payment-scheduling.test.ts`; `lib/services/treasury-service.ts`.

<a id="qsr-03"></a>

### QSR-03: Alinear el contrato del desglose de comisiones

**Área:** Base · **Hallazgos:** P2-14 · **Tamaño:** S · **Dependencias:** [QSR-01](#qsr-01).

Resolver la diferencia entre el detalle de P&L y su expectativa de prueba; preservar procedencia, base y cobertura.

**Aceptación:**

- [x] El caso fallido de pnl-detail pasa por una expectativa de negocio explícita.
- [x] Los importes suman el renglón publicado y una cobertura cambiada no se presenta como conciliada.

**Verificación:** Suite de detalle de P&L y comparación de totales/procedencia; no sustituir igualdad por assertions débiles. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `tests/unit/finance/pnl-detail.test.ts`; `lib/services/pnl-detail-service.ts (confirmar ubicación)`.

#### Punto de control QSR-01

- [ ] Evidencia y criterios de las últimas 3 tareas revisados; fixtures adversariales y alcance comprobados.
- [ ] Pruebas focalizadas, lint/typecheck pertinentes y migraciones aisladas aprobados; lo condicionado sigue marcado como tal.

<a id="qsr-04"></a>

### QSR-04: Controlar la habilitación de transferencias afectadas

**Área:** Contención · **Hallazgos:** P0-01 · **Tamaño:** M · **Dependencias:** [QSR-01](#qsr-01).

Mientras se corrige la trazabilidad, cerrar escrituras no seguras con un estado explícito y visible; conservar lectura y evidencia histórica.

**Aceptación:**

- [x] El control se valida en servidor y tiene prueba de bypass por API.
- [x] La UI explica la indisponibilidad y no marca una transferencia como enviada/recibida sin persistencia correcta.

**Verificación:** Prueba de API con operación no habilitada y recorrido visual; ninguna escritura real. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `app/api/inventory/transfers/[id]/route.ts`; `lib/services/inventory-service.ts`; `app/dashboard/inventory/transfers/page.tsx`; `tests/unit/qsr/transfer-traceability.test.ts`.

<a id="qsr-05"></a>

### QSR-05: Separar el buzón de prueba de la sincronización productiva

**Área:** Contención · **Hallazgos:** P0-02 · **Tamaño:** M · **Dependencias:** [QSR-01](#qsr-01).

Impedir que la ruta productiva utilice el receptor/FIEL de fixtures y exponer capacidad no configurada sin éxitos ficticios.

**Aceptación:**

- [x] Sin identidad fiscal propia, sincronizar responde con estado accionable sin llamar al proveedor.
- [x] El modo de pruebas es explícito y no puede guardar datos en una empresa operativa.

**Verificación:** Mocks de proveedor con contador de cero llamadas en falta de configuración. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `app/api/fiscal/cfdi-recibidos/sync/route.ts`; `lib/services/fiscal-buzon-service.ts`; `tests/unit/qsr/fiscal-tenant-isolation.test.ts`.

<a id="qsr-06"></a>

### QSR-06: Diagnosticar registros históricos afectados

**Área:** Base · **Hallazgos:** P0-01 / P0-02 / P1-06 · **Tamaño:** S · **Dependencias:** [QSR-04](#qsr-04), [QSR-05](#qsr-05).

Preparar consultas de solo lectura para transferencias mezcladas, CFDI con referencias ajenas y cortes multifecha.

**Aceptación:**

- [x] El reporte identifica IDs, alcance, evidencia disponible y nivel de certeza sin modificar datos.
- [x] Separa casos reconstruibles, ambiguos y sin evidencia; no adivina lotes, costos, RFC o fechas.

**Verificación:** Fixtures de diagnóstico más dry-run autorizado en entorno de prueba; salida sin credenciales/PII innecesaria. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `scripts/audits/qsr-data-diagnosis.ts`; `tests/unit/qsr/data-diagnosis.test.ts`.

#### Punto de control QSR-02

- [ ] Evidencia y criterios de las últimas 3 tareas revisados; fixtures adversariales y alcance comprobados.
- [ ] Pruebas focalizadas, lint/typecheck pertinentes y migraciones aisladas aprobados; lo condicionado sigue marcado como tal.

<a id="qsr-07"></a>

### QSR-07: Unificar cantidades decimales en transferencias

**Área:** Transferencias · **Hallazgos:** P1-07 · **Tamaño:** M · **Dependencias:** [QSR-04](#qsr-04).

Migrar cantidades solicitadas, aprobadas, enviadas y recibidas al contrato decimal consistente con inventario; definir precisión y unidades.

**Aceptación:**

- [x] 1.5 kg y fracciones soportadas conservan cantidad de extremo a extremo sin redondeo oculto.
- [x] La migración conserva enteros existentes y rechaza negativos o precisión no admitida.

**Verificación:** Migración en copia aislada; casos 0, fracción, máximo y exceso de precisión. Usar nombre/ruta reales del migrador. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `lib/db/schema.ts`; `drizzle/<migración-aditiva-de-cantidades>.sql`; `lib/services/inventory-service.ts`; `app/api/inventory/transfers/[id]/route.ts`; `tests/unit/qsr/transfer-quantities.test.ts`.

<a id="qsr-08"></a>

### QSR-08: Persistir las asignaciones de lote al enviar

**Área:** Transferencias · **Hallazgos:** P0-01 · **Tamaño:** M · **Dependencias:** [QSR-07](#qsr-07).

Guardar cada asignación FEFO o explícita con cantidad, lote y costo capturado como evidencia del envío.

**Aceptación:**

- [x] El envío de 0.5 + 1.5 registra ambas asignaciones con su identidad y valor.
- [x] Envío concurrente, doble clic o faltante revierte o reutiliza el resultado sin doble descuento.

**Verificación:** SQL aislado con dos lotes, fechas/costos distintos, rollback y concurrencia. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `lib/db/schema.ts`; `drizzle/<migración-de-asignaciones>.sql`; `lib/services/inventory-service.ts`; `tests/unit/qsr/transfer-traceability.test.ts`.

<a id="qsr-09"></a>

### QSR-09: Recibir por lote conservando valor y caducidad

**Área:** Transferencias · **Hallazgos:** P0-01 · **Tamaño:** M · **Dependencias:** [QSR-08](#qsr-08).

Construir destino desde las asignaciones persistidas y permitir recepción parcial con faltantes atribuidos por lote.

**Aceptación:**

- [x] Cantidad, caducidad, identidad de origen y valor recibido son trazables por lote.
- [x] Recepción parcial, merma en tránsito y reintento conservan cantidades/valor; costo desconocido sigue explícitamente desconocido.

**Verificación:** Repetir reproducción P0 y agregar faltantes distribuidos, recepción cero, doble clic y transacción fallida. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `lib/services/inventory-service.ts`; `app/api/inventory/transfers/[id]/route.ts`; `components/inventory/transfer-receipt.tsx (ubicación por confirmar)`; `tests/unit/qsr/transfer-traceability.test.ts`.

#### Punto de control QSR-03

- [ ] Evidencia y criterios de las últimas 3 tareas revisados; fixtures adversariales y alcance comprobados.
- [ ] Pruebas focalizadas, lint/typecheck pertinentes y migraciones aisladas aprobados; lo condicionado sigue marcado como tal.

<a id="qsr-10"></a>

### QSR-10: Corregir autorización del dueño y extremos de sucursal

**Área:** Transferencias · **Hallazgos:** P1-03 / P1-04 · **Tamaño:** M · **Dependencias:** [QSR-01](#qsr-01).

Autorizar lectura y acciones por permiso y alcance, sin exigir branchId al dueño corporativo.

**Aceptación:**

- [x] OWNER sin branchId opera transferencias de su empresa; UUID ajeno no filtra datos.
- [x] GERENTE sólo lee transferencias de sus extremos y ejecuta la acción del lado requerido; EMPLEADO/READONLY no escriben.

**Verificación:** Matriz completa de siete roles, empresa propia/ajena, sucursal A/B/C y branchId ausente. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `app/api/inventory/transfers/[id]/route.ts`; `lib/branch-scope.ts (sólo si se necesita helper)`; `tests/unit/inventory/transfer-scope.test.ts`.

<a id="qsr-11"></a>

### QSR-11: Preparar correcciones históricas trazables de transferencias

**Área:** Transferencias · **Hallazgos:** P0-01 · **Tamaño:** M · **Dependencias:** [QSR-06](#qsr-06), [QSR-09](#qsr-09).

Reconstruir únicamente lo sustentado por evidencia y registrar correcciones/reclasificaciones sin inventar el costo o lote original.

**Aceptación:**

- [x] Dry-run produce propuesta, impacto y evidencia; casos ambiguos requieren revisión específica.
- [x] Aplicar dos veces no duplica y la corrección conserva original, autor, motivo y conciliación de valor.

**Verificación:** SQL aislado, snapshot antes/después y prueba de reejecución; aprobación de cada lote antes de datos operativos. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `scripts/corrections/qsr-transfer-history.ts`; `lib/services/transfer-history-correction.ts (nuevo si hace falta)`; `tests/integration/qsr-transfer-history-db.test.ts`.

<a id="qsr-12"></a>

### QSR-12: Rechazar colisiones de CFDI entre empresas

**Área:** Fiscal · **Hallazgos:** P0-02 · **Tamaño:** M · **Dependencias:** [QSR-05](#qsr-05).

Asegurar que un conflicto por UUID no actualice ni revele datos de otro propietario, incluso bajo concurrencia.

**Aceptación:**

- [x] Procesar desde B un UUID de A deja intactas la factura y todas sus referencias.
- [x] La lectura valida pertenencia de referencias; el resultado no expone proveedor, gasto o solicitud ajenos.

**Verificación:** Reproducción SQL P0 invertida al comportamiento seguro y dos sincronizaciones concurrentes con rol runtime real. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `lib/services/cfdi-recibidos-service.ts`; `tests/unit/qsr/fiscal-tenant-isolation.test.ts`; `tests/integration/qsr-fiscal-isolation-db.test.ts`.

#### Punto de control QSR-04

- [ ] Evidencia y criterios de las últimas 3 tareas revisados; fixtures adversariales y alcance comprobados.
- [ ] Pruebas focalizadas, lint/typecheck pertinentes y migraciones aisladas aprobados; lo condicionado sigue marcado como tal.

<a id="qsr-13"></a>

### QSR-13: Definir identidad fiscal y credenciales por razón social

**Área:** Fiscal · **Hallazgos:** P0-02 · **Tamaño:** M · **Dependencias:** [QSR-12](#qsr-12).

Modelar pertenencia tenant→razón social→RFC→identidad del proveedor y reutilizar cifrado/gestión de secretos existentes.

**Aceptación:**

- [ ] Identidades ajenas no pueden seleccionarse; se define explícitamente el caso de RFC compartido entre tenants.
- [ ] Secretos no salen en listados/logs y existe rotación/revocación; fixture RFC no es fallback productivo.

**Verificación:** Contrato de identidad y amenazas; SQL aislado de pertenencia. Resolver política RFC compartido antes de elegir unicidad. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `lib/db/schema.ts o módulo fiscal existente`; `drizzle/<migración-identidad-fiscal>.sql`; `lib/services/fiscal-identity-service.ts (nuevo o existente)`; `tests/unit/qsr/fiscal-identity.test.ts`.

<a id="qsr-14"></a>

### QSR-14: Sincronizar CFDI con receptor verificado del tenant

**Área:** Fiscal · **Hallazgos:** P0-02 · **Tamaño:** M · **Dependencias:** [QSR-13](#qsr-13).

Conectar el buzón a identidad propia, verificar RFC receptor y conservar solicitud durable/estado del proveedor sin depender de polling HTTP prolongado.

**Aceptación:**

- [ ] Receptor incorrecto o desconocido se rechaza antes de persistir conciliaciones.
- [ ] Credenciales y solicitudes quedan ligadas a razón social/empresa; timeout/reintento no crea otra operación lógica.

**Verificación:** Proveedor simulado y sandbox documentado; producción sólo tras validar credenciales propias y estados del proveedor. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `lib/services/fiscal-buzon-service.ts`; `app/api/fiscal/cfdi-recibidos/sync/route.ts`; `lib/services/cfdi-recibidos-service.ts`; `lib/inngest/functions/fiscal-sync.ts (nuevo o existente)`; `tests/integration/qsr-fiscal-sync-db.test.ts`.

<a id="qsr-15"></a>

### QSR-15: Reparar referencias fiscales históricas con evidencia

**Área:** Fiscal · **Hallazgos:** P0-02 · **Tamaño:** M · **Dependencias:** [QSR-06](#qsr-06), [QSR-12](#qsr-12), [QSR-14](#qsr-14).

Detectar y corregir relaciones cruzadas conservando documento original y validando receptor antes de reasignar.

**Aceptación:**

- [ ] No se cambia propietario ni se borra una factura automáticamente por coincidencia de monto.
- [ ] Dry-run, aplicación y reejecución quedan auditados; lecturas finales no hacen joins con referencias ajenas.

**Verificación:** Fixtures con mezcla, mismo UUID y referencias válidas/ajenas; confirmación concreta antes de datos operativos. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `scripts/corrections/qsr-cfdi-history.ts`; `lib/services/cfdi-recibidos-service.ts`; `tests/integration/qsr-cfdi-history-db.test.ts`.

#### Punto de control QSR-05

- [ ] Evidencia y criterios de las últimas 3 tareas revisados; fixtures adversariales y alcance comprobados.
- [ ] Pruebas focalizadas, lint/typecheck pertinentes y migraciones aisladas aprobados; lo condicionado sigue marcado como tal.

<a id="qsr-16"></a>

### QSR-16: Restringir lectura de comunicaciones por audiencia

**Área:** Permisos · **Hallazgos:** P1-05 · **Tamaño:** M · **Dependencias:** [QSR-01](#qsr-01).

Separar lectura de destinatarios de administración de borradores, aplicando tenant, sucursal y destinatario.

**Aceptación:**

- [x] EMPLEADO sólo ve publicaciones dirigidas a él o a su audiencia válida.
- [x] Borradores, mensajes individuales y sucursales ajenas se deniegan en listado, detalle, conteos y recibos de lectura.

**Verificación:** Casos de siete roles, audiencias individual/departamento/sucursal/empresa y estado DRAFT/SENT. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `app/api/communications/route.ts`; `lib/services/communication-access.ts (nuevo o reutilizado)`; `lib/api/__tests__/communications-access.test.ts`.

<a id="qsr-17"></a>

### QSR-17: Validar alcance de publicación de comunicaciones

**Área:** Permisos · **Hallazgos:** P1-05 · **Tamaño:** M · **Dependencias:** [QSR-16](#qsr-16).

Aplicar la misma política a crear, cambiar audiencia y publicar; un gerente no obtiene alcance corporativo por omitir branchId.

**Aceptación:**

- [ ] Un rol de sucursal no publica en otra ni en toda la empresa.
- [ ] La transición conserva autor y alcance desde sesión, y no acredita una entrega que aún no ocurrió.

**Verificación:** Pruebas negativas por omisión/manipulación de branchId, targetIds y transition; revisión de borradores existentes. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `app/api/communications/route.ts`; `lib/services/communication-access.ts`; `lib/api/__tests__/communications-access.test.ts`.

<a id="qsr-18"></a>

### QSR-18: Registrar entrega real de comunicaciones por canal

**Área:** Permisos · **Hallazgos:** P1-05 · **Tamaño:** M · **Dependencias:** [QSR-17](#qsr-17).

Reutilizar dispatcher y ejecución durable para distinguir publicación, cola, envío y fallo por destinatario/canal.

**Aceptación:**

- [ ] SENT o su reemplazo tiene significado definido y no se fija sólo al solicitar envío.
- [ ] Reintentos no duplican notificaciones lógicas; fallos son visibles y recuperables sin reenviar éxitos.

**Verificación:** Proveedor simulado, entrega parcial y timeout. No enviar mensajes reales durante pruebas. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `lib/services/communication-delivery.ts (nuevo o existente)`; `lib/services/notification-dispatcher.ts (sólo integración necesaria)`; `lib/inngest/functions/communication-delivery.ts (nuevo o existente)`; `tests/unit/qsr/communication-delivery.test.ts`.

#### Punto de control QSR-06

- [ ] Evidencia y criterios de las últimas 3 tareas revisados; fixtures adversariales y alcance comprobados.
- [ ] Pruebas focalizadas, lint/typecheck pertinentes y migraciones aisladas aprobados; lo condicionado sigue marcado como tal.

<a id="qsr-19"></a>

### QSR-19: Rechazar cortes multifecha ambiguos como contención

**Área:** Ventas · **Hallazgos:** P1-06 · **Tamaño:** M · **Dependencias:** [QSR-01](#qsr-01).

Dejar de persistir el total de varias fechas en un solo día mientras se habilita la importación por período.

**Aceptación:**

- [x] Un corte multifecha no crea ventas diarias ni deja evidencia huérfana de una ingesta rechazada.
- [x] El usuario recibe el motivo y la alternativa admitida; un archivo diario válido mantiene funcionamiento.

**Evidencia local (2026-11-30):** `lib/services/__tests__/sales-ingestion-periods.test.ts`: 12 casos con parser e ingesta reales, límites simulados de persistencia/almacenamiento y ruta de carga real. Reproducción inicial: 8 fallos, incluido $100 + $200 persistido como $300 en una fecha; tras el arreglo devuelve 400 antes de storage/persistencia. Incluye resumen diario, formas de pago, tickets, resumen vertical, XLSX con varias hojas, fecha manual, preview truncado, archivo diario válido y sucursal denegada. Regresiones de ventas/QSR: 19 archivos, 198 pruebas verdes; ESLint de ambos archivos sin errores ni advertencias. No cambia datos históricos ni habilita ingesta por período (QSR-20–23).

**Verificación de merge (2026-12-01):** la copia limpia del código de `418bde4` pasa build de producción con TypeScript, lint sin errores y la suite completa (358 archivos, 3935 pruebas verdes, 1 omitida y 1 todo preexistentes), además de 7 recorridos de transferencias en navegador. La revisión corrigió el aislamiento departamental y los fixtures desactualizados que impedían CI; no incluye los cambios locales ajenos de comunicaciones. QSR-19 queda cerrado como contención, sin habilitar ingesta por período ni reparar historial. Tras aprobación del usuario, 0185–0187 quedaron aplicadas en la base operativa: cinco partidas y sus cantidades preservadas, tipos decimales y acceso runtime comprobados. Integración/publicación en main autorizadas; las capacidades contenidas siguen sin habilitar. Paquete, ensayo aislado y resultado operativo: [qsr-merge-readiness.json](qsr-merge-readiness.json).

**Verificación:** Reproducción $100+$200; ninguna persistencia diaria atribuida a una sola fecha. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `lib/services/sales-ingestion-service.ts`; `app/api/sales/cuts/upload/route.ts`; `lib/services/__tests__/sales-ingestion-periods.test.ts`.

<a id="qsr-20"></a>

### QSR-20: Previsualizar archivos diarios agrupados sin perder fechas

**Área:** Ventas · **Hallazgos:** P1-06 · **Tamaño:** M · **Dependencias:** [QSR-19](#qsr-19).

Leer el detalle por fecha y sucursal, reconocer hoja/resumen y aplicar mapeo guardado explícito; no sumar totales con detalle.

**Aceptación:**

- [ ] La vista previa de siete días conserva los siete grupos y sus importes.
- [ ] Hojas no procesadas, sucursal ambigua, cambios de columnas y reporte acumulado se presentan para resolución, sin adivinarlos.

**Verificación:** Fixtures de CSV/XLSX de clientes, multifecha, varias hojas, total+detalle y formato cambiado. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `lib/services/sales-ingestion-service.ts`; `lib/services/pos-column-aliases.ts`; `app/api/sales/cuts/preview/route.ts (confirmar ruta)`; `lib/services/__tests__/sales-ingestion-periods.test.ts`.

<a id="qsr-21"></a>

### QSR-21: Persistir grupos diarios y controlar solapamientos

**Área:** Ventas · **Hallazgos:** P1-06 · **Tamaño:** M · **Dependencias:** [QSR-20](#qsr-20).

Guardar los grupos confirmados con identidad estable, cobertura y política de corrección vinculada.

**Aceptación:**

- [ ] Repetir el archivo o recibirlo por otro canal no duplica la misma venta lógica.
- [ ] Cargar semana y luego un día solapado exige resolver el conflicto; no se sobreescribe una venta contabilizada silenciosamente.

**Verificación:** SQL aislado con concurrencia, archivo repetido, solapamientos, rollback y corrección. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `lib/services/sales-ingestion-service.ts`; `lib/services/accounting/sales-cut-capture.ts`; `app/api/sales/cuts/upload/route.ts`; `tests/integration/qsr-sales-periods-db.test.ts`.

#### Punto de control QSR-07

- [ ] Evidencia y criterios de las últimas 3 tareas revisados; fixtures adversariales y alcance comprobados.
- [ ] Pruebas focalizadas, lint/typecheck pertinentes y migraciones aisladas aprobados; lo condicionado sigue marcado como tal.

<a id="qsr-22"></a>

### QSR-22: Representar reportes acumulados sin inventar desglose

**Área:** Ventas · **Hallazgos:** P1-06 · **Tamaño:** M · **Dependencias:** [QSR-21](#qsr-21).

Guardar rango y granularidad explícitos para reportes sólo semanales/quincenales/mensuales y adaptar su visualización.

**Aceptación:**

- [ ] Un acumulado no alimenta gráficas diarias ni consumo de recetas como si tuviera detalle.
- [ ] Los cruces con archivos diarios se reconcilian por cobertura; la UI muestra rango, fuente, revisión y limitaciones.

**Verificación:** Contrato y fixtures de rangos; entrega vertical mínima. Si lectores adicionales exceden cinco archivos, dividir antes de codificar. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `lib/db/schema.ts o módulo de ventas existente`; `drizzle/<migración-periodos-ventas>.sql`; `lib/services/sales-period-report-service.ts (nuevo o existente)`; `components/sales/period-report-preview.tsx (nuevo o existente)`; `tests/unit/qsr/sales-period-coverage.test.ts`.

<a id="qsr-23"></a>

### QSR-23: Completar la tarea por ventas validadas y cobertura

**Área:** Ventas · **Hallazgos:** P1-06 / producto POS · **Tamaño:** M · **Dependencias:** [QSR-21](#qsr-21), [QSR-22](#qsr-22).

Conservar carga nativa como tarea y separar obligación, recepción del archivo, validación e ingesta efectiva.

**Aceptación:**

- [ ] Un archivo inválido, parcial o pendiente no completa por sí solo la obligación.
- [ ] Dueño ve fecha cubierta y sucursales faltantes; carga centralizada puede satisfacer varias obligaciones sin duplicar trabajo.

**Verificación:** Diario/semanal/quincenal/mensual, cambio de responsable, atraso, corrección y carga masiva. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `lib/services/sales-report-obligation-service.ts (nuevo o existente)`; `lib/services/workflow-action-runner.ts`; `components/sales/report-coverage.tsx (nuevo o existente)`; `tests/unit/qsr/sales-report-obligation.test.ts`.

<a id="qsr-24"></a>

### QSR-24: Definir fecha civil y día operativo por sucursal

**Área:** Datos · **Hallazgos:** P1-08 · **Tamaño:** M · **Dependencias:** [QSR-01](#qsr-01).

Formalizar zona local y hora de corte operativa, con reglas versionadas por vigencia; no mover nómina/facturas civiles al día de ventas.

**Aceptación:**

- [ ] Un cierre a las 02:00 se atribuye según configuración documentada y vigencia.
- [ ] Cena, medianoche y fin de mes tienen fronteras inequívocas; cambiar configuración no reetiqueta historial.

**Verificación:** Fixtures de instantes UTC/local, 23:59/00:00/02:00, fin de mes y servidores en zonas distintas. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `lib/business-date.ts`; `lib/db/schema/core.ts o configuración operativa existente`; `drizzle/<migración-corte-operativo>.sql`; `lib/__tests__/business-date.test.ts`.

#### Punto de control QSR-08

- [ ] Evidencia y criterios de las últimas 3 tareas revisados; fixtures adversariales y alcance comprobados.
- [ ] Pruebas focalizadas, lint/typecheck pertinentes y migraciones aisladas aprobados; lo condicionado sigue marcado como tal.

<a id="qsr-25"></a>

### QSR-25: Alinear ventanas de costos y reportes con su contrato temporal

**Área:** Datos · **Hallazgos:** P1-08 · **Tamaño:** M · **Dependencias:** [QSR-24](#qsr-24).

Aplicar el contrato correcto a timestamps de inventario, costos y jornadas; mantener distintas las fechas civiles cuando corresponda.

**Aceptación:**

- [ ] El mismo conjunto de movimientos pertenece al mismo período entre fuente, reporte y cockpit.
- [ ] Las jornadas nocturnas no duplican ni pierden horas/costo y los datos históricos mantienen trazabilidad.

**Verificación:** Prueba integrada de cena/cierre/cambio de período comparando ventas, movimientos y costo; excluir cambios contables ajenos. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `lib/services/food-cost-service.ts`; `lib/services/labor-cost-service.ts`; `lib/services/pnl-service.ts`; `tests/integration/qsr-business-periods-db.test.ts`.

<a id="qsr-26"></a>

### QSR-26: Mostrar NOM-035 como información hasta validar metodología

**Área:** Cumplimiento · **Hallazgos:** P1-09 · **Tamaño:** M · **Dependencias:** [QSR-01](#qsr-01).

Retirar inferencias de conformidad basadas sólo en promedios; corregir identidad de empresa y estados de datos ausentes.

**Aceptación:**

- [ ] El reporte no declara cumplimiento por promedio ni cuenta encuestas repetidas como trabajadores únicos sin aclararlo.
- [ ] Empresa, sucursal, período, instrumento conocido y cobertura quedan identificados; ausencias se muestran honestamente.

**Verificación:** Fixtures de trabajador repetido, puntuación nula, instrumento desconocido y sin datos; PDF/Excel revisados. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `app/api/reports/generate/route.ts`; `lib/services/ComplianceReportService.ts`; `tests/unit/qsr/nom035-report-contract.test.ts`.

<a id="qsr-27"></a>

### QSR-27: Versionar y validar metodología NOM-035

**Área:** Cumplimiento · **Hallazgos:** P1-09 · **Tamaño:** M · **Dependencias:** [QSR-26](#qsr-26).

Documentar instrumento aplicable o método alternativo validado, puntuación por reactivo/dominio y evidencia de obligaciones; implementar sólo el contrato aprobado.

**Aceptación:**

- [ ] Casos oficiales o de referencia verificada producen resultados esperados por instrumento y versión.
- [ ] El resultado no sustituye evidencia documental; acceso a información individual se restringe y audita.

**Verificación:** Contraste con norma y revisión especializada del método; mantener capacidad informativa si esta dependencia no está resuelta. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `lib/services/compliance/nom035-scoring.ts (nuevo o existente)`; `lib/services/ComplianceReportService.ts`; `docs/compliance/nom035-methodology.md`; `tests/unit/qsr/nom035-scoring.test.ts`.

#### Punto de control QSR-09

- [ ] Evidencia y criterios de las últimas 3 tareas revisados; fixtures adversariales y alcance comprobados.
- [ ] Pruebas focalizadas, lint/typecheck pertinentes y migraciones aisladas aprobados; lo condicionado sigue marcado como tal.

<a id="qsr-28"></a>

### QSR-28: Unificar el alta de empleados

**Área:** Personal · **Hallazgos:** P2-10 · **Tamaño:** M · **Dependencias:** [QSR-01](#qsr-01).

Reutilizar el flujo canónico de creación para el endpoint base; mantener autorizaciones y reglas de identidad existentes.

**Aceptación:**

- [ ] Ambos caminos admitidos crean el mismo empleado una sola vez; el endpoint base deja de devolver 501 para entrada válida.
- [ ] Rol, sucursal y pertenencia se validan en servidor; fallos no dejan perfil o usuario a medias.

**Verificación:** Alta válida, duplicada, sucursal/rol ajenos, fallo parcial y recorrido UI. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `app/api/employees/route.ts`; `app/api/employees/create/route.ts`; `lib/services/employee-service.ts`; `tests/unit/employees/employee-create-contract.test.ts`.

<a id="qsr-29"></a>

### QSR-29: Conectar asistencia en la ficha del empleado

**Área:** Personal · **Hallazgos:** P2-10 · **Tamaño:** M · **Dependencias:** [QSR-24](#qsr-24), [QSR-28](#qsr-28).

Consultar la fuente real con rango y paginación; diferenciar ausencia de registros, falta de permiso e indisponibilidad.

**Aceptación:**

- [ ] La ficha muestra asistencia real dentro de alcance, incluidas jornadas nocturnas.
- [ ] EMPLEADO sólo ve lo propio cuando esté permitido; salario/PII no se amplía al conectar asistencia.

**Verificación:** Casos con/sin registros, fuente fallida, autorización, paginación y jornada cruzada. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `lib/services/employee-service.ts`; `app/api/employees/[id]/route.ts`; `components/employees/attendance-panel.tsx (confirmar ubicación)`; `tests/unit/employees/employee-attendance.test.ts`.

<a id="qsr-30"></a>

### QSR-30: Distinguir registro directo de autorización independiente

**Área:** Caja chica · **Hallazgos:** P2-11 · **Tamaño:** M · **Dependencias:** [QSR-01](#qsr-01).

Definir política por rol/monto y reutilizar aprobaciones existentes; una salida directa no acredita segunda firma.

**Aceptación:**

- [ ] Capturista y aprobador son distintos cuando la política exige revisión, y el monto pendiente no se trata como autorizado.
- [ ] Se preservan bloqueo de saldo, evidencia e idempotencia; author/approver vienen de sesión.

**Verificación:** Umbral exacto, autoaprobación, saldo insuficiente, evidencia, reintento y concurrencia. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `lib/services/petty-cash-service.ts`; `app/api/petty-cash/route.ts`; `lib/treasury/petty-cash-approval-policy.ts (nuevo o existente)`; `tests/unit/finance/petty-cash-approval.test.ts`.

#### Punto de control QSR-10

- [ ] Evidencia y criterios de las últimas 3 tareas revisados; fixtures adversariales y alcance comprobados.
- [ ] Pruebas focalizadas, lint/typecheck pertinentes y migraciones aisladas aprobados; lo condicionado sigue marcado como tal.

<a id="qsr-31"></a>

### QSR-31: Presentar el estado real de autorización y conciliación

**Área:** Caja chica · **Hallazgos:** P2-11 · **Tamaño:** M · **Dependencias:** [QSR-30](#qsr-30).

Alinear historial y formularios con registro directo, pendiente, aprobado, rechazado y saldo efectivo según el contrato definido.

**Aceptación:**

- [ ] Usuario identifica quién registró y quién autorizó sin etiquetar una sola persona como doble control.
- [ ] UI y reportes diferencian obligación, pago reportado y salida conciliada donde aplique.

**Verificación:** Recorrido autenticado de salida directa y salida que requiere autorización; sin pagos reales. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `app/dashboard/finance/petty-cash/page.tsx`; `components/finance/petty-cash-history.tsx (confirmar ubicación)`; `tests/e2e/qsr-petty-cash.spec.ts`.

<a id="qsr-32"></a>

### QSR-32: Fijar contrato del primer layout bancario del piloto

**Área:** Bancos · **Hallazgos:** P2-12 · **Tamaño:** S · **Dependencias:** [QSR-02](#qsr-02), [QSR-03](#qsr-03).

Seleccionar banco/producto contratado y obtener especificación vigente; documentar campos, límites y validación.

**Aceptación:**

- [ ] Existe documento oficial aplicable y fixture sanitizado; no se adivinan posiciones ni se etiqueta CSV genérico como compatible.
- [ ] Se define cómo probar la importación sin ejecutar pagos, y qué evidencia autoriza habilitar el formato.

**Verificación:** Revisión de documentación oficial y archivo de muestra. Dependencia externa: banco/producto y especificación del cliente. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `docs/finance/bank-layout-contract.md`; `tests/fixtures/banking/<banco-producto>/manifest.json`.

<a id="qsr-33"></a>

### QSR-33: Implementar y comprobar el primer layout real

**Área:** Bancos · **Hallazgos:** P2-12 · **Tamaño:** M · **Dependencias:** [QSR-32](#qsr-32).

Agregar un adaptador del banco/producto elegido conservando controles de firma, CLABE verificada y exclusiones.

**Aceptación:**

- [ ] Encabezados, renglones, cierre e importes coinciden exactamente con la especificación.
- [ ] El portal de prueba o proceso acordado acepta el archivo; esto no marca la corrida como pagada ni envía dinero.

**Verificación:** Golden fixtures, caracteres/límites/totales y aceptación de importación; bancos restantes se añaden uno por entrega. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `lib/treasury/layouts/<banco-producto>.ts`; `lib/services/treasury-service.ts`; `app/api/finance/treasury/runs/[id]/layout/route.ts`; `tests/unit/finance/bank-layout.test.ts`.

#### Punto de control QSR-11

- [ ] Evidencia y criterios de las últimas 3 tareas revisados; fixtures adversariales y alcance comprobados.
- [ ] Pruebas focalizadas, lint/typecheck pertinentes y migraciones aisladas aprobados; lo condicionado sigue marcado como tal.

<a id="qsr-34"></a>

### QSR-34: Modelar asignación de varias sucursales por operador

**Área:** Regional · **Hallazgos:** P2-13 · **Tamaño:** M · **Dependencias:** [QSR-10](#qsr-10), [QSR-16](#qsr-16).

Definir capacidad de supervisión con lista explícita de sucursales; no elevar a ADMIN para conseguir alcance.

**Aceptación:**

- [ ] Asignaciones pertenecen a una empresa y sólo un actor autorizado puede otorgarlas/revocarlas.
- [ ] El acceso regional no incluye finanzas corporativas ni nómina por defecto; revocación tiene efecto definido.

**Verificación:** Contrato de capacidades y SQL aislado de asignación/revocación; evitar un nuevo rol si capacidades existentes bastan. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `lib/db/schema/auth.ts o módulo existente`; `drizzle/<migración-alcance-regional>.sql`; `lib/services/branch-assignment-service.ts (nuevo o existente)`; `tests/unit/qsr/regional-grants.test.ts`.

<a id="qsr-35"></a>

### QSR-35: Resolver lecturas con alcance de varias sucursales

**Área:** Regional · **Hallazgos:** P2-13 · **Tamaño:** M · **Dependencias:** [QSR-34](#qsr-34).

Extender la política canónica y aplicarla primero a tareas, evidencias y listados operativos del operador regional. Antes de cambiar tipos, obtener con CodeGraph el inventario de consumidores y añadir a este checklist tandas explícitas de hasta cinco archivos para cada lector restante (inventario, personal, reportes y agregados que se habiliten). No ampliar el retorno de helpers usados por rutas antiguas sin adaptar esos consumidores.

**Aceptación:**

- [ ] Sólo devuelve sucursales asignadas; filtros y conteos usan el mismo conjunto.
- [ ] Lista vacía o asignación revocada falla cerrada; usuario corporativo mantiene su alcance legítimo.

**Verificación:** Matriz de grupos A/B/C, conteos y listas; ampliar otros lectores en lotes explícitos de hasta cinco archivos. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `lib/rbac/resource-scope.ts`; `lib/branch-scope.ts`; `app/api/workflows/today/route.ts`; `app/api/evidence/route.ts (confirmar entrada real)`; `tests/unit/qsr/regional-read-scope.test.ts`.

<a id="qsr-36"></a>

### QSR-36: Aplicar el alcance regional en escrituras operativas

**Área:** Regional · **Hallazgos:** P2-13 · **Tamaño:** M · **Dependencias:** [QSR-35](#qsr-35).

Usar el mismo conjunto para asignar/revisar tareas y acciones de inventario expresamente permitidas. Registrar las tandas de consumidores de escritura en el checklist antes de implementar, con ruta, permiso y prueba negativa por sucursal; ninguna escritura sin migrar se considera compatible con acceso regional.

**Aceptación:**

- [ ] Cambiar branchId, usuario o UUID no permite escribir fuera de la asignación.
- [ ] Las autorizaciones financieras y jerarquía siguen siendo independientes del alcance geográfico.

**Verificación:** Pruebas de escritura y revisión por asignación vigente; otros endpoints se migran por tandas antes de declarar cobertura completa. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `lib/rbac/abac.ts`; `lib/workflows/execution-access.ts`; `app/api/inventory/transfers/[id]/route.ts`; `tests/unit/qsr/regional-write-scope.test.ts`.

#### Punto de control QSR-12

- [ ] Evidencia y criterios de las últimas 3 tareas revisados; fixtures adversariales y alcance comprobados.
- [ ] Pruebas focalizadas, lint/typecheck pertinentes y migraciones aisladas aprobados; lo condicionado sigue marcado como tal.

<a id="qsr-37"></a>

### QSR-37: Exponer selector y administración regional

**Área:** Regional · **Hallazgos:** P2-13 · **Tamaño:** M · **Dependencias:** [QSR-36](#qsr-36).

Mostrar sucursales asignadas y facilitar administración de asignaciones sin ofrecer opciones denegadas.

**Aceptación:**

- [ ] El selector muestra exactamente el alcance efectivo y persiste una selección todavía autorizada.
- [ ] Cambiar o revocar asignaciones actualiza navegación y rechaza enlaces antiguos en servidor.

**Verificación:** Operador con cuatro sucursales, revocación durante sesión, móvil/tablet y acceso directo por URL. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `components/branch-scope-control.tsx (confirmar ubicación)`; `components/team/branch-assignments.tsx (nuevo o existente)`; `tests/e2e/qsr-regional-scope.spec.ts`.

<a id="qsr-38"></a>

### QSR-38: Priorizar la rutina del dueño y cerrar pulido pendiente

**Área:** Experiencia · **Hallazgos:** P2-13 / Task 14 existente · **Tamaño:** M · **Dependencias:** [QSR-23](#qsr-23), [QSR-29](#qsr-29), [QSR-31](#qsr-31).

Aprovechar agrupación/permisos del sidebar y diseñar la entrada por pendientes, responsables y cobertura; cerrar iniciales/perfil/hidratación mediante la Task 14 existente.

**Aceptación:**

- [ ] Dueño localiza faltantes y asigna responsable sin recorrer el catálogo; enlaces respetan permiso efectivo.
- [ ] No se duplican ni se marcan terminadas las Tasks 14/15 antiguas; sus verificaciones se reutilizan.

**Verificación:** Recorrido dueño/operador en escritorio/tablet; Task 14 antigua mantiene sus propios archivos y evidencias. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `components/app-sidebar.tsx`; `lib/ui/sidebar-visibility.ts`; `app/dashboard/page.tsx`; `tests/unit/qsr/owner-routine.test.ts`.

<a id="qsr-39"></a>

### QSR-39: Ejecutar matriz autenticada y recorridos integrados del piloto

**Área:** Validación · **Hallazgos:** P2-14 / Task 15 existente · **Tamaño:** M · **Dependencias:** [QSR-02](#qsr-02), [QSR-03](#qsr-03), [QSR-09](#qsr-09), [QSR-10](#qsr-10), [QSR-12](#qsr-12), [QSR-17](#qsr-17), [QSR-21](#qsr-21), [QSR-25](#qsr-25), [QSR-26](#qsr-26), [QSR-28](#qsr-28), [QSR-29](#qsr-29), [QSR-31](#qsr-31).

Ampliar la Task 15 existente con OWNER/READONLY y escenarios QSR; usar usuarios y dos empresas de prueba aisladas.

**Aceptación:**

- [ ] Apertura, recepción, merma, conteo, reporte de ventas, gasto y pago simulado producen resultados trazables por rol.
- [ ] Ninguna lectura/escritura cruza tenant/sucursal; reintentos y fallos conservan integridad, y UI no contradice API.

**Verificación:** Unitarias, integración aislada, E2E, lint, typecheck y build; detener dev antes de build. Añadir suites condicionales por capacidad habilitada. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `tests/e2e/role-permissions-matrix.spec.ts`; `tests/e2e/qsr-critical-journeys.spec.ts`; `tests/fixtures/qsr-pilot.ts`; `docs/testing/qsr-pilot-evidence.md`.

#### Punto de control QSR-13

- [ ] Evidencia y criterios de las últimas 3 tareas revisados; fixtures adversariales y alcance comprobados.
- [ ] Pruebas focalizadas, lint/typecheck pertinentes y migraciones aisladas aprobados; lo condicionado sigue marcado como tal.

<a id="qsr-40"></a>

### QSR-40: Liberar piloto con capacidades y recuperación verificadas

**Área:** Validación · **Hallazgos:** Todos / producto · **Tamaño:** S · **Dependencias:** [QSR-06](#qsr-06), [QSR-11](#qsr-11), [QSR-15](#qsr-15), [QSR-18](#qsr-18), [QSR-22](#qsr-22), [QSR-23](#qsr-23), [QSR-27](#qsr-27), [QSR-38](#qsr-38), [QSR-39](#qsr-39).

Preparar piloto de tres sucursales con módulos habilitados explícitos, responsables de incidencias y retorno a estado seguro.

**Aceptación:**

- [ ] Cada hallazgo queda resuelto con evidencia o asociado a una capacidad deshabilitada; ninguna dependencia externa se cuenta como terminada.
- [ ] Ensayo de restauración y datos históricos reconciliados; seguimiento de errores, efectos pendientes y cobertura durante un ciclo operativo acordado.

**Verificación:** Revisión concreta del paquete y aprobación de despliegue al final; módulos opcionales pueden seguir deshabilitados con alcance de piloto reducido. Aplicar el contrato transversal y registrar resultado antes de cerrar.

**Archivos candidatos:** `docs/releases/qsr-pilot-readiness.md`; `docs/runbooks/qsr-pilot-recovery.md`.

#### Punto de control QSR-14

- [ ] Evidencia y criterios de las últimas 1 tareas revisados; fixtures adversariales y alcance comprobados.
- [ ] Pruebas focalizadas, lint/typecheck pertinentes y migraciones aisladas aprobados; lo condicionado sigue marcado como tal.

## Trazabilidad de los 14 hallazgos

| Hallazgo de auditoría | Corrección / validación |
|---|---|
| P0-01 lotes/caducidad/costo | QSR-04,06–11 |
| P0-02 aislamiento CFDI | QSR-05,06,12–15 |
| P1-03 dueño sin sucursal | QSR-10,39 |
| P1-04 lectura de transferencias | QSR-10,39 |
| P1-05 comunicaciones | QSR-16–18,39 |
| P1-06 cortes multifecha | QSR-19–23,39 |
| P1-07 cantidades fraccionarias | QSR-07–09 |
| P1-08 ventanas temporales | QSR-24–25,29,39 |
| P1-09 metodología NOM-035 | QSR-26–27 |
| P2-10 recorridos RH | QSR-28–29,39 |
| P2-11 caja chica | QSR-30–31 |
| P2-12 layout bancario | QSR-32–33 |
| P2-13 regional y navegación | QSR-34–38, Tasks 14–15 anteriores |
| P2-14 calidad de pruebas | QSR-01–03,39–40; puntos de control transversales |

## Dependencias externas y decisiones para su entrega correspondiente

| Dependencia | Propuesta inicial | Entrega afectada |
|---|---|---|
| Banco/producto contratado y especificación oficial | Implementar primero uno con archivo de prueba aceptado; mantener SPEI_CSV honestamente genérico | QSR-32–33 |
| Método NOM-035 y revisión especializada | Reporte informativo hasta verificar instrumento/método, cobertura y evidencia | QSR-26–27 |
| RFC compartido y varias razones sociales | Rechazo de conflicto ajeno; aprobar contrato de propiedad/credenciales antes de soportar RFC compartido | QSR-13–15 |
| Hora de cierre del piloto | Mantener calendario actual hasta configurar vigencia y corte por sucursal | QSR-24 |
| Política de caja chica | Umbral/roles configurados; registro directo no es segunda firma | QSR-30 |
| Archivos POS reales y su frecuencia | Admitir diario/semanal/quincenal/mensual distinguiendo detalle de acumulado | QSR-20–23 |
| Operadores de zona del piloto | Activar N-sucursales sólo al completar cobertura de lecturas, escrituras y UI | QSR-34–37 |
| Sesiones y datos de prueba autenticados | Crear/usar cuentas aisladas de OWNER, ADMIN, GERENTE, SUPERVISOR, EMPLEADO, READONLY y segundo tenant | QSR-39 |

Estas dependencias se resuelven al preparar el cambio correspondiente, sin detener contención ni arreglos independientes. La validación normativa, bancaria y del proveedor fiscal no se marca completa por pasar pruebas internas.

## Salida y seguimiento del piloto

- [ ] Todos los P0 quedan corregidos para capacidades habilitadas; cualquier capacidad aún insegura permanece inaccesible en servidor y explícitamente fuera del piloto.
- [ ] Cero hallazgos P1 abiertos en recorridos habilitados; cinco fallos financieros corregidos y suite de regresiones verdes.
- [ ] Lotes, valor, caducidades y correcciones históricas reconciliados; datos sin evidencia identificados.
- [ ] Reportes distinguen dato medido, estimado, parcial, pendiente y ausente; cobertura visible por sucursal/período.
- [ ] Recorridos autenticados por rol en escritorio/tablet, reintentos, doble clic, caída de proveedor y concurrencia comprobados.
- [ ] Una tarea completada tiene sus efectos operativos confirmados o un estado pendiente/fallido visible y recuperable.
- [ ] Ensayo de restauración/migración y reversión de habilitación terminado sin borrar evidencia ni duplicar operaciones.
- [ ] Evidencia de piloto define responsables y mide tiempo de captura/revisión, obligaciones atrasadas, errores de ingesta y diferencias sin explicación.
- [ ] Publicación y aplicación de correcciones operativas reciben aprobación final sobre archivos/resultados concretos; este plan no autoriza ejecutarlas ahora.

No están incluidos como requisito automático: integración con todos los POS, layouts de todos los bancos, kiosco nuevo o rediseño completo de CEDIS. El piloto comprobará primero los flujos existentes; se crea trabajo adicional si se demuestra una brecha.

## Plan de cierre verificable de faltantes — 2026-12-01

**Estado:** ejecución autorizada al invocar `incremental-implementation`; CF-01 [baseline](evidencia/2026-12-01/CIERRE-FALTANTES/baseline.md), CF-02 [contrato](evidencia/2026-12-01/CIERRE-FALTANTES/contrato.md) y CF-03 [diagnóstico/runtime aislado](evidencia/2026-12-01/CIERRE-FALTANTES/runtime.md) acreditados con sus límites. CF-04–CF-42 y CF-05.a–g pendientes. **IDs:** CF-01–CF-42 y CF-05.a–g.
**Origen:** investigación de `tasks/todo-implementacion-faltantes.md`, plan base del 11 de noviembre y evidencia disponible. Esta sección complementa RBAC y QSR; no reemplaza su historial ni acredita resultados nuevos.

### Objetivo y línea base

Cerrar la diferencia entre implementación, aceptación aislada y aceptación operativa. El validador ejecutado durante la investigación devolvió 239 filas, 86 tareas base, 128 hijos, 214 aceptados y cero errores documentales. La matriz conservaba cero filas en estado Aceptado. Estos conteos no miden porcentaje de funcionalidad y deben actualizarse en CF-01.

La evidencia de OPS-03 del 29 de noviembre declaraba rol dueño con bypass y runtime pendiente. El paquete `tasks/qsr-merge-readiness.json` del 1 de diciembre documenta avances posteriores, migraciones hasta 0187 y lecturas runtime. **El estado actual del rol de producción no se ha comprobado en esta planificación:** CF-03 verificará la brecha antes de proponer cambios. El archivo E2E de cinco roles no cubre por sí solo los ocho perfiles del plan.

### Decisiones y límites

- Conservar aceptaciones históricas con su alcance y distinguir evidencia documental, contrato unitario, PostgreSQL nativo, HTTP con sesión simulada, navegador con APIs simuladas y recorrido integrado real.
- Reutilizar runtime, políticas, fixtures y suites existentes cuando satisfagan el criterio; no crear una matriz de permisos paralela. Decisión del usuario en CF-02: finanzas/compras/RH requieren permisos distintos; ADMIN compartido no satisface este requisito. CF-05.a/b fijarán la representación compatible, sin inventar ocho roles nuevos por defecto.
- Usar Next de producción, Better Auth y Neon aislado en aceptación integrada; R2/Inngest reales de prueba cuando intervengan. SQL directo sirve para fixtures/oráculos, no sustituye las acciones del negocio.
- Cada unidad de ejecución es S/M, máximo cinco archivos y una sesión. Los nombres nuevos indicados son destinos propuestos. Si una ficha de módulo/panel excede ese límite, materializar hijos por recorrido y sus dependencias **antes** de comenzar; no declarar aceptado el padre por un smoke.
- Las correcciones funcionales descubiertas se abren como hijos separados con RED/GREEN y alcance acotado. Este plan no presupone que solo falten pruebas ni engloba reparaciones no investigadas.
- Toda evidencia incluye HEAD/diff, entorno, rol efectivo, IDs de fixtures, comandos/resultados, oráculo y limpieza. Datos y secretos saneados.
- El piloto depende de QSR-39/40 y de los P0/P1 de capacidades habilitadas. Una exclusión funcional debe ser explícita y conservar las filas pendientes.
- Este turno solo guarda planificación. No cambia permisos, migraciones, datos operativos, flags ni estados de aceptación.

### Dependencias y orden

```text
CF-01 → CF-02 (contrato)
      → CF-03 (runtime aislado)
CF-02 + CF-03 → CF-04 (harness) → CF-05/06/07 (perfiles)
Perfiles → CF-08..24 (módulos, dependencias específicas en cada ficha)
Módulos → CF-25..31 (casos C1..C7) y CF-32/33 (paneles)
CF-24 + CF-33 → CF-34 (canales)
CF-24 → CF-35 (banco); CF-17 → CF-36 (FiscalAPI)
CF-02 + CF-04 → CF-37 (protocolo)
CF-32/33/34 + CF-37 → CF-38 (carga)
CF-03 + CF-04 → CF-39 (restore)
CF-38 + CF-39 → CF-40 (paquete de habilitación)
CF-40 + módulos + C1..C7 + banco + FiscalAPI → CF-41 (piloto)
CF-41 → CF-42 (reconciliación)
```

El orden de ejecución es topológico, no numérico: CF-09 depende de CF-12 y se ejecuta después. Los checkpoints se aplican cada tres tareas realmente terminadas, sin forzar tareas con prerrequisitos abiertos. La carga, restore y recopilación de muestras pueden prepararse antes una vez satisfechas sus dependencias. La dependencia de piloto incluye prerrequisitos QSR de capacidades habilitadas; si no se cumplen, se conserva pendiente o se acuerda una exclusión concreta con su impacto.

### Verificación común y checkpoints

Después de cada tres tareas terminadas: revisar evidencia y efectos, ejecutar suites focales y el validador documental; no marcar trabajo por el mero exit 0 del validador. Si se modificó código: lint focal, tipos y build en el checkpoint de código estable. No repetir builds por cambios exclusivamente documentales.

Comandos base: `pnpm.cmd exec tsx scripts/validate-faltantes.ts`; `pnpm.cmd test:unit <archivo>`; `pnpm.cmd test:integration <archivo>`; `pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium <spec>`. La configuración dedicada es una entrega de CF-04, no existe por escribir este plan. Las integraciones necesitan un destino aislado explícito; no heredar la base operativa.

Checkpoints específicos tras CF-03 (contrato/runtime), CF-06 (perfiles parciales), CF-09/12/15/18/21/24 (cobertura modular), CF-27/30/33/36 (casos/paneles/externos), CF-39 (carga/restore), CF-42 (acta final). CF-07 completa perfiles antes de módulos; CF-31 completa casos antes del piloto. Revisión humana del plan previa a implementación y revisión del paquete concreto cuando corresponda aplicar/publicar.

### Fichas ejecutables

#### CF-01 — Actualizar la línea base

**Descripción:** Contrastar el HEAD vigente con la evidencia de noviembre y el paquete QSR de diciembre mediante lecturas y comandos locales.

**Aceptación:**

- [x] Registrar HEAD, árbol, build acreditado y entorno por evidencia; separar comprobado hoy de histórico.
- [x] Identificar diferencias entre 214 aceptaciones documentales, 239 filas y estado operativo, sin asumir que 0182 sigue siendo la última migración.
- [x] Reutilizar los cierres QSR existentes; señalar qué resultados necesitan repetición.

**Verificación:** pnpm.cmd exec tsx scripts/validate-faltantes.ts; git rev-parse HEAD; git status --short; revisión de qsr-merge-readiness.json.

**Dependencias:** Ninguna. **Tamaño:** S; máximo cinco archivos por unidad.

**Archivos probables:** `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/baseline.md`; `tasks/qsr-merge-readiness.json`.

#### CF-02 — Fijar el contrato de aceptación

**Descripción:** Construir un inventario verificable de evidencia requerida por fila, perfil y recorrido, conservando las aceptaciones históricas con su alcance.

**Aceptación:**

- [x] Las 239 filas tienen responsable de aceptación, evidencia existente y brecha explícita, incluyendo módulos 18–20 y requisitos transversales.
- [x] Resolver declaraciones contradictorias de cierre y conteos; toda aceptación conserva entorno, HEAD, comando y límite.
- [x] Confirmar si ADMIN compartido satisface el perfil funcional aprobado; registrar decisión: el usuario requiere permisos distintos para finanzas/compras/RH. Desglose CF-05.a–g, sin implementar roles todavía.

**Verificación:** Validador documental exit 0 y comparación manual de matriz, mapa y checklist; generar pendientes, nunca inferir funcionamiento por existencia de archivos.

**Dependencias:** CF-01. **Tamaño:** M; máximo cinco archivos por unidad.

**Archivos probables:** `tasks/todo-implementacion-faltantes.md`; `tasks/mapa-implementacion-faltantes.json`; `docs/matriz-cumplimiento-sistema-2026-11-11.csv`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/contrato.md`.

#### CF-03 — Verificar el runtime restringido

**Descripción:** Leer la configuración efectiva y reproducir el recorrido de autorización con el mismo patrón de conexión que usará la aplicación, primero en entorno aislado.

**Aceptación:**

- [x] Comprobar rol de conexión, BYPASSRLS, propiedad y membresías; no concluir seguridad solo por tablas con RLS. Destino local operativo: dueño con bypass; rol pulso_app ausente.
- [x] Con dos empresas y tres sucursales, LOGIN independiente y helper reales aíslan SELECT/INSERT/UPDATE/DELETE. El escritor especializado de ventas rechaza URI dueña sin callback ni fallback; el pool genérico no promete ese rechazo y su configuración operativa sigue pendiente.
- [x] Documentar pool/contexto transaccional, limpieza y diferencias frente al operativo; diagnóstico, seis pruebas nativas y propuesta CF-40 en runtime.md. No se rotaron credenciales ni se crearon roles operativos.

**Verificación:** Prueba PostgreSQL nativa con LOGIN independiente, oráculos SQL tras commit y prueba negativa de aislamiento; registrar sin secretos.

**Dependencias:** CF-01. **Tamaño:** M; máximo cinco archivos por unidad.

**Archivos probables:** `lib/db/index.ts`; `lib/db/tenant-context.ts`; `tests/integration/helpers/runtime-role.ts`; `tests/integration/cierre-runtime-db.test.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/runtime.md`.

#### CF-04 — Preparar el entorno E2E integrado

**Descripción:** Crear una configuración dedicada que arranque Next de producción y use Better Auth, Neon aislado y procesos auxiliares necesarios.

**Aceptación:**

- [ ] Fixtures identificadas de dos empresas, sucursales y usuarios; creación idempotente y limpieza comprobada.
- [ ] Config dedicada no hereda el setup ni las cookies administrativas del Playwright general; fixtures no escriben en operativo.
- [ ] Smoke de login → API → lectura SQL → logout pasa sin mock de auth ni de API interna; Inngest disponible en recorridos que lo requieren.

**Verificación:** pnpm.cmd run build; pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium --grep smoke.

**Dependencias:** CF-02, CF-03. **Tamaño:** M; máximo cinco archivos por unidad.

**Archivos probables:** `playwright.faltantes.config.ts`; `tests/support/faltantes-fixtures.ts`; `tests/support/faltantes-auth.ts`; `tests/e2e/faltantes-smoke.spec.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/harness.md`.

#### CF-05 — Aceptar perfiles corporativos

**Descripción:** Ejecutar acciones permitidas y denegadas para owner, operaciones, finanzas, compras y RH con usuarios independientes.

**Aceptación:**

- [ ] Sesión independiente por perfil, coherencia menú/URL/API y bloqueo entre empresas.
- [ ] Cubrir acciones reales por función con permisos distintos para finanzas/compras/RH y denegaciones cruzadas conforme a CF-02; cerrar antes CF-05.a–g.
- [ ] Registrar resultados por perfil; fallos de política abren corrección propia antes de cerrar.

**Verificación:** pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium tests/e2e/faltantes-corporativos.spec.ts.

**Dependencias:** CF-04, CF-05.a, CF-05.b, CF-05.c, CF-05.d, CF-05.e, CF-05.f, CF-05.g. **Tamaño:** S; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-corporativos.spec.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/perfiles-corporativos.md`.

#### CF-06 — Aceptar perfiles de sucursal

**Descripción:** Probar gerente y supervisor con sesiones reales y sucursales distintas.

**Aceptación:**

- [ ] Acceso positivo en sucursal propia y rechazo de lectura/escritura en sucursal ajena.
- [ ] Verificar redacción de salarios/tokens y acciones de ambos perfiles sin respuestas vacías que hagan pasar aserciones por omisión.
- [ ] Logout, acceso revocado y errores recuperables dejan cero efectos indebidos.

**Verificación:** pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium tests/e2e/faltantes-sucursal.spec.ts.

**Dependencias:** CF-04. **Tamaño:** S; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-sucursal.spec.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/perfiles-sucursal.md`.

#### CF-07 — Aceptar autoservicio

**Descripción:** Ejecutar el recorrido de colaborador sobre recursos propios y contrastar denegaciones con otro colaborador.

**Aceptación:**

- [ ] Recurso propio accesible y datos de compañeros inaccesibles con la misma sucursal.
- [ ] Menú, URL y API coinciden para nómina y otras funciones sensibles según política vigente.
- [ ] Sesión expirada y logout producen respuesta controlada sin datos residuales.

**Verificación:** pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium tests/e2e/faltantes-autoservicio.spec.ts.

**Dependencias:** CF-04. **Tamaño:** S; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-autoservicio.spec.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/perfiles-autoservicio.md`.

#### CF-08 — Aceptar M01: Organización y configuración del grupo

**Descripción:** Revisar y completar la evidencia individual de VAL-01.M01-M17.M01; reutilizar pruebas existentes válidas y cerrar cada fila con oráculos del módulo.

**Aceptación:**

- [ ] Cada fila asignada a este módulo tiene caso normal/vacío/error y alcance aplicable, o pendiente individual; ninguna pasa solo por estar enlazada.
- [ ] Ejecutar un recorrido vertical real con persistencia, recuperación e idempotencia aplicables; evidencia existente solo se reutiliza si coincide con el contrato y versión.
- [ ] Si la cobertura restante supera una sesión o cinco archivos, descomponer por recorrido antes de ejecutar; el padre permanece abierto hasta reunir todas las fichas.

**Verificación:** pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium tests/e2e/faltantes-m01.spec.ts; revisar ficha por fila y oráculos SQL; validar trazabilidad.

**Dependencias:** CF-05, CF-06, CF-07. **Tamaño:** S–M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-m01.spec.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/M01.md`.

#### CF-09 — Aceptar M02: Centro de Control del Grupo

**Descripción:** Revisar y completar la evidencia individual de VAL-01.M01-M17.M02; reutilizar pruebas existentes válidas y cerrar cada fila con oráculos del módulo.

**Aceptación:**

- [ ] Cada fila asignada a este módulo tiene caso normal/vacío/error y alcance aplicable, o pendiente individual; ninguna pasa solo por estar enlazada.
- [ ] Ejecutar un recorrido vertical real con persistencia, recuperación e idempotencia aplicables; evidencia existente solo se reutiliza si coincide con el contrato y versión.
- [ ] Si la cobertura restante supera una sesión o cinco archivos, descomponer por recorrido antes de ejecutar; el padre permanece abierto hasta reunir todas las fichas.

**Verificación:** pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium tests/e2e/faltantes-m02.spec.ts; revisar ficha por fila y oráculos SQL; validar trazabilidad.

**Dependencias:** CF-05, CF-06, CF-07, CF-08, CF-12. **Tamaño:** S–M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-m02.spec.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/M02.md`.

#### CF-10 — Aceptar M03: Workflows y ejecución operativa

**Descripción:** Revisar y completar la evidencia individual de VAL-01.M01-M17.M03; reutilizar pruebas existentes válidas y cerrar cada fila con oráculos del módulo.

**Aceptación:**

- [ ] Cada fila asignada a este módulo tiene caso normal/vacío/error y alcance aplicable, o pendiente individual; ninguna pasa solo por estar enlazada.
- [ ] Ejecutar un recorrido vertical real con persistencia, recuperación e idempotencia aplicables; evidencia existente solo se reutiliza si coincide con el contrato y versión.
- [ ] Si la cobertura restante supera una sesión o cinco archivos, descomponer por recorrido antes de ejecutar; el padre permanece abierto hasta reunir todas las fichas.

**Verificación:** pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium tests/e2e/faltantes-m03.spec.ts; revisar ficha por fila y oráculos SQL; validar trazabilidad.

**Dependencias:** CF-05, CF-06, CF-07, CF-08. **Tamaño:** S–M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-m03.spec.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/M03.md`.

#### CF-11 — Aceptar M04: Evidencia y verificación

**Descripción:** Revisar y completar la evidencia individual de VAL-01.M01-M17.M04; reutilizar pruebas existentes válidas y cerrar cada fila con oráculos del módulo.

**Aceptación:**

- [ ] Cada fila asignada a este módulo tiene caso normal/vacío/error y alcance aplicable, o pendiente individual; ninguna pasa solo por estar enlazada.
- [ ] Ejecutar un recorrido vertical real con persistencia, recuperación e idempotencia aplicables; evidencia existente solo se reutiliza si coincide con el contrato y versión.
- [ ] Si la cobertura restante supera una sesión o cinco archivos, descomponer por recorrido antes de ejecutar; el padre permanece abierto hasta reunir todas las fichas.

**Verificación:** pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium tests/e2e/faltantes-m04.spec.ts; revisar ficha por fila y oráculos SQL; validar trazabilidad.

**Dependencias:** CF-05, CF-06, CF-07, CF-10. **Tamaño:** S–M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-m04.spec.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/M04.md`.

#### CF-12 — Aceptar M05: Excepciones, incidentes y acciones correctivas

**Descripción:** Revisar y completar la evidencia individual de VAL-01.M01-M17.M05; reutilizar pruebas existentes válidas y cerrar cada fila con oráculos del módulo.

**Aceptación:**

- [ ] Cada fila asignada a este módulo tiene caso normal/vacío/error y alcance aplicable, o pendiente individual; ninguna pasa solo por estar enlazada.
- [ ] Ejecutar un recorrido vertical real con persistencia, recuperación e idempotencia aplicables; evidencia existente solo se reutiliza si coincide con el contrato y versión.
- [ ] Si la cobertura restante supera una sesión o cinco archivos, descomponer por recorrido antes de ejecutar; el padre permanece abierto hasta reunir todas las fichas.

**Verificación:** pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium tests/e2e/faltantes-m05.spec.ts; revisar ficha por fila y oráculos SQL; validar trazabilidad.

**Dependencias:** CF-05, CF-06, CF-07, CF-10, CF-11. **Tamaño:** S–M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-m05.spec.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/M05.md`.

#### CF-13 — Aceptar M06: Operación diaria de sucursal

**Descripción:** Revisar y completar la evidencia individual de VAL-01.M01-M17.M06; reutilizar pruebas existentes válidas y cerrar cada fila con oráculos del módulo.

**Aceptación:**

- [ ] Cada fila asignada a este módulo tiene caso normal/vacío/error y alcance aplicable, o pendiente individual; ninguna pasa solo por estar enlazada.
- [ ] Ejecutar un recorrido vertical real con persistencia, recuperación e idempotencia aplicables; evidencia existente solo se reutiliza si coincide con el contrato y versión.
- [ ] Si la cobertura restante supera una sesión o cinco archivos, descomponer por recorrido antes de ejecutar; el padre permanece abierto hasta reunir todas las fichas.

**Verificación:** pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium tests/e2e/faltantes-m06.spec.ts; revisar ficha por fila y oráculos SQL; validar trazabilidad.

**Dependencias:** CF-05, CF-06, CF-07, CF-10. **Tamaño:** S–M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-m06.spec.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/M06.md`.

#### CF-14 — Aceptar M07: Food Safety, calidad y cumplimiento

**Descripción:** Revisar y completar la evidencia individual de VAL-01.M01-M17.M07; reutilizar pruebas existentes válidas y cerrar cada fila con oráculos del módulo.

**Aceptación:**

- [ ] Cada fila asignada a este módulo tiene caso normal/vacío/error y alcance aplicable, o pendiente individual; ninguna pasa solo por estar enlazada.
- [ ] Ejecutar un recorrido vertical real con persistencia, recuperación e idempotencia aplicables; evidencia existente solo se reutiliza si coincide con el contrato y versión.
- [ ] Si la cobertura restante supera una sesión o cinco archivos, descomponer por recorrido antes de ejecutar; el padre permanece abierto hasta reunir todas las fichas.

**Verificación:** pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium tests/e2e/faltantes-m07.spec.ts; revisar ficha por fila y oráculos SQL; validar trazabilidad.

**Dependencias:** CF-05, CF-06, CF-07, CF-11, CF-12, CF-13. **Tamaño:** S–M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-m07.spec.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/M07.md`.

#### CF-15 — Aceptar M08: Equipos y mantenimiento

**Descripción:** Revisar y completar la evidencia individual de VAL-01.M01-M17.M08; reutilizar pruebas existentes válidas y cerrar cada fila con oráculos del módulo.

**Aceptación:**

- [ ] Cada fila asignada a este módulo tiene caso normal/vacío/error y alcance aplicable, o pendiente individual; ninguna pasa solo por estar enlazada.
- [ ] Ejecutar un recorrido vertical real con persistencia, recuperación e idempotencia aplicables; evidencia existente solo se reutiliza si coincide con el contrato y versión.
- [ ] Si la cobertura restante supera una sesión o cinco archivos, descomponer por recorrido antes de ejecutar; el padre permanece abierto hasta reunir todas las fichas.

**Verificación:** pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium tests/e2e/faltantes-m08.spec.ts; revisar ficha por fila y oráculos SQL; validar trazabilidad.

**Dependencias:** CF-05, CF-06, CF-07, CF-10, CF-12. **Tamaño:** S–M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-m08.spec.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/M08.md`.

#### CF-16 — Aceptar M09: People / Workforce

**Descripción:** Revisar y completar la evidencia individual de VAL-01.M01-M17.M09; reutilizar pruebas existentes válidas y cerrar cada fila con oráculos del módulo.

**Aceptación:**

- [ ] Cada fila asignada a este módulo tiene caso normal/vacío/error y alcance aplicable, o pendiente individual; ninguna pasa solo por estar enlazada.
- [ ] Ejecutar un recorrido vertical real con persistencia, recuperación e idempotencia aplicables; evidencia existente solo se reutiliza si coincide con el contrato y versión.
- [ ] Si la cobertura restante supera una sesión o cinco archivos, descomponer por recorrido antes de ejecutar; el padre permanece abierto hasta reunir todas las fichas.

**Verificación:** pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium tests/e2e/faltantes-m09.spec.ts; revisar ficha por fila y oráculos SQL; validar trazabilidad.

**Dependencias:** CF-05, CF-06, CF-07, CF-08. **Tamaño:** S–M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-m09.spec.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/M09.md`.

#### CF-17 — Aceptar M10: Nómina

**Descripción:** Revisar y completar la evidencia individual de VAL-01.M01-M17.M10; reutilizar pruebas existentes válidas y cerrar cada fila con oráculos del módulo.

**Aceptación:**

- [ ] Cada fila asignada a este módulo tiene caso normal/vacío/error y alcance aplicable, o pendiente individual; ninguna pasa solo por estar enlazada.
- [ ] Ejecutar un recorrido vertical real con persistencia, recuperación e idempotencia aplicables; evidencia existente solo se reutiliza si coincide con el contrato y versión.
- [ ] Si la cobertura restante supera una sesión o cinco archivos, descomponer por recorrido antes de ejecutar; el padre permanece abierto hasta reunir todas las fichas.

**Verificación:** pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium tests/e2e/faltantes-m10.spec.ts; revisar ficha por fila y oráculos SQL; validar trazabilidad.

**Dependencias:** CF-05, CF-06, CF-07, CF-16. **Tamaño:** S–M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-m10.spec.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/M10.md`.

#### CF-18 — Aceptar M11: Catálogo, recetas y food cost

**Descripción:** Revisar y completar la evidencia individual de VAL-01.M01-M17.M11; reutilizar pruebas existentes válidas y cerrar cada fila con oráculos del módulo.

**Aceptación:**

- [ ] Cada fila asignada a este módulo tiene caso normal/vacío/error y alcance aplicable, o pendiente individual; ninguna pasa solo por estar enlazada.
- [ ] Ejecutar un recorrido vertical real con persistencia, recuperación e idempotencia aplicables; evidencia existente solo se reutiliza si coincide con el contrato y versión.
- [ ] Si la cobertura restante supera una sesión o cinco archivos, descomponer por recorrido antes de ejecutar; el padre permanece abierto hasta reunir todas las fichas.

**Verificación:** pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium tests/e2e/faltantes-m11.spec.ts; revisar ficha por fila y oráculos SQL; validar trazabilidad.

**Dependencias:** CF-05, CF-06, CF-07, CF-08. **Tamaño:** S–M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-m11.spec.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/M11.md`.

#### CF-19 — Aceptar M12: Producción de alimentos

**Descripción:** Revisar y completar la evidencia individual de VAL-01.M01-M17.M12; reutilizar pruebas existentes válidas y cerrar cada fila con oráculos del módulo.

**Aceptación:**

- [ ] Cada fila asignada a este módulo tiene caso normal/vacío/error y alcance aplicable, o pendiente individual; ninguna pasa solo por estar enlazada.
- [ ] Ejecutar un recorrido vertical real con persistencia, recuperación e idempotencia aplicables; evidencia existente solo se reutiliza si coincide con el contrato y versión.
- [ ] Si la cobertura restante supera una sesión o cinco archivos, descomponer por recorrido antes de ejecutar; el padre permanece abierto hasta reunir todas las fichas.

**Verificación:** pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium tests/e2e/faltantes-m12.spec.ts; revisar ficha por fila y oráculos SQL; validar trazabilidad.

**Dependencias:** CF-05, CF-06, CF-07, CF-18. **Tamaño:** S–M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-m12.spec.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/M12.md`.

#### CF-20 — Aceptar M13: Inventarios

**Descripción:** Revisar y completar la evidencia individual de VAL-01.M01-M17.M13; reutilizar pruebas existentes válidas y cerrar cada fila con oráculos del módulo.

**Aceptación:**

- [ ] Cada fila asignada a este módulo tiene caso normal/vacío/error y alcance aplicable, o pendiente individual; ninguna pasa solo por estar enlazada.
- [ ] Ejecutar un recorrido vertical real con persistencia, recuperación e idempotencia aplicables; evidencia existente solo se reutiliza si coincide con el contrato y versión.
- [ ] Si la cobertura restante supera una sesión o cinco archivos, descomponer por recorrido antes de ejecutar; el padre permanece abierto hasta reunir todas las fichas.

**Verificación:** pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium tests/e2e/faltantes-m13.spec.ts; revisar ficha por fila y oráculos SQL; validar trazabilidad.

**Dependencias:** CF-05, CF-06, CF-07, CF-18, CF-19. **Tamaño:** S–M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-m13.spec.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/M13.md`.

#### CF-21 — Aceptar M14: Compras y proveedores

**Descripción:** Revisar y completar la evidencia individual de VAL-01.M01-M17.M14; reutilizar pruebas existentes válidas y cerrar cada fila con oráculos del módulo.

**Aceptación:**

- [ ] Cada fila asignada a este módulo tiene caso normal/vacío/error y alcance aplicable, o pendiente individual; ninguna pasa solo por estar enlazada.
- [ ] Ejecutar un recorrido vertical real con persistencia, recuperación e idempotencia aplicables; evidencia existente solo se reutiliza si coincide con el contrato y versión.
- [ ] Si la cobertura restante supera una sesión o cinco archivos, descomponer por recorrido antes de ejecutar; el padre permanece abierto hasta reunir todas las fichas.

**Verificación:** pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium tests/e2e/faltantes-m14.spec.ts; revisar ficha por fila y oráculos SQL; validar trazabilidad.

**Dependencias:** CF-05, CF-06, CF-07, CF-18. **Tamaño:** S–M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-m14.spec.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/M14.md`.

#### CF-22 — Aceptar M15: Recepción de mercancía

**Descripción:** Revisar y completar la evidencia individual de VAL-01.M01-M17.M15; reutilizar pruebas existentes válidas y cerrar cada fila con oráculos del módulo.

**Aceptación:**

- [ ] Cada fila asignada a este módulo tiene caso normal/vacío/error y alcance aplicable, o pendiente individual; ninguna pasa solo por estar enlazada.
- [ ] Ejecutar un recorrido vertical real con persistencia, recuperación e idempotencia aplicables; evidencia existente solo se reutiliza si coincide con el contrato y versión.
- [ ] Si la cobertura restante supera una sesión o cinco archivos, descomponer por recorrido antes de ejecutar; el padre permanece abierto hasta reunir todas las fichas.

**Verificación:** pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium tests/e2e/faltantes-m15.spec.ts; revisar ficha por fila y oráculos SQL; validar trazabilidad.

**Dependencias:** CF-05, CF-06, CF-07, CF-20, CF-21. **Tamaño:** S–M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-m15.spec.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/M15.md`.

#### CF-23 — Aceptar M16: Administración y cuentas por pagar

**Descripción:** Revisar y completar la evidencia individual de VAL-01.M01-M17.M16; reutilizar pruebas existentes válidas y cerrar cada fila con oráculos del módulo.

**Aceptación:**

- [ ] Cada fila asignada a este módulo tiene caso normal/vacío/error y alcance aplicable, o pendiente individual; ninguna pasa solo por estar enlazada.
- [ ] Ejecutar un recorrido vertical real con persistencia, recuperación e idempotencia aplicables; evidencia existente solo se reutiliza si coincide con el contrato y versión.
- [ ] Si la cobertura restante supera una sesión o cinco archivos, descomponer por recorrido antes de ejecutar; el padre permanece abierto hasta reunir todas las fichas.

**Verificación:** pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium tests/e2e/faltantes-m16.spec.ts; revisar ficha por fila y oráculos SQL; validar trazabilidad.

**Dependencias:** CF-05, CF-06, CF-07, CF-21, CF-22. **Tamaño:** S–M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-m16.spec.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/M16.md`.

#### CF-24 — Aceptar M17: Finanzas, tesorería y control económico

**Descripción:** Revisar y completar la evidencia individual de VAL-01.M01-M17.M17; reutilizar pruebas existentes válidas y cerrar cada fila con oráculos del módulo.

**Aceptación:**

- [ ] Cada fila asignada a este módulo tiene caso normal/vacío/error y alcance aplicable, o pendiente individual; ninguna pasa solo por estar enlazada.
- [ ] Ejecutar un recorrido vertical real con persistencia, recuperación e idempotencia aplicables; evidencia existente solo se reutiliza si coincide con el contrato y versión.
- [ ] Si la cobertura restante supera una sesión o cinco archivos, descomponer por recorrido antes de ejecutar; el padre permanece abierto hasta reunir todas las fichas.

**Verificación:** pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium tests/e2e/faltantes-m17.spec.ts; revisar ficha por fila y oráculos SQL; validar trazabilidad.

**Dependencias:** CF-05, CF-06, CF-07, CF-17, CF-20, CF-23. **Tamaño:** S–M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-m17.spec.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/M17.md`.

#### CF-25 — Aceptar C1: Temperatura incorrecta

**Descripción:** Sustituir la suficiencia atribuida a INSERT/UPDATE directos por un recorrido integrado del caso 05.C1. SQL directo se reserva para fixtures y oráculos.

**Aceptación:**

- [ ] Disparador operativo real crea la excepción correcta una sola vez y conserva sujeto, empresa y responsable.
- [ ] Resolución por actor autorizado exige evidencia y auditoría; rechaza acción cruzada o transición inválida.
- [ ] Repetición, concurrencia o caída/reintento no duplican efectos; verificación posterior confirma recuperación por el servicio real.

**Verificación:** pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium tests/e2e/faltantes-c1.spec.ts; PostgreSQL nativo para carrera si aplica.

**Dependencias:** CF-12, CF-14. **Tamaño:** M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-c1.spec.ts`; `tests/integration/faltantes-c1-db.test.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/C1.md`.

#### CF-26 — Aceptar C2: Merma alta

**Descripción:** Sustituir la suficiencia atribuida a INSERT/UPDATE directos por un recorrido integrado del caso 05.C2. SQL directo se reserva para fixtures y oráculos.

**Aceptación:**

- [ ] Disparador operativo real crea la excepción correcta una sola vez y conserva sujeto, empresa y responsable.
- [ ] Resolución por actor autorizado exige evidencia y auditoría; rechaza acción cruzada o transición inválida.
- [ ] Repetición, concurrencia o caída/reintento no duplican efectos; verificación posterior confirma recuperación por el servicio real.

**Verificación:** pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium tests/e2e/faltantes-c2.spec.ts; PostgreSQL nativo para carrera si aplica.

**Dependencias:** CF-12, CF-20. **Tamaño:** M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-c2.spec.ts`; `tests/integration/faltantes-c2-db.test.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/C2.md`.

#### CF-27 — Aceptar C3: Factura con diferencia

**Descripción:** Sustituir la suficiencia atribuida a INSERT/UPDATE directos por un recorrido integrado del caso 05.C3. SQL directo se reserva para fixtures y oráculos.

**Aceptación:**

- [ ] Disparador operativo real crea la excepción correcta una sola vez y conserva sujeto, empresa y responsable.
- [ ] Resolución por actor autorizado exige evidencia y auditoría; rechaza acción cruzada o transición inválida.
- [ ] Repetición, concurrencia o caída/reintento no duplican efectos; verificación posterior confirma recuperación por el servicio real.

**Verificación:** pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium tests/e2e/faltantes-c3.spec.ts; PostgreSQL nativo para carrera si aplica.

**Dependencias:** CF-12, CF-21, CF-23. **Tamaño:** M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-c3.spec.ts`; `tests/integration/faltantes-c3-db.test.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/C3.md`.

#### CF-28 — Aceptar C4: Gasto fuera de presupuesto

**Descripción:** Sustituir la suficiencia atribuida a INSERT/UPDATE directos por un recorrido integrado del caso 05.C4. SQL directo se reserva para fixtures y oráculos.

**Aceptación:**

- [ ] Disparador operativo real crea la excepción correcta una sola vez y conserva sujeto, empresa y responsable.
- [ ] Resolución por actor autorizado exige evidencia y auditoría; rechaza acción cruzada o transición inválida.
- [ ] Repetición, concurrencia o caída/reintento no duplican efectos; verificación posterior confirma recuperación por el servicio real.

**Verificación:** pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium tests/e2e/faltantes-c4.spec.ts; PostgreSQL nativo para carrera si aplica.

**Dependencias:** CF-12, CF-23, CF-24. **Tamaño:** M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-c4.spec.ts`; `tests/integration/faltantes-c4-db.test.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/C4.md`.

#### CF-29 — Aceptar C5: Falta de empleado

**Descripción:** Sustituir la suficiencia atribuida a INSERT/UPDATE directos por un recorrido integrado del caso 05.C5. SQL directo se reserva para fixtures y oráculos.

**Aceptación:**

- [ ] Disparador operativo real crea la excepción correcta una sola vez y conserva sujeto, empresa y responsable.
- [ ] Resolución por actor autorizado exige evidencia y auditoría; rechaza acción cruzada o transición inválida.
- [ ] Repetición, concurrencia o caída/reintento no duplican efectos; verificación posterior confirma recuperación por el servicio real.

**Verificación:** pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium tests/e2e/faltantes-c5.spec.ts; PostgreSQL nativo para carrera si aplica.

**Dependencias:** CF-12, CF-16, CF-17. **Tamaño:** M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-c5.spec.ts`; `tests/integration/faltantes-c5-db.test.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/C5.md`.

#### CF-30 — Aceptar C6: Equipo averiado

**Descripción:** Sustituir la suficiencia atribuida a INSERT/UPDATE directos por un recorrido integrado del caso 05.C6. SQL directo se reserva para fixtures y oráculos.

**Aceptación:**

- [ ] Disparador operativo real crea la excepción correcta una sola vez y conserva sujeto, empresa y responsable.
- [ ] Resolución por actor autorizado exige evidencia y auditoría; rechaza acción cruzada o transición inválida.
- [ ] Repetición, concurrencia o caída/reintento no duplican efectos; verificación posterior confirma recuperación por el servicio real.

**Verificación:** pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium tests/e2e/faltantes-c6.spec.ts; PostgreSQL nativo para carrera si aplica.

**Dependencias:** CF-12, CF-15. **Tamaño:** M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-c6.spec.ts`; `tests/integration/faltantes-c6-db.test.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/C6.md`.

#### CF-31 — Aceptar C7: Pago sin conciliar

**Descripción:** Sustituir la suficiencia atribuida a INSERT/UPDATE directos por un recorrido integrado del caso 05.C7. SQL directo se reserva para fixtures y oráculos.

**Aceptación:**

- [ ] Disparador operativo real crea la excepción correcta una sola vez y conserva sujeto, empresa y responsable.
- [ ] Resolución por actor autorizado exige evidencia y auditoría; rechaza acción cruzada o transición inválida.
- [ ] Repetición, concurrencia o caída/reintento no duplican efectos; verificación posterior confirma recuperación por el servicio real.

**Verificación:** pnpm.cmd exec playwright test --config playwright.faltantes.config.ts --project chromium tests/e2e/faltantes-c7.spec.ts; PostgreSQL nativo para carrera si aplica.

**Dependencias:** CF-12, CF-23, CF-24. **Tamaño:** M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-c7.spec.ts`; `tests/integration/faltantes-c7-db.test.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/C7.md`.

#### CF-32 — Aceptar paneles operativos

**Descripción:** Repetir las acciones de los seis paneles operativos de Puerta 6 contra Next y APIs reales, aprovechando la prueba controlada como regresión de UI.

**Aceptación:**

- [ ] Captura, recarga y persistencia de cada panel verificadas en su contexto autorizado.
- [ ] Estados vacío/error y permisos comprobados; ninguna API interna se sustituye por route.fulfill.
- [ ] Ficha enumera qué paneles cubre cada caso; subdividir antes de ejecutar si supera una sesión.

**Verificación:** Suite dedicada tests/e2e/faltantes-paneles-operacion.spec.ts en playwright.faltantes.config.ts, proyecto chromium.

**Dependencias:** CF-13, CF-14, CF-15. **Tamaño:** M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-paneles-operacion.spec.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/paneles-operacion.md`.

#### CF-33 — Aceptar paneles financieros

**Descripción:** Repetir los cinco paneles financieros de Puerta 7 contra servicios persistentes reales.

**Aceptación:**

- [ ] Centros de costo, P&L congelado, indicadores, pagos e importaciones conservan coherencia UI/API/DB.
- [ ] Probar error recuperable, rechazo por permiso y recarga sin pérdida o duplicación.
- [ ] Reutilizar fichas M16/M17; solo completar huecos y dividir antes de ejecutar si excede una sesión.

**Verificación:** Suite dedicada tests/e2e/faltantes-paneles-finanzas.spec.ts en playwright.faltantes.config.ts, proyecto chromium.

**Dependencias:** CF-23, CF-24. **Tamaño:** M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-paneles-finanzas.spec.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/paneles-finanzas.md`.

#### CF-34 — Aceptar la cadena de canales

**Descripción:** Seguir corte → mix → settlement → depósito con identidades persistidas en vez de una evaluación pura aislada.

**Aceptación:**

- [ ] Trazar identidad, fecha, bruto/comisión/neto y cuenta destino entre etapas; diferencia y ambigüedad permanecen visibles.
- [ ] Importar/repetir/corregir/anular no duplica ventas, ingreso ni conciliación.
- [ ] Documentar por fuente qué archivo real o sintético se utilizó; sin muestra real queda pendiente externo explícito.

**Verificación:** tests/e2e/faltantes-canales.spec.ts contra Next real y consulta SQL de saldos/vínculos; validar filas de VAL-01.transversal.canales.

**Dependencias:** CF-24, CF-33. **Tamaño:** M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/e2e/faltantes-canales.spec.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/canales.md`.

#### CF-35 — Validar un archivo bancario real

**Descripción:** Contrastar BAN-01 con un archivo anonimizado del banco/layout usado en el piloto.

**Aceptación:**

- [ ] Archivo autorizado y anonimizado conserva layout, hash y procedencia sin datos sensibles en repositorio.
- [ ] Fechas, signos, importes y errores por fila contrastados con un oráculo; reimportar no duplica.
- [ ] Falta de muestra queda como bloqueo de esta tarea; no inventar compatibilidad con todos los bancos.

**Verificación:** Prueba focal del parser con fixture sanitizada y recorrido integrado importar → repetir → revisar errores.

**Dependencias:** CF-24. **Tamaño:** M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/fixtures/bank/piloto-anonimizado.csv`; `tests/integration/faltantes-bank-layout.test.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/banco.md`.

#### CF-36 — Validar FiscalAPI remoto

**Descripción:** Ejecutar timbrado sobre un snapshot aprobado contra el sandbox remoto del proveedor usando la integración existente.

**Aceptación:**

- [ ] Confirmar sandbox y credenciales disponibles sin exponerlas; bloquear destino productivo en la prueba.
- [ ] Guardar solicitud saneada, respuesta, UUID/estado y vínculo con snapshot; probar rechazo y reintento sin doble timbrado.
- [ ] Sin acceso al sandbox, conservar pendiente externo; pruebas con stampFn inyectada no lo sustituyen.

**Verificación:** Recorrido focal de /api/finance/fiscal/timbrar-nomina con HTTP remoto real y lectura SQL; usar proveedor de prueba.

**Dependencias:** CF-17. **Tamaño:** M; máximo cinco archivos por unidad.

**Archivos probables:** `tests/integration/faltantes-fiscalapi-sandbox.test.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/fiscalapi.md`.

#### CF-37 — Definir la carga representativa

**Descripción:** Fijar antes de medir la mezcla de operaciones y umbrales para 3/8/15 sucursales.

**Aceptación:**

- [ ] Definir dataset, usuarios concurrentes, duración, calentamiento y combinación lectura/escritura por escala.
- [ ] Acordar p95, tasa de error, throughput e invariantes; sin umbrales aprobados no se declara rendimiento aceptado.
- [ ] Separar datos sintéticos del piloto y fijar entorno, limpieza y repetibilidad.

**Verificación:** Revisión del protocolo contra operaciones habilitadas y criterios VAL-02; umbrales explícitos y medibles.

**Dependencias:** CF-02, CF-04. **Tamaño:** S; máximo cinco archivos por unidad.

**Archivos probables:** `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/carga-protocolo.md`.

#### CF-38 — Ejecutar la carga integrada

**Descripción:** Medir operaciones concurrentes sobre Next y el runtime restringido en cada escala definida.

**Aceptación:**

- [ ] Ejecutar 3/8/15 sucursales con el protocolo CF-37; conservar métricas crudas y entorno.
- [ ] Oráculos posteriores verifican aislamiento, conteos y ausencia de duplicaciones durante errores/reintentos.
- [ ] Cualquier incumplimiento abre corrección focal; repetir solo escenarios afectados tras corregir.

**Verificación:** Runner de carga a concretar en CF-37; reporte p95/errores/throughput por escala y verificación SQL posterior.

**Dependencias:** CF-32, CF-33, CF-34, CF-37. **Tamaño:** M; máximo cinco archivos por unidad.

**Archivos probables:** `scripts/faltantes-load.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/carga-results.json`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/carga.md`.

#### CF-39 — Ensayar restauración de rama

**Descripción:** Restaurar una copia aislada desde un respaldo o punto temporal real de Neon.

**Aceptación:**

- [ ] Registrar origen, punto de recuperación y destino independiente con datos de control previos y posteriores.
- [ ] Arrancar la app contra la restauración y comparar integridad, relaciones, auditoría y permisos con el punto esperado.
- [ ] Medir RPO/RTO respecto al objetivo acordado y documentar limpieza; SAVEPOINT no acredita esta tarea.

**Verificación:** Restauración real a rama aislada y smoke autenticado; acta con IDs saneados, tiempos y oráculos.

**Dependencias:** CF-03, CF-04. **Tamaño:** M; máximo cinco archivos por unidad.

**Archivos probables:** `scripts/faltantes-restore-verify.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/restauracion.md`.

#### CF-40 — Preparar la habilitación operativa

**Descripción:** Construir el paquete revisable para usar en el entorno destino el build y las credenciales runtime verificadas.

**Aceptación:**

- [ ] Preflight de solo lectura compara versión desplegada, migraciones reales, runtime y flags con el manifiesto aprobado.
- [ ] Entregar cambios mínimos, respaldo, reversión de configuración y smoke posterior; no reaplicar 0156–0182 ni 0185–0187 por asumir pendientes.
- [ ] Si se requiere cambio externo, ejecutarlo únicamente con autorización aplicable al paquete concreto; si ya coincide, documentar no-op.

**Verificación:** Build final con pnpm.cmd run build; pnpm.cmd exec tsc --noEmit; lint focal; preflight y smoke del paquete real.

**Dependencias:** CF-38, CF-39. **Tamaño:** S; máximo cinco archivos por unidad.

**Archivos probables:** `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/habilitacion.md`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/manifiesto.json`.

#### CF-41 — Realizar el piloto humano

**Descripción:** Ejecutar con responsables reales los recorridos habilitados y recoger incidencias y aceptación funcional.

**Aceptación:**

- [ ] Identificar cliente, unidades disponibles, responsables, fechas y capacidades habilitadas; no suponer ocho sucursales reales.
- [ ] Medir captura/revisión, atrasos, errores y diferencias; incidencia reproducible abre tarea y responsable.
- [ ] Acta distingue aceptado, rechazado y fuera de alcance; excepciones externas requieren exclusión explícita de la capacidad, no cierre ficticio.

**Verificación:** Sesiones humanas con evidencia saneada y oráculos de resultados; contraste con QSR-39/40 para evitar doble aceptación.

**Dependencias:** CF-40, CF-08, CF-09, CF-10, CF-11, CF-12, CF-13, CF-14, CF-15, CF-16, CF-17, CF-18, CF-19, CF-20, CF-21, CF-22, CF-23, CF-24, CF-25, CF-26, CF-27, CF-28, CF-29, CF-30, CF-31, CF-35, CF-36. **Tamaño:** S; máximo cinco archivos por unidad.

**Archivos probables:** `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/piloto.md`.

#### CF-42 — Reconciliar el cierre final

**Descripción:** Sincronizar las 239 filas y las declaraciones de cierre usando únicamente evidencia acreditada.

**Aceptación:**

- [ ] Cada fila queda aceptada con evidencia suficiente o pendiente explícito, incluidos módulos 18–20; no convertir todos los estados en Aceptado automáticamente.
- [ ] Checklist, mapa y matriz coinciden en conteos, entorno y alcance; no hay ciclos, huérfanos ni pendientes externos contados como completos.
- [ ] Publicar acta final con límites reales, correcciones abiertas y trabajo QSR reutilizado; puerta global solo cierra si cumple su contrato.

**Verificación:** pnpm.cmd exec tsx scripts/validate-faltantes.ts; pnpm.cmd test:unit tests/unit/faltantes-traceability.test.ts; revisión cruzada del acta.

**Dependencias:** CF-41. **Tamaño:** M; máximo cinco archivos por unidad.

**Archivos probables:** `tasks/todo-implementacion-faltantes.md`; `tasks/mapa-implementacion-faltantes.json`; `docs/matriz-cumplimiento-sistema-2026-11-11.csv`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/cierre.md`.

### Desglose CF-05 — Separación funcional solicitada por el usuario

Requisito confirmado durante CF-02: finanzas, compras y RH tienen permisos distintos. CF-05 depende también de todos estos hijos; CF-04 permanece independiente de ellos para evitar un ciclo. Son unidades de hasta cinco archivos; las rutas adicionales se subdividen antes de implementar.

#### CF-05.a — Especificar permisos por función

**Descripción:** Enumerar recursos/acciones por finanzas, compras y RH a partir de los requisitos existentes; explicitar facultades comunes y exclusivas.

**Aceptación:**

- [ ] La matriz define al menos una operación permitida propia y una denegación cruzada por perfil, con alcance de empresa/sucursal y reglas de aprobación.
- [ ] No se asume que heredar ADMIN satisface el contrato; permisos sin definición permanecen denegados.

**Verificación:** prueba focal indicada, casos de denegación y oráculo de efectos. Si cambia aplicación, ejecutar lint, tipos y build en el checkpoint estable.

**Dependencias:** CF-02. **Tamaño:** S/M; máximo cinco archivos por unidad. Archivos adicionales concretos de autorización/API/UI se fijan antes de abrir el incremento.

**Archivos probables:** `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/perfiles-politica.md`; `tests/unit/security/functional-profiles-policy.test.ts`.

#### CF-05.b — Aplicar el perfil persistido en autorización

**Descripción:** Elegir la representación mínima compatible con la arquitectura existente y aplicar la política en el punto de autorización común.

**Aceptación:**

- [ ] El servidor carga el perfil desde una identidad persistida autorizada; no acepta elevación por payload, cookie manipulada o cabecera del cliente.
- [ ] Perfil ausente/inválido no obtiene ADMIN como fallback; no cambia facultades de OWNER/operaciones sin criterio explícito.

**Verificación:** prueba focal indicada, casos de denegación y oráculo de efectos. Si cambia aplicación, ejecutar lint, tipos y build en el checkpoint estable.

**Dependencias:** CF-03, CF-05.a. **Tamaño:** S/M; máximo cinco archivos por unidad. Archivos adicionales concretos de autorización/API/UI se fijan antes de abrir el incremento.

**Archivos probables:** `lib/permissions.ts`; `tests/unit/security/functional-profiles-enforcement.test.ts`.

#### CF-05.c — Cerrar el recorrido financiero

**Descripción:** Entregar un recorrido financiero completo con el perfil finanzas y denegaciones para compras/RH.

**Aceptación:**

- [ ] UI/API/persistencia de la acción elegida pasan con finanzas y rechazan compras/RH sin efectos ni fuga de datos.
- [ ] Revisar read/write y sucursales/empresa; cada endpoint adicional pendiente se materializa antes de extender la unidad.

**Verificación:** prueba focal indicada, casos de denegación y oráculo de efectos. Si cambia aplicación, ejecutar lint, tipos y build en el checkpoint estable.

**Dependencias:** CF-04, CF-05.b. **Tamaño:** S/M; máximo cinco archivos por unidad. Archivos adicionales concretos de autorización/API/UI se fijan antes de abrir el incremento.

**Archivos probables:** `tests/e2e/faltantes-finanzas-profile.spec.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/perfil-finanzas.md`.

#### CF-05.d — Cerrar el recorrido de compras

**Descripción:** Entregar un recorrido completo de compra con sus límites de autoridad.

**Aceptación:**

- [ ] Compras completa la acción autorizada; finanzas/RH no adquieren capacidades de compra fuera de la matriz CF-05.a.
- [ ] Crear/aprobar/pagar son capacidades separadas; denegación cruzada no produce documentos ni movimientos.

**Verificación:** prueba focal indicada, casos de denegación y oráculo de efectos. Si cambia aplicación, ejecutar lint, tipos y build en el checkpoint estable.

**Dependencias:** CF-04, CF-05.b. **Tamaño:** S/M; máximo cinco archivos por unidad. Archivos adicionales concretos de autorización/API/UI se fijan antes de abrir el incremento.

**Archivos probables:** `tests/e2e/faltantes-compras-profile.spec.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/perfil-compras.md`.

#### CF-05.e — Cerrar el recorrido de RH

**Descripción:** Entregar un recorrido completo de personal/nómina con perfil RH y redacción de datos para otras funciones.

**Aceptación:**

- [ ] RH completa su acción permitida; compras/finanzas reciben la denegación o DTO restringido que establece la matriz.
- [ ] Autoservicio propio permanece separado del acceso administrativo; comprobar ausencia de salarios/datos personales donde corresponda.

**Verificación:** prueba focal indicada, casos de denegación y oráculo de efectos. Si cambia aplicación, ejecutar lint, tipos y build en el checkpoint estable.

**Dependencias:** CF-04, CF-05.b. **Tamaño:** S/M; máximo cinco archivos por unidad. Archivos adicionales concretos de autorización/API/UI se fijan antes de abrir el incremento.

**Archivos probables:** `tests/e2e/faltantes-rh-profile.spec.ts`; `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/perfil-rh.md`.

#### CF-05.f — Alinear navegación por función

**Descripción:** Hacer coincidir sidebar, rutas y controles con capacidades del servidor para los tres perfiles.

**Aceptación:**

- [ ] Cada perfil ve sus acciones permitidas y no ve las exclusivas de las otras funciones; URL directa sigue protegida en servidor.
- [ ] Navegación y CTAs se comprueban autenticados en escritorio y móvil sin introducir una segunda política independiente.

**Verificación:** prueba focal indicada, casos de denegación y oráculo de efectos. Si cambia aplicación, ejecutar lint, tipos y build en el checkpoint estable.

**Dependencias:** CF-05.c, CF-05.d, CF-05.e. **Tamaño:** S/M; máximo cinco archivos por unidad. Archivos adicionales concretos de autorización/API/UI se fijan antes de abrir el incremento.

**Archivos probables:** `lib/rbac/permissions.ts`; `tests/e2e/faltantes-functional-navigation.spec.ts`.

#### CF-05.g — Completar la cobertura de rutas funcionales

**Descripción:** Inventariar rutas y acciones sensibles restantes antes de aceptar globalmente los tres perfiles.

**Aceptación:**

- [ ] Cada entrada financiera/compras/RH del inventario tiene prueba positiva/negativa, actor persistido y alcance; sin rutas heredando ADMIN accidentalmente.
- [ ] Si restan más de cinco archivos o una sesión, añadir hijos por endpoint/recorrido y mantener este agregador abierto; no cerrar por tres recorridos representativos.

**Verificación:** prueba focal indicada, casos de denegación y oráculo de efectos. Si cambia aplicación, ejecutar lint, tipos y build en el checkpoint estable.

**Dependencias:** CF-05.f. **Tamaño:** S/M; máximo cinco archivos por unidad. Archivos adicionales concretos de autorización/API/UI se fijan antes de abrir el incremento.

**Archivos probables:** `tasks/evidencia/2026-12-01/CIERRE-FALTANTES/perfiles-cobertura.md`; `tests/unit/security/functional-route-coverage.test.ts`.

Checkpoint tras CF-05.a/b/c: contrato, identidad y primer recorrido; tras CF-05.d/e/f: los tres recorridos y navegación. CF-05.g comprueba cobertura completa antes de aceptar el padre; cada tres hijos nuevos requieren su checkpoint.


### Riesgos y dependencias externas

| Riesgo | Impacto | Tratamiento |
|---|---|---|
| Evidencia antigua no representa el runtime actual | Alto | CF-01/03 comparan versión y permisos efectivos; no repetir migraciones aplicadas |
| Aceptaciones generales con pruebas parciales | Alto | CF-02 y fichas por fila; subdividir cobertura extensa antes de ejecutar |
| Perfiles funcionales comparten rol amplio | Alto si contradice política | Confirmar contrato en CF-02 y demostrar permisos positivos/negativos |
| Carga no representativa o restore aparente | Alto | Protocolo previo y restore real en rama aislada |
| Suites mutan fixtures compartidas | Medio | Config dedicada, datos identificados y limpieza; ejecución serial por defecto |
| Faltan CSV real, sandbox, responsable o unidades piloto | Alto para esas tareas | Mantener CF-35/36/41 pendientes; avanzar tareas independientes |
| QSR pendiente altera los recorridos habilitados | Alto | Reutilizar su evidencia y exigir cierre de P0/P1 antes del piloto |

### Decisiones que se resuelven en ejecución

- CF-02: política funcional esperada para finanzas/compras/RH con ADMIN y cobertura exacta de requisitos 18–20.
- CF-03/40: rol/configuración efectiva del destino; cualquier intervención se prepara después del diagnóstico.
- CF-35/36: disponibilidad del archivo anonimizado y acceso al sandbox FiscalAPI.
- CF-37/39: objetivos p95/errores/throughput y RPO/RTO aprobados antes de medir.
- CF-41: responsables, calendario, unidades reales y exclusiones expresas del piloto.

La referencia opcional `references/definition-of-done.md` del skill no está presente en su directorio local ni apareció en la búsqueda realizada. Se usan como barra explícita los criterios anteriores y los del plan base; no se infiere una aprobación inexistente.

### Salida

- [ ] Todas las fichas tienen criterio, verificación, dependencia y alcance S/M; los desgloses adicionales están materializados antes de ejecución.
- [x] El usuario autorizó iniciar este plan al invocar `incremental-implementation` después de su entrega.
- [ ] Las 239 filas terminan con evidencia suficiente o pendientes explícitos coherentes en mapa/matriz/checklist.
- [ ] El acta diferencia cierre documental, aislado, operativo y capacidades excluidas.
