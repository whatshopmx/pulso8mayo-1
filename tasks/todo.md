# TODO: Cierre de Brechas RBAC, Alcance por Sucursal y Vistas por Rol

> Checklist nuevo 2026-12-01: [Corrección de seed y funcionamiento observado](todo-auditoria-seed-2026-12-01.md), SA-00–SA-21 pendientes. [Plan detallado](../plans/2026-12-01-correccion-seed-y-funcionamiento.md). No sustituye las tareas existentes.

> Checklist adicional 2026-12-01: [Cierre verificable de faltantes](#cierre-verificable-de-faltantes--2026-12-01), CF-01–CF-42 pendientes.

> Seguimiento nuevo: [Corrección integral QSR](#corrección-integral-qsr--2026-11-30), 40 tareas adicionales con IDs propios y trazabilidad a los 14 hallazgos.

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


---

## Corrección integral QSR — 2026-11-30

Plan detallado: [extensión QSR](plan.md#extensión-vigente-corrección-integral-para-piloto-qsr--2026-11-30). Estado: **ejecución incremental iniciada**. Preserva las Tasks 14–15 pendientes; no se reinician ni se dan por cumplidas.

El orden y las dependencias de cada QSR son parte del criterio de cierre. Completar contención no cierra el defecto; una capacidad deshabilitada conserva su tarea abierta. Registrar commit, tests y evidencia por tarea. QSR-39 reutiliza/amplía la Task 15 anterior.

- [ ] **QSR-01 (M)** — [Trasladar las seis reproducciones a pruebas permanentes](plan.md#qsr-01) · hallazgo P2-14 · depende de ninguna.
  - Progreso: los seis defectos tienen regresiones permanentes con su arreglo: UUID fiscal (QSR-12), lote/caducidad/costo (QSR-04/08/09), dueño sin sucursal (P1-03), lectura interna de transferencias (P1-04), audiencia de comunicaciones (QSR-16) y corte multifecha (QSR-19). Sigue abierta la verificación transversal pendiente, incluida concurrencia/rol runtime de transferencias en PostgreSQL aislado; no confundir pruebas locales con habilitación del piloto.

- [x] **QSR-02 (S)** — [Reparar los fixtures de programación de pagos](plan.md#qsr-02) · hallazgo P2-14 · depende de QSR-01.
  - Verificado: los tres `TypeError` venían del simulador, no del servicio — su `for("update")` devolvía una promesa y rompía la cadena `.for("update").limit(1)` que Drizzle sí soporta (`for()` devuelve el mismo builder). El fixture ahora es encadenable y awaitable a la vez. `lib/services/treasury-service.ts` quedó **sin cambios**: se revirtió el reordenamiento exploratorio para no mover código de pago sin motivo.
  - El listado vacío de facturas se explicaba por dos atajos del simulador: no evaluaba `is null` ni el anti-join `not exists (... operating_expenses ...)` de `isStandalonePurchaseInvoice`, y el caso de prueba no declaraba `destination`. Ahora el fixture evalúa `IS NULL`/`IS NOT NULL` y la subconsulta correlacionada (cualquier otra subconsulta sigue rechazándose), y la fila declara `destination: INVENTORY_PURCHASE` — la regla de pertenencia del servicio no se relajó.
  - Pruebas: `tests/unit/finance/payment-scheduling.test.ts` 52/52, incluidos contraparte ajena, cuenta ajena, obligación libre, obligación retenida y los dos rollbacks (fallo al actualizar total y falta de permiso).

- [x] **QSR-03 (S)** — [Alinear el contrato del desglose de comisiones](plan.md#qsr-03) · hallazgo P2-14 · depende de QSR-01.
  - Verificado: el desajuste era una expectativa vieja del test, no el servicio. `pnl-derived-detail-service.ts` ya publica el contrato FIN-06.a (procedencia, base, tarifa, IVA, partes medida/reportada/conciliada/estimada y etiquetas); el test comparaba con `toEqual` contra la forma anterior y el mock no declaraba esos campos.
  - La expectativa ahora es de negocio: `toMatchObject` sobre cada componente más dos invariantes explícitas — `measuredCents + estimatedCents + reportedCents + reconciledCents === cents` y `reconciliationStatus !== "CONFIRMED"` para una tarifa aplicada — y `sum(components) === totalCents`. La cobertura cambiada sigue rechazándose con 409 (`rejects changed commission coverage even when the amount is unchanged`).
  - Extra de la misma suite: `tests/unit/finance/expense-transaction-db.test.ts` fallaba con `relation "folio_counters" does not exist` porque el harness no creaba la tabla ni el índice único de 0183 que usa `nextFolio`. Se agregó la tabla y `folio_counters_unique`; 6/6 verdes.
  - Suites `tests/unit/finance`: 48 archivos / 527 pruebas verdes; ESLint sin errores. No cambió código de producción en QSR-02/03.

- [x] **QSR-04 (M)** — [Controlar la habilitación de transferencias afectadas](plan.md#qsr-04) · hallazgo P0-01 · depende de QSR-01 (fixture de contención entregado con el arreglo).
  - Verificado: `lib/inventory/transfer-capability.ts` cierra `ship`/`receive` por defecto (`PULSO_INVENTORY_TRANSFER_TRACEABILITY` sólo habilita con `1`/`true`); guarda en `InventoryService.shipTransfer`/`receiveTransfer` (antes de abrir transacción) y en `PATCH /api/inventory/transfers/[id]` (503 con `code` accionable antes de leer la transferencia). `GET /api/inventory/transfers` publica `capabilities` y la pantalla muestra el motivo y deshabilita «Enviar»/«Confirmar recepción» (fail-closed si la API no lo informa).
  - Lectura, creación, aprobación y rechazo siguen disponibles; nada se marca como enviado/recibido sin respuesta correcta del servidor. La capacidad sólo se habilitará al cerrar QSR-08/09.
  - Pruebas: `tests/unit/qsr/transfer-containment.test.ts` (9), `tests/unit/qsr/transfer-service-containment.test.ts` (14), suite de inventario/qsr 34 archivos 389 passed, `tests/e2e/transfers-scope.spec.ts` 6/6 (incluye caso nuevo de indisponibilidad), `tsc --noEmit` (6 GB) y ESLint sin errores. Commit local `76fbedc`.

- [x] **QSR-05 (M)** — [Separar el buzón de prueba de la sincronización productiva](plan.md#qsr-05) · hallazgo P0-02 · depende de QSR-01 (fixtures portados por incremento).
  - Verificado: 11/11 pruebas del endpoint, ESLint y build de producción con chequeo TypeScript; `NODE_OPTIONS=--max-old-space-size=6144` y acceso de red para fuentes.
  - El receptor global sólo se admite para sandbox local explícito y empresa de pruebas configurada; producción queda bloqueada. No se habilitó el buzón productivo ni se reparó historial (QSR-13–15 pendientes; QSR-12 entregado aparte).
  - Evidencia local: `.tmp/qsr-05-red.log`, `.tmp/qsr-05-green.log`, `.tmp/qsr-05-build-6gb.log`. Las cinco fallas financieras de la auditoría siguen asignadas a QSR-02/03; no se declara toda la suite verde.

- [x] **QSR-06 (S)** — [Diagnosticar registros históricos afectados](plan.md#qsr-06) · hallazgo P0-01 / P0-02 / P1-06 · depende de QSR-04, QSR-05.
  - Verificado: `scripts/audits/qsr-data-diagnosis.ts` con tres consultas de sólo lectura (transferencias por lote, CFDI con referencia ajena, cortes multifecha) y clasificación `RECONSTRUIBLE` / `AMBIGUO` / `SIN_EVIDENCIA` con motivos. Corre en transacción `REPEATABLE READ READ ONLY` y termina con `ROLLBACK`; no imprime metadata cruda ni PII y exige `--company=<uuid>` (opcional `--limit`).
  - No adivina: un lote de origen inexistente o un archivo de corte ausente se reportan como `SIN_EVIDENCIA`; una referencia fiscal ajena con proveedor propio del mismo RFC queda `AMBIGUO` (confirmación humana, nunca reasignación automática).
  - Pruebas: `tests/unit/qsr/data-diagnosis.test.ts` (13) sobre SQL real en PGlite — detección, alcance por empresa, clasificación, resumen y comprobación de que las filas quedan iguales. `tsc --noEmit` (6 GB) y ESLint sin errores.
  - Nota: al validar los argumentos se ejecutó una vez contra `DATABASE_URL` del `.env`; la transacción es de sólo lectura y terminó en `ROLLBACK`, así que no hubo escritura. El dry-run formal sigue pendiente sobre la base aislada con el paquete de datos reales.

- [x] **QSR-07 (M)** — [Unificar cantidades decimales en transferencias](plan.md#qsr-07) · hallazgo P1-07 · depende de QSR-04.
  - Verificado: `inventory_transfer_items.{requested,approved,shipped,received}_quantity` pasan de `integer` a `numeric(12,4)` en `lib/db/schema.ts` y `drizzle/0185_inv06_transfer_quantities_decimal.sql` (journal idx 185). Migración ampliante (`::numeric`), sin pérdida de enteros, con CHECK de no negatividad en las cuatro columnas.
  - Contrato único en `lib/inventory/transfer-quantity.ts`: canonicaliza a 4 decimales, rechaza negativos, cero donde no corresponde, más de 4 decimales y valores fuera de rango. La recepción ya no exige `Number.isSafeInteger`; compara contra lo enviado con la precisión de la columna. La UI muestra `1.5` en lugar de `1.5000`.
  - Pruebas: `tests/unit/qsr/transfer-quantities.test.ts` (9, servicio real sobre PGlite: 1.5 kg de punta a punta, recepción parcial 1.25 + merma 0.25, recepción cero, aprobada ≠ solicitada, rechazos 400) y `tests/unit/qsr/transfer-quantities-migration.test.ts` (6: enteros preservados, tipo/precisión, fracciones, negativos rechazados por CHECK, redondeo documentado). `tests/unit/inventory/` actualizado al contrato string: 96 pruebas verdes en total. `tsc --noEmit` (6 GB) y ESLint sin errores.
  - Nota: la migración se ensayó sobre la forma previa de la tabla en Postgres embebido (misma convención que `tests/integration/invoice-destination-migration.test.ts`), no sobre `TEST_DATABASE_URL`; el ensayo contra base aislada con datos reales queda para QSR-39/40.

- [x] **QSR-08 (M)** — [Persistir las asignaciones de lote al enviar](plan.md#qsr-08) · hallazgo P0-01 · depende de QSR-07.
  - Verificado: tabla `inventory_transfer_allocations` (`lib/db/schema.ts` + `drizzle/0186_inv07_transfer_allocations.sql`, journal idx 186) con una fila por (partida, lote): cantidad `numeric(12,4)`, `source_batch_id`, método (`FEFO`/`EXPLICIT`), y fotografía de `lot_number`, `expiration_date` y `unit_cost_cents` (NULL = costo desconocido al enviar, nunca cero). CHECK de cantidad > 0, método válido y costo no negativo; único por (partida, lote); FK en cascada a transferencia y partida.
  - `InventoryService.shipTransfer` escribe el desglose dentro de la misma transacción del descuento: si el faltante o el kardex fallan, no queda evidencia parcial. El kardex usa la misma cifra redondeada a 4 decimales que la asignación. `inventory_transfer_items.batch_id` se conserva sólo como lote principal de compatibilidad.
  - Pruebas: `tests/unit/qsr/transfer-traceability.test.ts` (9) sobre la tabla creada con el SQL real de la migración: 0.5 + 1.5 con identidad y valor, suma = enviado, lote explícito, fotografía inmutable ante corrección posterior del lote, costo NULL, doble envío 409 sin duplicar, faltante con rollback total, unicidad (23505) y CHECK (23514). Suites `tests/unit/inventory` + `tests/unit/qsr`: 426 verdes. `tsc --noEmit` (6 GB) y ESLint sin errores.
  - Concurrencia real (dos transacciones simultáneas) queda para la corrida integrada de QSR-39: aquí el doble envío se prueba de forma secuencial contra la misma reclamación atómica de la cabecera. QSR-09 consume este desglose en la recepción; el envío sigue contenido por QSR-04 hasta entonces.

- [x] **QSR-09 (M)** — [Recibir por lote conservando valor y caducidad](plan.md#qsr-09) · hallazgo P0-01 · depende de QSR-08.
  - Verificado: `inventory_transfer_allocations.received_quantity` (`drizzle/0187_inv08_transfer_allocation_receipts.sql`, journal idx 187) registra la recepción de cada asignación. `InventoryService.receiveTransfer` construye el destino desde el desglose: un lote por lote enviado con su número, caducidad y costo; el faltante se registra como merma atribuida a ese lote (`inventory_waste.batch_id` = lote de origen) y la partida acumula el total recibido.
  - Reglas explícitas: sin `items` se recibe todo; con `allocations` se captura por lote (las no mencionadas se reciben completas); con sólo el total de la partida se acepta si hay una asignación o si el total es el enviado, y con varias asignaciones y un parcial se rechaza (400) en lugar de inventar la atribución. Recepción parcial, cero por lote, doble clic (409) y asignación ajena (400) probados; costo desconocido sigue `null` en destino. Las transferencias anteriores a 0186 siguen leyendo el lote principal sin desglose inventado.
  - UI: `components/inventory/transfer-list.tsx` muestra un campo por lote ("Recibido del lote…") con caducidad y envía `allocations`; si no hay desglose mantiene el campo único anterior.
  - Pruebas: `tests/unit/qsr/transfer-receipts.test.ts` (9) sobre las migraciones reales 0186+0187; `tests/unit/inventory` + `tests/unit/qsr` 39 archivos / 435 pruebas verdes (ejecución secuencial por memoria del runner); `tests/e2e/transfers-scope.spec.ts` 7/7 con el caso nuevo de captura por lote; `tsc --noEmit` (6 GB) y ESLint sin errores.
  - QSR-04 sigue conteniendo envío/recepción por defecto: habilitar el flag exige migrar 0185–0187 en el entorno y cerrar la verificación integrada (QSR-11/39/40).

- [x] **QSR-10 (M)** — [Corregir autorización del dueño y extremos de sucursal](plan.md#qsr-10) · hallazgo P1-03 / P1-04 · depende de QSR-01 (fixtures de ambas reproducciones portadas aquí).
  - Verificado: `PATCH /api/inventory/transfers/[id]` ya no exige `branchId` en la sesión — la pertenencia a la empresa la da `getTransfer` y el lado se exige sólo a los roles con sucursal asignada. `GET` exige `inventory:read` y, si el rol tiene sucursal, la transferencia debe tener su sucursal como origen o destino; en caso contrario responde 404 (no confirma existencia).
  - Pruebas: `tests/unit/qsr/transfer-authorization.test.ts` (16) sobre la ruta real con el simulador: OWNER sin sucursal aprueba y lee (P1-03), OWNER con UUID ajeno 404 sin escrituras, matriz de los 7 roles sobre aprobar (SUPER_ADMIN/OWNER/ADMIN/GERENTE/SUPERVISOR 200; EMPLEADO/READONLY 403), lado correcto (origen no aprueba, origen sí envía), GERENTE/READONLY de una tercera sucursal 404 en el detalle, extremos 200.
  - Suites `tests/unit/inventory` + `tests/unit/qsr`: 40 archivos / 451 pruebas verdes; `tests/e2e/transfers-scope.spec.ts` 7/7; `tsc --noEmit` (6 GB) y ESLint sin errores.

- [x] **QSR-11 (M)** — [Preparar correcciones históricas trazables de transferencias](plan.md#qsr-11) · hallazgo P0-01 · depende de QSR-06, QSR-09.
  - Verificado: `lib/services/transfer-history-correction.ts` con `buildTransferHistoryProposal` (dry-run: propuesta por partida, valor conciliado, evidencia y clasificación RECONSTRUCTIBLE / REVIEW_REQUIRED / NO_EVIDENCE con los criterios del diagnóstico QSR-06) y `applyTransferHistoryCorrection` (aplica sólo partidas aprobadas una por una, revalidando la evidencia dentro de la transacción). CLI: `scripts/corrections/qsr-transfer-history.ts --company=<uuid>` (sólo lectura) y `--apply=<aprobaciones.json>` (exige companyId, actorId, actorRole >= ADMIN, motivo >= 10 y backupReference >= 6).
  - Reglas explícitas: el reparto reconstruido sale del kardex (`inventory_movements` TRANSFER negativos); costo desconocido queda `null` (nunca cero) y con costo desconocido la partida pasa a REVIEW_REQUIRED; no se atribuye recepción por lote (`received_quantity` = null); no se toca el lote de destino ni saldos, la corrección sólo agrega la evidencia del envío. Aprobación con reparto distinto al recalculado → `STALE_PLAN`; partida ya corregida → `ALREADY_CORRECTED` sin escribir.
  - Auditoría `AUD-02` en la misma transacción: `oldValue` (estado legacy: lote principal, sin desglose), `newValue` (asignaciones, suma de cantidades y valor), autor, motivo, `metadata.backupReference` y `valueReconciliation`.
  - Pruebas: `tests/unit/qsr/transfer-history-correction.test.ts` (10) sobre el SQL real de 0186+0187 — propuesta 0.5 LOTE-TEMPRANO/1.5 LOTE-TARDIO con valor 350, dry-run sin escrituras, NO_EVIDENCE sin movimientos y con lote origen borrado, costo desconocido sin valor inventado, aplicación con auditoría, doble aplicación sin duplicar, STALE_PLAN, alcance de otra empresa y rol/motivo/respaldo. Suites `tests/unit/qsr` + `tests/unit/inventory`: 41 archivos / 461 pruebas verdes. `tsc --noEmit` (6 GB) y ESLint sin errores.
  - Pendiente: el ensayo sobre base aislada (`TEST_DATABASE_URL`) con el paquete de datos reales y la aprobación explícita de cada lote quedan para QSR-39/40; aquí no se aplicó nada a datos operativos. `PULSO_INVENTORY_TRANSFER_TRACEABILITY` sigue deshabilitado (QSR-04).

- [x] **QSR-12 (M)** — [Rechazar colisiones de CFDI entre empresas](plan.md#qsr-12) · hallazgo P0-02 · depende de QSR-05.
  - Verificado: condición atómica del upsert, pertenencia de OC/gasto y cuatro joins de lectura protegidos. 19/19 pruebas locales, 2/2 pruebas PostgreSQL con rol runtime, ESLint y build completo con TypeScript verdes (6 GB).
  - Integración: conflicto secuencial y dos transacciones concurrentes reales, rol `pulso_app` sin bypass/superusuario; un único propietario coherente. Fixtures revertidos por rollback o limpieza acotada a IDs del caso.
  - La integración usa TCP en la misma base aislada porque WebSocket no funciona en este entorno. No se modifica el driver de la aplicación. No se reparan referencias históricas ni se habilita sincronización productiva.
  - Evidencia local: `.tmp/qsr-12-red.log`, `.tmp/qsr-12-unit-final.log`, `.tmp/qsr-12-integration-tcp.log`, `.tmp/qsr-12-build.log`. Commit local: buscar `QSR-12` en historial. La suite financiera previa sigue asignada a QSR-02/03.

- [ ] **QSR-13 (M)** — [Definir identidad fiscal y credenciales por razón social](plan.md#qsr-13) · hallazgo P0-02 · depende de QSR-12.

- [ ] **QSR-14 (M)** — [Sincronizar CFDI con receptor verificado del tenant](plan.md#qsr-14) · hallazgo P0-02 · depende de QSR-13.

- [ ] **QSR-15 (M)** — [Reparar referencias fiscales históricas con evidencia](plan.md#qsr-15) · hallazgo P0-02 · depende de QSR-06, QSR-12, QSR-14.

- [x] **QSR-16 (M)** — [Restringir lectura de comunicaciones por audiencia](plan.md#qsr-16) · hallazgo P1-05 · depende de QSR-01.
  - Revisión de merge: el departamento ahora intersecta la sucursal del comunicado tanto en autorización como en SQL. Un usuario de otra sucursal, o sin sucursal, no accede por compartir departamento; un comunicado departamental corporativo (`branchId=null`) conserva su audiencia. Regresión inicial: 9 fallos; después 21 casos de política/SQL y 5 de rutas verdes. Corrección aislada en `1190168`, sin incluir el trabajo local de publicación QSR-17.
  - Verificado: `lib/services/communication-access.ts` es la política única. Alcances: `TENANT` (`SUPER_ADMIN`/`OWNER`/`ADMIN`, todo lo de la empresa incluidos borradores ajenos), `BRANCH_MANAGER` (`GERENTE`/`SUPERVISOR`: sus borradores, lo dirigido a su audiencia y lo publicado para su sucursal) y `RECIPIENT` (`EMPLEADO`/`READONLY`: sólo `SENT` dirigidas a él). Reglas: empresa distinta siempre denegada; estado distinto de `SENT` sólo lo lee su autor; `targetRoles` restringe por rol; audiencia desconocida denegada. `DEPARTMENT` usa el nombre de `employeeProfiles.department`, igual que `announcements` y `announcement-broadcast`.
  - Cableado: `GET /api/communications` (lista **y conteo**) y `GET /api/communications/announcements` filtran con `communicationVisibilityCondition`; `PATCH ?action=send` y `?action=mark-read` exigen `canReadCommunication` (404 sin confirmar existencia) y `mark-read` exige además `SENT`; `POST /api/communications/announcements/[id]/read` dejó de aceptar recibos de borradores y de mensajes individuales ajenos. La ruta de comunicaciones conserva la reescritura de tenant-auth que ya estaba en el árbol (auth de sesión, `companyId`/`userId` fuera del body).
  - Pruebas: `tests/unit/qsr/communications-access.test.ts` (11) sobre PGlite compara, para los siete roles, la condición SQL contra la función de autorización sobre el mismo fixture —8 roles/audiencias × DRAFT/SENT, empresa ajena, `targetRoles` y audiencia inválida— más la paridad del conteo paginado; `lib/api/__tests__/communications-read-access.test.ts` (5) ejercita la ruta de recibo: 200 sólo para la audiencia propia, 404 para borrador/individual ajeno/otra sucursal sin escribir, y el 403 de otra empresa.
  - Suites `tests/unit/qsr` + `lib/api/__tests__`: 17 archivos / 128 pruebas verdes. `tsc --noEmit` (6 GB) exit 0 y ESLint sin errores (quedan avisos previos en `announcements/route.ts` ajenos a este cambio). No se enviaron mensajes reales. QSR-17 (alcance de publicación) y QSR-18 (entrega real por canal) siguen abiertos.

- [ ] **QSR-17 (M)** — [Validar alcance de publicación de comunicaciones](plan.md#qsr-17) · hallazgo P1-05 · depende de QSR-16.

- [ ] **QSR-18 (M)** — [Registrar entrega real de comunicaciones por canal](plan.md#qsr-18) · hallazgo P1-05 · depende de QSR-17.

- [x] **QSR-19 (M)** — [Rechazar cortes multifecha ambiguos como contención](plan.md#qsr-19) · hallazgo P1-06 · depende de QSR-01 (última reproducción trasladada con su arreglo).
  - Implementado: se inspeccionan las fechas de todas las hojas reconocidas, sin depender del límite de vista previa. Más de una fecha es error bloqueante: no se elige moda ni se permite forzar el período con fecha manual; `businessDate=null`, sin cortes construidos. La ruta de carga existente recibe ese error antes de subir los bytes; no se modificó esa ruta ni sus cambios locales previos.
  - Pruebas: `lib/services/__tests__/sales-ingestion-periods.test.ts` (12; 8 rojas antes del arreglo), parser/ingesta/ruta reales y sólo almacenamiento/persistencia/autenticación simulados. Reproducción $100+$200, cuatro estructuras, varias hojas XLSX, precomputed, fecha manual, captura diaria y sucursal denegada. Regresiones ventas/QSR: 19 archivos / 198 pruebas verdes; ESLint sin errores ni advertencias.
  - Cierre de código verificado en copia limpia, 2026-12-01: build de producción con TypeScript, lint general sin errores y suite completa de 358 archivos / 3935 pruebas aprobadas (1 omitida y 1 todo preexistentes). Los fixtures de aguinaldo/seed/permisos laborales y la expectativa antigua del sidebar se corrigieron sin modificar la lógica de pagos ni ampliar permisos. Los cambios locales previos siguen excluidos. Evidencia: `tasks/qsr-merge-readiness.json`; datos históricos y QSR-20–23 siguen pendientes.

- [ ] **QSR-20 (M)** — [Previsualizar archivos diarios agrupados sin perder fechas](plan.md#qsr-20) · hallazgo P1-06 · depende de QSR-19.

- [ ] **QSR-21 (M)** — [Persistir grupos diarios y controlar solapamientos](plan.md#qsr-21) · hallazgo P1-06 · depende de QSR-20.

- [ ] **QSR-22 (M)** — [Representar reportes acumulados sin inventar desglose](plan.md#qsr-22) · hallazgo P1-06 · depende de QSR-21.

- [ ] **QSR-23 (M)** — [Completar la tarea por ventas validadas y cobertura](plan.md#qsr-23) · hallazgo P1-06 / producto POS · depende de QSR-21, QSR-22.

- [ ] **QSR-24 (M)** — [Definir fecha civil y día operativo por sucursal](plan.md#qsr-24) · hallazgo P1-08 · depende de QSR-01.

- [ ] **QSR-25 (M)** — [Alinear ventanas de costos y reportes con su contrato temporal](plan.md#qsr-25) · hallazgo P1-08 · depende de QSR-24.

- [ ] **QSR-26 (M)** — [Mostrar NOM-035 como información hasta validar metodología](plan.md#qsr-26) · hallazgo P1-09 · depende de QSR-01.

- [ ] **QSR-27 (M)** — [Versionar y validar metodología NOM-035](plan.md#qsr-27) · hallazgo P1-09 · depende de QSR-26.

- [ ] **QSR-28 (M)** — [Unificar el alta de empleados](plan.md#qsr-28) · hallazgo P2-10 · depende de QSR-01.

- [ ] **QSR-29 (M)** — [Conectar asistencia en la ficha del empleado](plan.md#qsr-29) · hallazgo P2-10 · depende de QSR-24, QSR-28.

- [ ] **QSR-30 (M)** — [Distinguir registro directo de autorización independiente](plan.md#qsr-30) · hallazgo P2-11 · depende de QSR-01.

- [ ] **QSR-31 (M)** — [Presentar el estado real de autorización y conciliación](plan.md#qsr-31) · hallazgo P2-11 · depende de QSR-30.

- [ ] **QSR-32 (S)** — [Fijar contrato del primer layout bancario del piloto](plan.md#qsr-32) · hallazgo P2-12 · depende de QSR-02, QSR-03.

- [ ] **QSR-33 (M)** — [Implementar y comprobar el primer layout real](plan.md#qsr-33) · hallazgo P2-12 · depende de QSR-32.

- [ ] **QSR-34 (M)** — [Modelar asignación de varias sucursales por operador](plan.md#qsr-34) · hallazgo P2-13 · depende de QSR-10, QSR-16.

- [ ] **QSR-35 (M)** — [Resolver lecturas con alcance de varias sucursales](plan.md#qsr-35) · hallazgo P2-13 · depende de QSR-34.

- [ ] **QSR-36 (M)** — [Aplicar el alcance regional en escrituras operativas](plan.md#qsr-36) · hallazgo P2-13 · depende de QSR-35.

- [ ] **QSR-37 (M)** — [Exponer selector y administración regional](plan.md#qsr-37) · hallazgo P2-13 · depende de QSR-36.

- [ ] **QSR-38 (M)** — [Priorizar la rutina del dueño y cerrar pulido pendiente](plan.md#qsr-38) · hallazgo P2-13 / Task 14 existente · depende de QSR-23, QSR-29, QSR-31.

- [ ] **QSR-39 (M)** — [Ejecutar matriz autenticada y recorridos integrados del piloto](plan.md#qsr-39) · hallazgo P2-14 / Task 15 existente · depende de QSR-02, QSR-03, QSR-09, QSR-10, QSR-12, QSR-17, QSR-21, QSR-25, QSR-26, QSR-28, QSR-29, QSR-31.

- [ ] **QSR-40 (S)** — [Liberar piloto con capacidades y recuperación verificadas](plan.md#qsr-40) · hallazgo Todos / producto · depende de QSR-06, QSR-11, QSR-15, QSR-18, QSR-22, QSR-23, QSR-27, QSR-38, QSR-39.

### Puertas de aceptación QSR

- [ ] E0: base y contención QSR-01–06, diagnóstico histórico preparado.
- [ ] E1: transferencias QSR-07–11 con cantidades, lotes, costo y alcance comprobados.
- [ ] E2: fiscal QSR-12–15 seguro por tenant/receptor; proveedor productivo validado o capacidad fuera del piloto.
- [ ] E3: comunicaciones QSR-16–18, ventas QSR-19–23, fechas QSR-24–25 y reportes QSR-26–27 según capacidad habilitada.
- [ ] E4: personal QSR-28–29 y caja QSR-30–31; banco QSR-32–33 y regional QSR-34–37 sólo al completar sus criterios; rutina QSR-38 y Task 14 antigua verificadas.
- [ ] E5: QSR-39–40 + Task 15 anterior, pruebas/typecheck/lint/build, restauración y recorridos autenticados.
- [ ] Cada hallazgo tiene evidencia de cierre o queda abierto con capacidad deshabilitada; no se presenta una dependencia externa como trabajo terminado.

### Primer bloque recomendado

**Ejecución iniciada (2026-11-30):** rama `fix/qsr-fiscal-containment`.
Plan guardado en `87ddc5f`. QSR-05 verificado: 8 casos rojos iniciales; luego
11/11 pruebas del endpoint verdes, ESLint y build de producción con TypeScript
correctos. Build completado con `NODE_OPTIONS=--max-old-space-size=6144` tras
problemas de conexión a fuentes y memoria. Commit de cierre local: buscar
`QSR-05` en el historial. No se ha desplegado ni habilitado el buzón productivo;
los demás cambios locales se conservan separados. QSR-12 también completó sus
regresiones y dos casos en PostgreSQL real (incluida concurrencia), con ESLint y
build de producción correctos. Siguen pendientes identidad fiscal por razón
social, reparación histórica y el resto de los dominios del plan.

1. QSR-01: fixtures permanentes de los seis defectos.
2. QSR-04–05: contención inmediata en servidor de transferencias y sincronización fiscal.
3. QSR-06: diagnóstico histórico de sólo lectura; QSR-12: cerrar la colisión fiscal.
4. QSR-07–10: corregir cantidades, lotes, recepción y autorización de transferencias.
5. QSR-02–03: resolver los cinco fallos financieros sin debilitar pruebas, antes de habilitar finanzas; continuar las dependencias del plan.

### Preparación de merge — 2026-12-01

- [x] Cerrar fuga departamental entre sucursales en autorización y SQL; regresiones permanentes en `1190168`.
- [x] Actualizar fixtures y expectativas al runtime y contrato actuales (`bc1bec0`, `418bde4`); ninguna aserción de aislamiento/idempotencia se retira.
- [x] Validar la copia limpia correspondiente al código de `418bde4`: 358 archivos / 3935 pruebas verdes, lint sin errores, build con TypeScript y 7 recorridos de transferencias en navegador.
- [x] Ensayar SQL real de 0185–0187 en esquema aislado con rollback; enteros preservados, fracciones y restricciones comprobadas.
- [x] Revisar sólo lectura de base operativa: journal en 0184; 5 partidas, 0 negativas y 0 fuera del rango destino. El rol de migraciones apunta a la misma base.
- [x] Aplicar 0185–0187 en base operativa tras aprobación final: migrador del repositorio, hashes del ensayo aprobados, journal en 0187, 5 partidas y cantidades preservadas, seis columnas `numeric(12,4)` y lectura runtime de asignaciones comprobada. Sin cambios de flags ni correcciones históricas.
- [ ] Integrar/publicar tras aprobación; `origin/main` sigue siendo antecesor y el trabajo local ajeno se preserva separado.

Paquete revisable: [qsr-merge-readiness.json](qsr-merge-readiness.json). No cierra QSR-39/40 ni las Tasks 14–15 pendientes.

## Cierre verificable de faltantes — 2026-12-01

**Plan:** sección “Plan de cierre verificable de faltantes” de `tasks/plan.md`.
**Estado:** ejecución autorizada mediante `incremental-implementation`; CF-01/02 documentales y CF-03 diagnóstico/runtime aislado acreditados. CF-04–CF-42 y CF-05.a–g pendientes. No sustituye Tasks RBAC ni QSR.
**Inicio:** CF-01 actualiza HEAD/entorno; CF-02 fija contrato y CF-03 verifica runtime antes de asumir brechas antiguas.
**Regla:** casilla marcada solo con criterios y verificación de su ficha acreditados. Módulos amplios se desglosan antes de ejecutarlos, con padre abierto. Reutilizar evidencia vigente y mantener pendientes externos explícitos.

- [x] Usuario autorizó iniciar el plan mediante la invocación de `incremental-implementation` tras su entrega.

- [x] **CF-01 (S)** — Actualizar la línea base. Dep.: ninguna. [Evidencia y límites](evidencia/2026-12-01/CIERRE-FALTANTES/baseline.md); validador documental exit 0, sin nueva aceptación operativa.
- [x] **CF-02 (M)** — Fijar el contrato de aceptación. Dep.: CF-01. [Contrato e inventario de 239 filas](evidencia/2026-12-01/CIERRE-FALTANTES/contrato.md); separación funcional confirmada por el usuario; sin aceptar filas operativas.
- [x] **CF-03 (M)** — Verificar el runtime restringido. Dep.: CF-01. [6/6 nativas y diagnóstico](evidencia/2026-12-01/CIERRE-FALTANTES/runtime.md), incluido rechazo de URI dueña en ventas; destino local operativo sigue con dueño/bypass, sin pulso_app. Corrección operativa pendiente CF-40.

- [x] **Checkpoint CF-01–03** — CF-01/02 documentales y CF-03 aislado con evidencia versionada; 11/11 trazabilidad y 6/6 nativas, lint focal limpio. Runtime operativo y permisos funcionales siguen pendientes. Sin cambios de código de aplicación que requieran build nuevo.

- [x] **CF-04 (M)** — Preparar el entorno E2E integrado. Dep.: CF-02, CF-03. [Arnés E2E y evidencia](evidencia/2026-12-01/CIERRE-FALTANTES/harness.md) (`next build` 472/472 `BUILD_ID: PWbW1CYaxezEKnvljblb8`, `playwright.faltantes.config.ts` 2/2 smoke reales en Chromium + Better Auth + Neon aislado, ESLint 0 errores y limpieza de PID/DB verificada).
- [x] **CF-05 (S)** — Aceptar perfiles corporativos. Dep.: CF-04 y CF-05.a–g. [Evidencia corporativos](evidencia/2026-12-01/CIERRE-FALTANTES/perfiles-corporativos.md) (`next build` 472/472 `BUILD_ID: TDbFOJ2Tmt0yOK5ZXj0FR`, `faltantes-corporativos.spec.ts` 2/2 E2E reales en Chromium con 6 sesiones independientes: `OWNER`, `OWNER_B` aislado entre empresas, `OPERACIONES`, `FINANZAS`, `COMPRAS` y `RH`; 127/127 rutas funcionales cubiertas, 0 pendientes; ESLint 0 errores/warnings y `tsc --noEmit` exit 0).
  - [x] **CF-05.a (S/M)** — Especificar permisos por función. Dep.: CF-02. [Política pura y matriz](evidencia/2026-12-01/CIERRE-FALTANTES/perfiles-politica.md) (`lib/rbac/functional-profiles.ts`, 9/9 unitarias + 33/33 regresión RBAC, ESLint/TS strict 0 errores; enforcement en CF-05.b).
  - [x] **CF-05.b (S/M)** — Aplicar el perfil persistido en autorización. Dep.: CF-03, CF-05.a. [Enforcement común](evidencia/2026-12-01/CIERRE-FALTANTES/perfiles-enforcement.md) (`lib/permissions.ts` + `lib/rbac/abac.ts`, 5/5 enforcement + 16/16 RBAC / 182 passed, ESLint y `tsc --noEmit` global exit 0; sin fallback a ADMIN ni elevación por cliente).
  - [x] **CF-05.c (S/M)** — Cerrar el recorrido financiero. Dep.: CF-04, CF-05.b. [Recorrido Finanzas](evidencia/2026-12-01/CIERRE-FALTANTES/perfil-finanzas.md) (`lib/api/with-auth.ts` + `app/api/budgets/route.ts`, `next build` 472/472 `BUILD_ID: z0Yj7NccWAcSKetMIkSdW`, 3/3 E2E reales en Chromium + Better Auth + Neon aislado, 9/9 unitarias `budgets-auth`, ESLint 0 errores y limpieza PID/BD verificada).
  - [x] **CF-05.d (S/M)** — Cerrar el recorrido de compras. Dep.: CF-04, CF-05.b. [Recorrido Compras](evidencia/2026-12-01/CIERRE-FALTANTES/perfil-compras.md) (`app/api/inventory/purchase-orders/route.ts` + `[id]/route.ts`, `next build` 472/472 `BUILD_ID: FXJreGOvNETRTujclCTO7`, 3/3 E2E reales en Chromium + Better Auth + Neon aislado, separación crear/aprobar/pagar comprobada, ESLint 0 errores y limpieza PID/BD verificada).
  - [x] **CF-05.e (S/M)** — Cerrar el recorrido de RH. Dep.: CF-04, CF-05.b. [Recorrido RH](evidencia/2026-12-01/CIERRE-FALTANTES/perfil-rh.md) (`app/api/employees/route.ts` + `[id]/route.ts`, `next build` 472/472 `BUILD_ID: 4ANhVTmsbvQy5gfQugT8e`, 3/3 E2E reales en Chromium + Better Auth + Neon aislado, 24/24 unitarias `employees-auth`, autoservicio propio separado y sin fuga salarial, ESLint 0 errores y limpieza PID/BD verificada).
  - [x] **CF-05.f (S/M)** — Alinear navegación por función. Dep.: CF-05.c/d/e. [Navegación y URL 403](evidencia/2026-12-01/CIERRE-FALTANTES/perfiles-navegacion.md) (`lib/rbac/permissions.ts` + `sidebar-visibility.ts` + `proxy.ts` + `layout.tsx` + `app-sidebar.tsx` + `get-session`, `next build` 472/472 `BUILD_ID: zIbR0u4Ebl5A2vXYNEoez`, 3/3 E2E escritorio/móvil/URL directa 403, 42/42 unitarias, ESLint 0 errores y limpieza PID/BD verificada; cierra Checkpoint CF-05.d/e/f).
  - [x] **CF-05.g (S/M)** — Completar la cobertura de rutas funcionales. Dep.: CF-05.f; [inventario 127 rutas](evidencia/2026-12-01/CIERRE-FALTANTES/perfiles-cobertura.md) (**127/127 cubiertas: 67 explícitas + 60 ABAC, 0 legacy ADMIN**; ratchet `functional-route-coverage.test.ts` en cero pendientes en los 3 dominios):
    - [x] **CF-05.g1 (S/M)** — Conectar `loadPersistedFunctionalProfile` en `requirePermissionApi` (`lib/rbac/abac.ts` + `lib/api/with-auth.ts`, cubre 47 rutas ABAC: 41 Finanzas + 6 Nómina; 6/6 enforcement + 17/17 RBAC/Ejecutivo / 189 passed, ESLint y `tsc --noEmit` global exit 0; ver [perfiles-cobertura.md](evidencia/2026-12-01/CIERRE-FALTANTES/perfiles-cobertura.md)).
    - [x] **CF-05.g2 (M)** — Compras: proveedores, `price-check` y `suggestions` (7 rutas migradas a `requireTenantAuth` + `hasFunctionalActorPermission`; Compras baja de 12 → 5 pendientes; 5/5 unitarias + ratchet, ESLint 0 errores y `tsc --noEmit` global exit 0; ver [perfiles-cobertura.md](evidencia/2026-12-01/CIERRE-FALTANTES/perfiles-cobertura.md)).
    - [x] **CF-05.g3 (M)** — Compras: recepción y facturas CxP (`receiving`, `invoices/*`, 5 rutas migradas; SoD `approve-exception` exclusivo `FINANZAS`; **Compras al 100 %: 14/14 explícitas, 0 pendientes**; 5/5 unitarias + ratchet, ESLint 0 errores y `tsc --noEmit` global exit 0; cierra Checkpoint `CF-05.g1/g2/g3`; ver [perfiles-cobertura.md](evidencia/2026-12-01/CIERRE-FALTANTES/perfiles-cobertura.md)).
    - [x] **CF-05.g4 (M)** — Finanzas: gastos y aprobaciones (`expenses/*`, 8 rutas protegidas con `hasFunctionalActorPermission`; Finanzas baja de 40 → 32 pendientes; 4/4 unitarias + ratchet, ESLint 0 errores/0 warnings y `tsc --noEmit` global exit 0; ver [perfiles-cobertura.md](evidencia/2026-12-01/CIERRE-FALTANTES/perfiles-cobertura.md)).
    - [x] **CF-05.g5 (M)** — Finanzas: `payment-requests`, `cost-centers`, `pnl/cost-centers`, `pnl/frozen` y `periods` (5 rutas protegidas + `with-auth.ts` acotado a `ADMIN`; Finanzas baja de 32 → 27 pendientes; 5/5 unitarias incl. `per01-eight-profiles-v3` + ratchet, ESLint 0 errores/0 warnings y `tsc --noEmit` global exit 0; ver [perfiles-cobertura.md](evidencia/2026-12-01/CIERRE-FALTANTES/perfiles-cobertura.md)).
    - [x] **CF-05.g6 (M)** — Finanzas: contabilidad, comisiones, payees e indicadores (14 rutas con `assertFunctionalPermission` + 13 `finance/accounting/*` vía `journalPrincipal`/ABAC; **Finanzas al 100 %: 82/82 cubiertas, 0 pendientes**; 4/4 unitarias + ratchet, ESLint 0 errores/0 warnings y `tsc --noEmit` global exit 0; cierra Checkpoint `CF-05.g4/g5/g6`; ver [perfiles-cobertura.md](evidencia/2026-12-01/CIERRE-FALTANTES/perfiles-cobertura.md)).
    - [x] **CF-05.g7 (M)** — RH: expedientes secundarios (`employees/*`, 10 rutas protegidas con `assertFunctionalPermission` + `requireTenantAuth`; `RH` permitido, `FINANZAS`/`COMPRAS`/inválidos -> `403`, autoservicio propio preservado; RH baja de 23 → 13 pendientes; 4/4 unitarias + ratchet, ESLint 0 errores y `tsc --noEmit` global exit 0; ver [perfiles-cobertura.md](evidencia/2026-12-01/CIERRE-FALTANTES/perfiles-cobertura.md)).
    - [x] **CF-05.g8 (M)** — RH: vacaciones, permisos, horas extra, descansos y alineación nómina `SENSITIVE` (13 rutas protegidas + `payroll/{run,aguinaldo,validate}` en `("payroll", ..., { classification: "SENSITIVE" })`; **RH al 100 %: 31/31 cubiertas, 0 pendientes; global 127/127**; 6/6 suites / 49/49 PASS, ESLint 0 errores y `tsc --noEmit` global exit 0; cierra `CF-05.g`; ver [perfiles-cobertura.md](evidencia/2026-12-01/CIERRE-FALTANTES/perfiles-cobertura.md)).
- [x] **CF-06 (S)** — Aceptar perfiles de sucursal. Dep.: CF-04. [Evidencia sucursal](evidencia/2026-12-01/CIERRE-FALTANTES/perfiles-sucursal.md) (`faltantes-sucursal.spec.ts` 2/2 E2E reales en Chromium `46.2s` sobre `BUILD_ID: TDbFOJ2Tmt0yOK5ZXj0FR`: `GERENTE` Sucursal Norte y `SUPERVISOR` Sucursal Sur con fixtures no vacíos, rechazo cruzado lectura/escritura sin mutar BD, redacción de salario/CURP/RFC/tokens en `SUPERVISOR`, error recuperable `400`, logout real y revocación inmediata de sesión; ESLint 0 errores/warnings).

- [x] **Checkpoint CF-04–06** — CF-04 (`harness.md`), CF-05 (`perfiles-corporativos.md` + `CF-05.a`–`CF-05.g8`, 127/127 rutas funcionales cubiertas) y CF-06 (`perfiles-sucursal.md`) verificados con build `TDbFOJ2Tmt0yOK5ZXj0FR`, Playwright real en Chromium, Vitest 13/13 seguridad, ESLint y `tsc --noEmit` exit 0. Próximo bloque: `CF-07` (autoservicio).

- [x] **CF-07 (S)** — Aceptar autoservicio. Dep.: CF-04. [Evidencia autoservicio](evidencia/2026-12-01/CIERRE-FALTANTES/perfiles-autoservicio.md) (`faltantes-autoservicio.spec.ts` 2/2 E2E reales en Chromium `51.0s` sobre `BUILD_ID: TDbFOJ2Tmt0yOK5ZXj0FR`: recurso propio no vacío accesible, compañero de la misma sucursal bloqueado `403` sin fuga salarial/CURP/RFC ni mutación en BD, coherencia URL/API `403` en nómina/finanzas, sesión expirada y logout con respuesta `401` / `/sign-in` sin datos residuales; ESLint 0 errores/warnings).
- [x] **CF-08 (S–M)** — Aceptar M01: Organización y configuración del grupo. Dep.: CF-05, CF-06, CF-07. [Evidencia M01](evidencia/2026-12-01/CIERRE-FALTANTES/M01.md) (filas `01.01`–`01.06` cerradas en aislamiento; defecto real detectado y corregido en `PUT /api/company/operating-config` + `tenant-config-service.ts` por caché stale-while-revalidate que duplicaba `config_change_logs`; `next build` 472/472 `BUILD_ID: _0Lj40lkvL4VqCx0JwYgE`, `faltantes-m01.spec.ts` 2/2 E2E reales en Chromium `1.4m`, `tests/unit/company/` 9/9 / 130/130 PASS y ESLint 0 errores).
- [ ] **CF-09 (S–M)** — Aceptar M02: Centro de Control del Grupo. Dep.: CF-05, CF-06, CF-07, CF-08, CF-12.

- [ ] **Checkpoint CF-07–09** — evidencia por ID, verificación focal, validador documental; tipos/lint/build si cambió código. Registrar fallos y próximos hijos sin ampliar el alcance de aceptación.

- [x] **CF-10 (S–M)** — Aceptar M03: Workflows y ejecución operativa. Dep.: CF-05, CF-06, CF-07, CF-08. [Evidencia M03](evidencia/2026-12-01/CIERRE-FALTANTES/M03.md) (filas `03.01`–`03.07` cerradas en aislamiento; `faltantes-m03.spec.ts` 2/2 E2E reales en Chromium `1.3m` sobre `BUILD_ID: _0Lj40lkvL4VqCx0JwYgE`: Builder -> Schedule DAILY -> Execute -> 2 pasos `COMPLETED` con oráculos SQL, casos vacío/error `400`/`404`, bloqueos `403` para `EMPLEADO` y `GERENTE` de otra sucursal y aislamiento `OWNER_B`; `tests/unit/workflows/` 28/28 archivos / 257/257 PASS; ESLint 0 errores/warnings).
- [ ] **CF-11 (S–M)** — Aceptar M04: Evidencia y verificación. Dep.: CF-05, CF-06, CF-07, CF-10.
- [ ] **CF-12 (S–M)** — Aceptar M05: Excepciones, incidentes y acciones correctivas. Dep.: CF-05, CF-06, CF-07, CF-10, CF-11.

- [ ] **Checkpoint CF-10–12** — evidencia por ID, verificación focal, validador documental; tipos/lint/build si cambió código. Registrar fallos y próximos hijos sin ampliar el alcance de aceptación.

- [ ] **CF-13 (S–M)** — Aceptar M06: Operación diaria de sucursal. Dep.: CF-05, CF-06, CF-07, CF-10.
- [ ] **CF-14 (S–M)** — Aceptar M07: Food Safety, calidad y cumplimiento. Dep.: CF-05, CF-06, CF-07, CF-11, CF-12, CF-13.
- [ ] **CF-15 (S–M)** — Aceptar M08: Equipos y mantenimiento. Dep.: CF-05, CF-06, CF-07, CF-10, CF-12.

- [ ] **Checkpoint CF-13–15** — evidencia por ID, verificación focal, validador documental; tipos/lint/build si cambió código. Registrar fallos y próximos hijos sin ampliar el alcance de aceptación.

- [ ] **CF-16 (S–M)** — Aceptar M09: People / Workforce. Dep.: CF-05, CF-06, CF-07, CF-08.
- [ ] **CF-17 (S–M)** — Aceptar M10: Nómina. Dep.: CF-05, CF-06, CF-07, CF-16.
- [ ] **CF-18 (S–M)** — Aceptar M11: Catálogo, recetas y food cost. Dep.: CF-05, CF-06, CF-07, CF-08.

- [ ] **Checkpoint CF-16–18** — evidencia por ID, verificación focal, validador documental; tipos/lint/build si cambió código. Registrar fallos y próximos hijos sin ampliar el alcance de aceptación.

- [ ] **CF-19 (S–M)** — Aceptar M12: Producción de alimentos. Dep.: CF-05, CF-06, CF-07, CF-18.
- [ ] **CF-20 (S–M)** — Aceptar M13: Inventarios. Dep.: CF-05, CF-06, CF-07, CF-18, CF-19.
- [ ] **CF-21 (S–M)** — Aceptar M14: Compras y proveedores. Dep.: CF-05, CF-06, CF-07, CF-18.

- [ ] **Checkpoint CF-19–21** — evidencia por ID, verificación focal, validador documental; tipos/lint/build si cambió código. Registrar fallos y próximos hijos sin ampliar el alcance de aceptación.

- [ ] **CF-22 (S–M)** — Aceptar M15: Recepción de mercancía. Dep.: CF-05, CF-06, CF-07, CF-20, CF-21.
- [ ] **CF-23 (S–M)** — Aceptar M16: Administración y cuentas por pagar. Dep.: CF-05, CF-06, CF-07, CF-21, CF-22.
- [ ] **CF-24 (S–M)** — Aceptar M17: Finanzas, tesorería y control económico. Dep.: CF-05, CF-06, CF-07, CF-17, CF-20, CF-23.

- [ ] **Checkpoint CF-22–24** — evidencia por ID, verificación focal, validador documental; tipos/lint/build si cambió código. Registrar fallos y próximos hijos sin ampliar el alcance de aceptación.

- [ ] **CF-25 (M)** — Aceptar C1: Temperatura incorrecta. Dep.: CF-12, CF-14.
- [ ] **CF-26 (M)** — Aceptar C2: Merma alta. Dep.: CF-12, CF-20.
- [ ] **CF-27 (M)** — Aceptar C3: Factura con diferencia. Dep.: CF-12, CF-21, CF-23.

- [ ] **Checkpoint CF-25–27** — evidencia por ID, verificación focal, validador documental; tipos/lint/build si cambió código. Registrar fallos y próximos hijos sin ampliar el alcance de aceptación.

- [ ] **CF-28 (M)** — Aceptar C4: Gasto fuera de presupuesto. Dep.: CF-12, CF-23, CF-24.
- [ ] **CF-29 (M)** — Aceptar C5: Falta de empleado. Dep.: CF-12, CF-16, CF-17.
- [ ] **CF-30 (M)** — Aceptar C6: Equipo averiado. Dep.: CF-12, CF-15.

- [ ] **Checkpoint CF-28–30** — evidencia por ID, verificación focal, validador documental; tipos/lint/build si cambió código. Registrar fallos y próximos hijos sin ampliar el alcance de aceptación.

- [ ] **CF-31 (M)** — Aceptar C7: Pago sin conciliar. Dep.: CF-12, CF-23, CF-24.
- [ ] **CF-32 (M)** — Aceptar paneles operativos. Dep.: CF-13, CF-14, CF-15.
- [ ] **CF-33 (M)** — Aceptar paneles financieros. Dep.: CF-23, CF-24.

- [ ] **Checkpoint CF-31–33** — evidencia por ID, verificación focal, validador documental; tipos/lint/build si cambió código. Registrar fallos y próximos hijos sin ampliar el alcance de aceptación.

- [ ] **CF-34 (M)** — Aceptar la cadena de canales. Dep.: CF-24, CF-33.
- [ ] **CF-35 (M)** — Validar un archivo bancario real. Dep.: CF-24.
- [ ] **CF-36 (M)** — Validar FiscalAPI remoto. Dep.: CF-17.

- [ ] **Checkpoint CF-34–36** — evidencia por ID, verificación focal, validador documental; tipos/lint/build si cambió código. Registrar fallos y próximos hijos sin ampliar el alcance de aceptación.

- [ ] **CF-37 (S)** — Definir la carga representativa. Dep.: CF-02, CF-04.
- [ ] **CF-38 (M)** — Ejecutar la carga integrada. Dep.: CF-32, CF-33, CF-34, CF-37.
- [ ] **CF-39 (M)** — Ensayar restauración de rama. Dep.: CF-03, CF-04.

- [ ] **Checkpoint CF-37–39** — evidencia por ID, verificación focal, validador documental; tipos/lint/build si cambió código. Registrar fallos y próximos hijos sin ampliar el alcance de aceptación.

- [ ] **CF-40 (S)** — Preparar la habilitación operativa. Dep.: CF-38, CF-39.
- [ ] **CF-41 (S)** — Realizar el piloto humano. Dep.: CF-40, CF-08, CF-09, CF-10, CF-11, CF-12, CF-13, CF-14, CF-15, CF-16, CF-17, CF-18, CF-19, CF-20, CF-21, CF-22, CF-23, CF-24, CF-25, CF-26, CF-27, CF-28, CF-29, CF-30, CF-31, CF-35, CF-36.
- [ ] **CF-42 (M)** — Reconciliar el cierre final. Dep.: CF-41.

- [ ] **Checkpoint CF-40–42** — evidencia por ID, verificación focal, validador documental; tipos/lint/build si cambió código. Registrar fallos y próximos hijos sin ampliar el alcance de aceptación.


**Puerta final:** CF-42 conserva como pendientes las filas no demostradas. El piloto requiere también prerrequisitos QSR de las capacidades habilitadas. No equiparar 214 registros aceptados con 239 filas operativamente aceptadas.
