# Implementation Plan: Remediación de Auditoría ICP — Pulso HORECA

## Overview

Este plan descompone en tareas pequeñas, verificables y ordenadas por dependencias la remediación completa de los hallazgos detectados en la auditoría de alineación ICP (`auditoria-icp-modulos.md`). El objetivo es llevar Pulso HORECA de su madurez actual (5.3/10) a un estado apto para pilotos controlados (al cerrar **Ola 1 — P0**) y operación comercial completa para grupos restauranteros mexicanos de 3–15 sucursales (al cerrar **Ola 2 — Operación de Campo** y **Ola 3 — Brechas Comerciales MX**).

## Architecture Decisions

- **Seguridad multi-tenant primero (Fail-Fast):** Ninguna mejora funcional entra antes de cerrar las fugas cross-tenant, restaurar el acceso del rol `OWNER` y sellar el aislamiento por sucursal (`branchId`).
- **Una sola fuente de verdad (One Platform, One Truth):** WhatsApp debe invocar los mismos motores server-side que Web (`VerificationEngine`, `WorkflowExecutionService`, `IncidentEngine` y Outbox), eliminando llamadas HTTP loopback sin sesión y lógicas duplicadas.
- **Integridad monetaria y legal estricta:** Todo dinero se mantiene en centavos enteros (`* 100`), se prohíbe fabricar datos (`Math.random()`) en documentos legales y toda exportación/tesorería de nómina consume el snapshot aprobado de `payroll-snapshot-service`.
- **Zona horaria operativa explícita:** Turnos, cortes de caja y Smart Links evalúan fechas con la zona horaria de la sucursal (`America/Mexico_City` por defecto), nunca en UTC crudo.
- **Ingesta POS por Resend Inbound (CC/BCC):** Subdominio dedicado `@cortes.pulso.mx` con formato `<slugEmpresa>+<branchCode>@cortes.pulso.mx` (y fallback `<slugEmpresa>@cortes.pulso.mx` deduciendo sucursal del remitente dentro de la misma empresa), leyendo el destinatario desde el *envelope* para soportar CC y CCO (BCC).
- **CSD/FIEL multi-tenant:** Almacenamiento cifrado con AES-256-GCM en Postgres (Neon) usando llave maestra en `.env`, sin depender del fallback local de R2.
- **Alcance de nómina en Ola 3:** Nómina por sucursal/periodicidad (`WEEKLY`/`BIWEEKLY`) e ISN estatal por sucursal; el complemento en efectivo fuera de timbrado IMSS se pospone fuera de Ola 3.
- **Gestor de paquetes y verificación:** Todos los comandos usan `pnpm` (`pnpm test:unit`, `pnpm test:integration`, `pnpm run build`, `pnpm run lint`).

## Dependency Graph

```text
[Ola 1A: RBAC OWNER + Tenant/Branch Scope (T1–T8)]
        │
        ├──► [Ola 1B: 3-Way Match, Caja Chica, Propinas, Payroll Snapshot (T9–T12)]
        │           │
        │           └──► CHECKPOINT 2: Piloto Controlado Web
        │
        ├──► [Ola 2A: WhatsApp E2E, AI Verifications UI, Workflows/Cron (T13–T17)]
        │           │
        │           └──► [Ola 2B: Turnos MX/LFT, Breaks/OT, Inventario FEFO/Merma (T18–T21)]
        │                       │
        │                       └──► CHECKPOINT 4: Operación Diaria en Piso
        │
        └──► [Ola 3: Fiscal/CFDI MX, IDSE DISPMAG, Finiquito, POS→Sales, Bancos/Agregadores, Dossier (T22–T29)]
                    │
                    └──► CHECKPOINT 5: Listo para Venta Comercial ICP
```

---

## Detailed Task Breakdown

### Phase 1: Ola 1A — Seguridad Multi-Tenant, RBAC y Desbloqueo de `OWNER` (P0)

## Task 1: Desbloquear rol `OWNER`, `functionalProfile` y candado de sucursal base

**Description:** Restaurar el acceso del usuario principal del ICP (`OWNER`) en los guards de gestión e IMSS, exponer `functionalProfile` en la sesión de `better-auth` para que SSR/proxy respeten perfiles (`FINANZAS`/`COMPRAS`/`RH`), y asegurar que `READONLY` y `EMPLEADO` no evadan el filtro de sucursal en `lib/tenant-context.ts`.

**Acceptance criteria:**
- [ ] `'OWNER'` está incluido en `MANAGEMENT_ROLES` (`lib/rbac/require-role.ts`) y en `canConfigureImss`, `imssAccess` e `imssConfigAccess` (`lib/services/compliance/imss-http.ts`).
- [ ] `lib/auth.ts` expone `functionalProfile` dentro de `additionalFields` de usuario en sesión.
- [ ] `lib/tenant-context.ts` aplica restricción de sucursal para roles `READONLY` y `EMPLEADO` además de `GERENTE`/`SUPERVISOR`.

**Verification:**
- [ ] Tests pass: `pnpm test:unit lib/rbac/__tests__/owner-api-coverage.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Iniciar sesión como `OWNER` y verificar acceso sin 403/redirect a `/dashboard/operations`, `/dashboard/labor` y `/api/imss/*`.

**Dependencies:** None

**Files likely touched:**
- `lib/rbac/require-role.ts`
- `lib/services/compliance/imss-http.ts`
- `lib/auth.ts`
- `lib/tenant-context.ts`
- `lib/rbac/__tests__/owner-api-coverage.test.ts`

**Estimated scope:** Medium (5 files)

---

## Task 2: Cerrar fugas cross-tenant en endpoints de Analytics

**Description:** Filtrar por `companyId`/`tenantId` las consultas de empleados en `/api/analytics/employees`, eliminar las métricas mock hardcodeadas (L187–193), y validar pertenencia de `?branchId=` al tenant autenticado en `branch-performance` y `temperature-monitoring` para todos los roles (incluidos `OWNER`/`ADMIN`).

**Acceptance criteria:**
- [ ] `/api/analytics/employees` filtra `employeeProfiles` y `employeeOffboarding` por `auth.tenantId` y calcula o devuelve `null`/cero honesto en lugar de constantes mock.
- [ ] `/api/analytics/branch-performance` y `/api/analytics/temperature-monitoring` rechazan con `403`/`404` cualquier `branchId` perteneciente a otra empresa.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/analytics`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Consultar los 3 endpoints con `branchId` de otro tenant y confirmar rechazo `403`/`404`.

**Dependencies:** Task 1

**Files likely touched:**
- `app/api/analytics/employees/route.ts`
- `app/api/analytics/branch-performance/route.ts`
- `app/api/analytics/temperature-monitoring/route.ts`
- `tests/unit/analytics/tenant-isolation.test.ts`

**Estimated scope:** Medium (4 files)

---

## Task 3: Cerrar fugas en Expediente y Reportes NOM-251/NOM-035 y eliminar `Math.random()`

**Description:** Añadir RBAC y aislamiento por empresa/sucursal en `/api/expediente`, propagar y filtrar `companyId` en `ComplianceReportService` para evitar descargas PDF cross-tenant en `nom-251` y `nom-035`, y eliminar por completo la generación aleatoria de puntajes (`Math.random()`) en el PDF oficial de NOM-035 reemplazándola por un estado honesto `SIN_DATOS`.

**Acceptance criteria:**
- [ ] `/api/expediente` filtra sucursales y empleados por `companyId` + branch scope, y bloquea con `403` que `EMPLEADO` vea RFC/CURP/NSS de terceros.
- [ ] `ComplianceReportService` valida `companyId` en todas sus queries; `/api/reports/nom-251` y `/api/reports/nom-035` rechazan `branchId` ajeno.
- [ ] `ComplianceReportService` no contiene `Math.random()`; cuando no hay encuestas NOM-035, el PDF declara explícitamente `SIN_DATOS` y no emite puntajes inventados.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/compliance`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Descargar PDF NOM-035 en una sucursal sin encuestas y verificar que muestre `SIN_DATOS`.

**Dependencies:** Task 1

**Files likely touched:**
- `app/api/expediente/route.ts`
- `lib/services/ComplianceReportService.ts`
- `app/api/reports/nom-251/route.ts`
- `app/api/reports/nom-035/route.ts`

**Estimated scope:** Medium (4 files)

---

## Task 4: Corregir IDOR, bug SQL y PDF corrupto en `/api/sat/certificates`

**Description:** Asegurar `/api/sat/certificates` con verificación de rol/tenant (`companyId`), corregir la consulta SQL que referencia `users.companyId` sobre la tabla `companies`, y reparar la generación del PDF para incluir montos reales y codificación UTF-8 limpia sin caracteres corruptos.

**Acceptance criteria:**
- [ ] `/api/sat/certificates` exige RBAC adecuado y verifica que `userId` pertenezca al `companyId` de la sesión.
- [ ] La consulta a `companies` usa la columna correcta (`companies.id`) y no falla en tiempo de ejecución.
- [ ] El PDF generado incluye los montos del certificado y no contiene caracteres corruptos.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/finance/sat-certificates.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Generar constancia para un empleado del mismo tenant (200 con montos legibles) y para un empleado de otro tenant (403/404).

**Dependencies:** Task 1

**Files likely touched:**
- `app/api/sat/certificates/route.ts`
- `tests/unit/finance/sat-certificates.test.ts`

**Estimated scope:** Small (2 files)

---

## Task 5: Resolver colisión cross-tenant en ingesta de email POS (`pos-ingest`) con Resend Inbound CC/BCC

**Description:** Restringir la resolución de sucursales en `/api/integrations/email/pos-ingest` para identificar primero la empresa desde el destinatario *envelope* de Resend Inbound (`<slugEmpresa>+<branchCode>@cortes.pulso.mx` o `<slugEmpresa>@cortes.pulso.mx`, compatible con Para/CC/BCC) y luego buscar la sucursal filtrando estrictamente por `companyId` + `branchCode`, evitando que dos cadenas con `SUC01` mezclen ventas e inventario.

**Acceptance criteria:**
- [ ] Extrae `companySlug` y `branchCode` desde `envelopeTo` / `to` (soportando CC y BCC) y resuelve `companyId` antes de consultar `branches`.
- [ ] La búsqueda de sucursal filtra siempre por `and(eq(branches.companyId, companyId), ilike(branches.code, branchCode))` (o deduce sucursal única del remitente dentro de `companyId` cuando no hay `+branchCode`).
- [ ] Si un correo entrante no puede asociarse inequívocamente a un tenant único, el endpoint rechaza con error controlado (`400`/`404`) sin escribir datos.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/integrations/pos-ingest-tenant.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Simular dos empresas con sucursal `SUC01` y comprobar que el correo aterriza exclusivamente en la empresa correspondiente.

**Dependencies:** None

**Files likely touched:**
- `app/api/integrations/email/pos-ingest/route.ts`
- `tests/unit/integrations/pos-ingest-tenant.test.ts`

**Estimated scope:** Small (2 files)

---

## Task 6: Cerrar IDORs multi-tenant en endpoints de RH (`shifts`, `breaks`, `overtime`)

**Description:** Validar que `branchId`, `sessionId` y `userId` en `/api/shifts`, `/api/breaks` y `/api/overtime/requests` pertenezcan al `companyId` (y sucursales permitidas) del usuario autenticado antes de leer o mutar registros.

**Acceptance criteria:**
- [ ] `/api/shifts`, `/api/breaks` y `/api/overtime/requests` rechazan con `403`/`404` cualquier operación sobre `branchId`, `sessionId` o `userId` de otra empresa.
- [ ] Los roles restringidos por sucursal (`GERENTE`/`SUPERVISOR`) solo pueden operar sobre sus sucursales asignadas.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/labor/hr-idor.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Intentar aprobar un overtime o cerrar un break de otro tenant y confirmar respuesta `403`/`404`.

**Dependencies:** Task 1

**Files likely touched:**
- `app/api/shifts/route.ts`
- `app/api/breaks/route.ts`
- `app/api/overtime/requests/route.ts`
- `tests/unit/labor/hr-idor.test.ts`

**Estimated scope:** Medium (4 files)

---

## Task 7: Aplicar branch scope y RBAC en Protección Civil `[id]` y NOM-035/Action Plans

**Description:** Cerrar el acceso sin filtro de sucursal en las rutas de detalle `[id]` de Protección Civil (`drills`, `exits`, `extinguishers`), en `compliance/nom-035/action-plan` y en `compliance/action-plans/[id]/lifecycle`.

**Acceptance criteria:**
- [ ] Las rutas `[id]` de `drills`, `exits` y `extinguishers` verifican pertenencia a `companyId` y al conjunto de sucursales visibles del usuario.
- [ ] `nom-035/action-plan` y `action-plans/[id]/lifecycle` aplican RBAC y branch scope consistentes con `lib/tenant-context.ts`.

**Verification:**
- [ ] Tests pass: `pnpm test:unit lib/rbac/__tests__/resource-scope.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Como `GERENTE` de Sucursal A, intentar editar un extintor o plan de acción de Sucursal B y confirmar `403`/`404`.

**Dependencies:** Task 1

**Files likely touched:**
- `app/api/civil-protection/drills/[id]/route.ts`
- `app/api/civil-protection/exits/[id]/route.ts`
- `app/api/civil-protection/extinguishers/[id]/route.ts`
- `app/api/compliance/nom-035/action-plan/route.ts`
- `app/api/compliance/action-plans/[id]/lifecycle/route.ts`

**Estimated scope:** Medium (5 files)

---

## Task 8: Aplicar branch scope y RBAC en lectura operativa y analítica restante

**Description:** Asegurar que los endpoints de consulta de historial de workflows, estado corporativo de cumplimiento, analítica de cumplimiento/predicciones y estadísticas de equipos respeten el alcance de sucursales del usuario autenticado.

**Acceptance criteria:**
- [ ] Los 5 endpoints aplican `getAllowedBranchIds` / `lib/tenant-context.ts` y nunca devuelven registros de sucursales no autorizadas.
- [ ] Un `GERENTE` que pasa `?branchId=<otra-sucursal>` recibe `403` o resultado vacío acotado a su sucursal.

**Verification:**
- [ ] Tests pass: `pnpm test:unit lib/rbac/__tests__/request-branch-scope.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Probar los 5 endpoints como `GERENTE` vs `OWNER` y verificar el filtrado correcto.

**Dependencies:** Task 1

**Files likely touched:**
- `app/api/workflows/history/route.ts`
- `app/api/compliance/corporate-status/route.ts`
- `app/api/analytics/compliance/route.ts`
- `app/api/analytics/predictions/route.ts`
- `app/api/equipment/stats/route.ts`

**Estimated scope:** Medium (5 files)

---

### Checkpoint 1: Seguridad Multi-Tenant y Desbloqueo `OWNER` (After Tasks 1–8)
- [ ] `pnpm test:unit` pasa al 100%
- [ ] `pnpm run build` compila sin errores
- [ ] `OWNER` accede a IMSS y a todas las vistas de gestión sin 403/redirects
- [ ] Cero fugas cross-tenant y branch scope verificado entre Sucursal A y Sucursal B
- [ ] Revisión humana antes de pasar a Phase 2

---

### Phase 2: Ola 1B — Integridad Financiera, Propinas y Pipeline de Nómina (P0)

## Task 9: Corregir `perform3WayMatch` para validar contra `receivedQty`

**Description:** Modificar `perform3WayMatch` en `lib/services/invoice-matching-service.ts` para que compare `invoicedQty` contra `receivedQty` (además de detectar desviaciones frente a `orderedQty`), evitando marcar *perfect match* cuando el proveedor entrega menos mercancía de la facturada.

**Acceptance criteria:**
- [ ] Si `orderedQty = 100`, `receivedQty = 60` e `invoicedQty = 100`, el resultado es discrepancia de cantidad (`QUANTITY_MISMATCH` o equivalente) y nunca *perfect match*.
- [ ] Si `receivedQty === invoicedQty` dentro de la tolerancia configurada, el match aprueba correctamente.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/inventory/invoice-matching.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Ejecutar caso 100 pedido / 60 recibido / 100 facturado y verificar bloqueo de pago.

**Dependencies:** None

**Files likely touched:**
- `lib/services/invoice-matching-service.ts`
- `tests/unit/inventory/invoice-matching.test.ts`

**Estimated scope:** Small (2 files)

---

## Task 10: Endurecer política y API de Caja Chica

**Description:** Exigir `evidenceUrl` (foto de ticket) en retiros/gastos de caja chica según política, impedir auto-aprobación (`registeredBy === approvedBy`) y bloquear movimientos en periodos contables cerrados (`isPeriodClosed`).

**Acceptance criteria:**
- [ ] Retiros sin `evidenceUrl` válido son rechazados con `400`.
- [ ] El usuario que registra un retiro no puede aprobarlo (`403` SoD).
- [ ] Movimientos con fecha en un periodo cerrado son rechazados con `409`.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/finance/petty-cash-policy.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Intentar registrar retiro sin foto y auto-aprobar en `/api/petty-cash`; confirmar rechazos.

**Dependencies:** Task 1

**Files likely touched:**
- `lib/finance/petty-cash-policy.ts`
- `app/api/petty-cash/route.ts`
- `tests/unit/finance/petty-cash-policy.test.ts`

**Estimated scope:** Small (3 files)

---

## Task 11: Corregir reparto de propinas (`propinas-service`)

**Description:** Invertir el filtro de roles en `lib/services/propinas-service.ts` para incluir al personal operativo (`EMPLEADO`) en lugar de solo mandos, calcular horas reales trabajadas desde `shiftSessions` y distribuir determinísticamente los centavos residuales para que la suma repartida sea exactamente igual al pool total.

**Acceptance criteria:**
- [ ] El reparto incluye usuarios con rol `EMPLEADO` (meseros/cocina/barra) elegibles en la sucursal y periodo.
- [ ] Las horas trabajadas provienen de `shiftSessions` reales del periodo.
- [ ] La suma de centavos asignados a todos los empleados es estrictamente igual al total del pool (cero centavos evaporados).

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/labor/propinas-service.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Repartir $1,000.00 MXN (100,000 centavos) entre 3 empleados y verificar que la suma de asignaciones sea exactamente 100,000 centavos.

**Dependencies:** Task 6

**Files likely touched:**
- `lib/services/propinas-service.ts`
- `tests/unit/labor/propinas-service.test.ts`

**Estimated scope:** Small (2 files)

---

## Task 12: Conectar `POST /api/payroll/run` con `payroll-snapshot-service`

**Description:** Integrar la persistencia del `ordinarySnapshot` (borrador y aprobación) dentro del flujo de `POST /api/payroll/run` y `payroll-service.ts` para que `/api/payroll/export` y la sincronización con Tesorería lean el snapshot sin lanzar `409 Conflict`.

**Acceptance criteria:**
- [ ] Al ejecutar `POST /api/payroll/run` se genera y persiste el `ordinarySnapshot` mediante `payroll-snapshot-service`.
- [ ] Al aprobar la corrida, `GET /api/payroll/export` y `payroll-treasury-service` retornan `200` con los totales consistentes (no `409`).
- [ ] Los tests de integración existentes de snapshot de nómina continúan pasando.

**Verification:**
- [ ] Tests pass: `pnpm test:integration tests/integration/payroll-nom03-snapshot-db.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Correr nómina, aprobar y exportar CSV/Tesorería extremo a extremo sin 409.

**Dependencies:** Task 1

**Files likely touched:**
- `app/api/payroll/run/route.ts`
- `lib/services/payroll-service.ts`
- `lib/services/payroll-snapshot-service.ts`

**Estimated scope:** Medium (3 files)

---

### Checkpoint 2: Hotfixes P0 Completos — Apto para Piloto Controlado Web (After Tasks 9–12)
- [ ] `pnpm test:unit` y `pnpm test:integration` pasan en todos los suites modificados
- [ ] `pnpm run build` y `pnpm run lint` limpios
- [ ] Flujo financiero crítico verificado: 3-Way Match, Caja Chica, Propinas y Nómina → Exportación/Tesorería
- [ ] Revisión humana para autorizar pilotos controlados por web y pasar a Ola 2

---

### Phase 3: Ola 2A — Operación de Campo: WhatsApp, Verificaciones IA y Workflows (P1)

## Task 13: Reparar máquina de estados y envío de respuestas en WhatsApp Router

**Description:** Corregir los 4 defectos críticos de `workflow-state-manager.ts` (estado inicial `WAITING_EVIDENCE` cuando el paso 1 pide foto, filtro por `status` en `getState`, `updateState` por `id` en lugar de todo el teléfono, y operador `lt` en `cleanupExpiredStates`), enviar efectivamente `result.reply` al empleado desde `whatsapp-router`, y reemplazar el `sessionId: 'default'` hardcodeado por resolución multi-tenant de sesión WHAPI.

**Acceptance criteria:**
- [ ] `whatsapp-router` envía `result.reply` por WhatsApp cuando un workflow o evidencia genera respuesta.
- [ ] `getState` filtra estados activos, `updateState` solo muta el registro por `id` y `cleanupExpiredStates` expira únicamente sesiones con `expiresAt < now`.
- [ ] La sesión WHAPI se resuelve por `companyId`/`branchId` sin hardcodear `'default'`.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/whatsapp/workflow-state-manager.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Simular webhook de inicio de checklist y envío de foto en paso 1; verificar que el usuario recibe respuesta de confirmación.

**Dependencies:** Task 1

**Files likely touched:**
- `lib/whatsapp/workflow-state-manager.ts`
- `lib/whatsapp/message-router.ts`
- `lib/inngest/functions/whatsapp-router.ts`
- `tests/unit/whatsapp/workflow-state-manager.test.ts`

**Estimated scope:** Medium (4 files)

---

## Task 14: Reemplazar auto-aprobación 401 en `evidence-processor` y conectar cierre a `WorkflowExecutionService`

**Description:** Eliminar la llamada HTTP sin sesión a `/api/ai/verify` en `lib/whatsapp/evidence-processor.ts` (que provocaba 401 y auto-aprobación con `confidence: 0.7`) invocando directamente `VerificationEngine` server-side, y enrutar el cierre del último paso a través de `WorkflowExecutionService` para marcar `COMPLETED`, ejecutar `IncidentEngine` y disparar eventos Outbox.

**Acceptance criteria:**
- [ ] `evidence-processor` invoca `VerificationEngine.evaluate` server-side con la configuración del tenant; ante error real de IA marca para revisión manual (nunca auto-aprueba).
- [ ] Al completar el último paso por WhatsApp, la instancia pasa a `COMPLETED`, corre `IncidentEngine` y emite eventos al Outbox igual que en Web.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/whatsapp/evidence-processor.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Completar un workflow con falla de evidencia por WhatsApp y verificar creación de incidente en dashboard.

**Dependencies:** Task 13

**Files likely touched:**
- `lib/whatsapp/evidence-processor.ts`
- `lib/services/workflow-execution-service.ts`
- `tests/unit/whatsapp/evidence-processor.test.ts`

**Estimated scope:** Medium (3 files)

---

## Task 15: Reparar Smart Links públicos y de Corte de Caja

**Description:** Corregir `/api/workflows/public/[token]` para resolver identidad/rol del ejecutor desde el token firmado en lugar de `const currentUser = null`, y reparar `/api/workflows/smart-links/corte-caja` para operar sin login web, clasificar el turno usando la zona horaria de la sucursal (`America/Mexico_City`) y convertir pesos a centavos (`* 100`).

**Acceptance criteria:**
- [ ] `/api/workflows/public/[token]` permite ejecutar workflows con `requiredRole` cuando el token firmado autoriza ese rol.
- [ ] `/api/workflows/smart-links/corte-caja` funciona con token sin sesión web, usa timezone de sucursal y guarda montos en centavos enteros (`pesos * 100`).

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/workflows/smart-links.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Enviar un corte de caja de $1,250.50 MXN a las 21:00 hora CDMX vía Smart Link y verificar `125050` centavos y turno nocturno/vespertino correcto.

**Dependencies:** Task 1

**Files likely touched:**
- `app/api/workflows/public/[token]/route.ts`
- `app/api/workflows/smart-links/corte-caja/route.ts`
- `tests/unit/workflows/smart-links.test.ts`

**Estimated scope:** Small (3 files)

---

## Task 16: Conectar acciones reales en `/dashboard/ai-verifications`

**Description:** Reemplazar el `useState` local mock y `toast.info` en `/dashboard/ai-verifications/page.tsx` por mutaciones reales persistidas en base de datos (aprobar manualmente y solicitar nueva foto notificando por WhatsApp), aplicando branch scope en el listado y en la mutación.

**Acceptance criteria:**
- [ ] "Aprobar manualmente" persiste la aprobación en DB con auditoría (`reviewedBy`, `reviewedAt`) y sobrevive a recarga de página.
- [ ] "Solicitar nueva foto" marca el paso como rechazado/pendiente de evidencia y dispara notificación real al empleado.
- [ ] La bandeja y el endpoint filtran por `companyId` y sucursales permitidas del usuario.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/workflows/ai-verifications-api.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Aprobar una evidencia en `/dashboard/ai-verifications`, recargar la página y verificar que el estado persiste.

**Dependencies:** Task 1, Task 13

**Files likely touched:**
- `app/dashboard/ai-verifications/page.tsx`
- `app/api/ai/verify/route.ts`
- `tests/unit/workflows/ai-verifications-api.test.ts`

**Estimated scope:** Medium (3 files)

---

## Task 17: Corregir bugs de motor de workflows, recordatorios y escalación de incidentes

**Description:** Corregir en `workflow-execution-service.ts` el sobrescrito de `startedAt`, el atascamiento cuando el último paso es `SKIPPED`/`FAILED` y la pre-siembra de `step.metadata` en `value`; resolver el 404 en el primer lanzamiento de Recepción v3 en `execute/route.ts`; ajustar `cron-workflow-reminders` a ventana/frecuencia de 5 minutos incluyendo `IN_PROGRESS`; y en `incident-escalation.ts` escalar a `OWNER` si no hay supervisor y mostrar el nombre de sucursal en vez del UUID.

**Acceptance criteria:**
- [ ] `startedAt` se fija una sola vez; instancias cuyo último paso es `SKIPPED` o `FAILED` cierran correctamente; `value` inicia vacío sin contaminarse con `metadata`.
- [ ] Primer lanzamiento de Recepción v3 responde `200`/`201` (no `404`).
- [ ] `cron-workflow-reminders` corre cada 5 minutos (`*/5 * * * *`) y cubre estados `PENDING` e `IN_PROGRESS`.
- [ ] `incident-escalation` escala a `OWNER` cuando no existe supervisor en la sucursal e incluye `branch.name` legible en el mensaje.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/workflows/execution-and-escalation.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Disparar escalación en sucursal sin supervisor y confirmar envío al `OWNER` con nombre de sucursal.

**Dependencies:** Task 1

**Files likely touched:**
- `lib/services/workflow-execution-service.ts`
- `app/api/workflows/execute/route.ts`
- `lib/cron/workflow-reminders.ts`
- `lib/inngest/functions/incident-escalation.ts`

**Estimated scope:** Medium (4 files)

---

### Checkpoint 3: Operación de Campo WhatsApp + Workflows E2E (After Tasks 13–17)
- [ ] `pnpm test:unit` pasa al 100%
- [ ] `pnpm run build` compila sin errores
- [ ] Flujo completo WhatsApp → Foto → `VerificationEngine` → Cierre → Incidente → Bandeja `/dashboard/ai-verifications` funciona extremo a extremo
- [ ] Smart Links funcionan sin login web

---

### Phase 4: Ola 2B — Turnos MX, Asistencia e Integridad de Inventario (P1)

## Task 18: Corregir turnos nocturnos/UTC, jornadas LFT y query SQL en `shift-service-extended`

**Description:** Reemplazar cálculos de fecha UTC en `shift-service.ts` por la zona horaria de la sucursal (`America/Mexico_City`), actualizar `shift-rules.ts` para aplicar jornadas diurna (8h), mixta (7.5h) y nocturna (7h) del Art. 61 LFT con detección correcta de solapamiento tras medianoche, y corregir la query `sql.raw` con `$1,$2` en `shift-service-extended.ts`.

**Acceptance criteria:**
- [ ] Turnos después de las 18:00h hora CDMX se registran en el día operativo correcto de la sucursal.
- [ ] `shift-rules.ts` valida límites 8h/7.5h/7h según tipo de jornada LFT y detecta solapamientos que cruzan las 00:00.
- [ ] `shift-service-extended.ts` ejecuta consultas parametrizadas Drizzle sin error SQL.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/labor/shift-rules-mx.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Crear turno 22:00–05:00 y comprobar clasificación nocturna (7h) y sin desfase de fecha.

**Dependencies:** Task 6

**Files likely touched:**
- `lib/services/shift-service.ts`
- `lib/services/shift-rules.ts`
- `lib/services/shift-service-extended.ts`
- `tests/unit/labor/shift-rules-mx.test.ts`

**Estimated scope:** Medium (4 files)

---

## Task 19: Sincronizar `breaks` y `overtime` hacia `shiftSessions`

**Description:** Actualizar `PUT /api/breaks` para recalcular y persistir `shiftSessions.totalBreakMinutes`, y actualizar la aprobación en `/api/overtime/requests` para reflejar los minutos aprobados en `shiftSessions.overtimeMinutes`, cerrando la desconexión entre asistencia y nómina.

**Acceptance criteria:**
- [ ] Cerrar un break en `PUT /api/breaks` actualiza `shiftSessions.totalBreakMinutes` en la misma transacción.
- [ ] Aprobar una solicitud en `/api/overtime/requests` actualiza `shiftSessions.overtimeMinutes`.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/labor/attendance-sync.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Registrar y cerrar un descanso de 30 min y aprobar 1h extra; verificar campos en `shiftSessions`.

**Dependencies:** Task 6, Task 18

**Files likely touched:**
- `app/api/breaks/route.ts`
- `app/api/overtime/requests/route.ts`
- `tests/unit/labor/attendance-sync.test.ts`

**Estimated scope:** Small (3 files)

---

## Task 20: Corregir merma FEFO sin `batchId`, doble descuento en tránsito y recepción en cuarentena

**Description:** Hacer que `/api/inventory/waste` consuma lotes vía FEFO (`FOR UPDATE`) cuando `batchId` no se envía, eliminar el doble descuento en destino para merma en tránsito en `inventory-service.ts`, y corregir `receiving-service.ts` para que recepciones en cuarentena no sumen a la OC ni actualicen `lastCost`, no sobrescriban `invoice_lines`, y fallen explícitamente si falta conversión de unidades.

**Acceptance criteria:**
- [ ] Merma sin `batchId` descuenta `inventory_batches` en orden FEFO manteniendo kardex y stock vivo 100% cuadrados.
- [ ] Merma en tránsito registra el impacto neto una sola vez en destino.
- [ ] Recepción en cuarentena no incrementa cantidad recibida de OC ni altera `lastCost`; falta de conversión de unidad lanza error explícito.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/inventory/waste-and-receiving.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Registrar merma sin `batchId` y verificar decremento en `inventory_batches`.

**Dependencies:** Task 9

**Files likely touched:**
- `app/api/inventory/waste/route.ts`
- `lib/services/inventory-service.ts`
- `lib/services/receiving-service.ts`
- `tests/unit/inventory/waste-and-receiving.test.ts`

**Estimated scope:** Medium (4 files)

---

## Task 21: Deduplicar alertas de stock bajo y corregir sugerencias de producción

**Description:** Añadir deduplicación por `(branchId, itemId)` y filtrado de destinatarios por sucursal en `stock-alert-service.ts` para detener el spam cada 6h, y corregir `production-service.ts` para que reste el stock disponible del platillo/subreceta preparado (no de ingredientes crudos) al calcular la cantidad sugerida a producir.

**Acceptance criteria:**
- [ ] `stock-alert-service` no reenvía alertas idénticas dentro de la ventana de cooldown y solo notifica a gerentes de la sucursal afectada.
- [ ] `production-service` sugiere producción positiva cuando hay pronóstico y 0 unidades preparadas en línea, independientemente del stock de materia prima.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/inventory/stock-alerts-production.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Ejecutar alerta de stock dos veces seguidas y confirmar que la segunda es deduplicada.

**Dependencies:** None

**Files likely touched:**
- `lib/services/stock-alert-service.ts`
- `lib/services/production-service.ts`
- `tests/unit/inventory/stock-alerts-production.test.ts`

**Estimated scope:** Small (3 files)

---

### Checkpoint 4: Operación Diaria de Turnos e Inventario Verificada (After Tasks 18–21)
- [ ] `pnpm test:unit` pasa al 100%
- [ ] `pnpm run build` y `pnpm run lint` limpios
- [ ] Turnos nocturnos MX, breaks/overtime sincronizados, merma FEFO y producción verificados
- [ ] Revisión humana antes de iniciar Ola 3 (Brechas Comerciales MX)

---

### Phase 5: Ola 3 — Cierre de Brechas Comerciales ICP México (P2)

## Task 22: Soportar IEPS y retenciones ISR/IVA en `operating-cfdi-parser`

**Description:** Extender `lib/services/operating-cfdi-parser.ts` para parsear y validar correctamente CFDIs 4.0 con IEPS (bebidas alcohólicas, refrescos) y retenciones de ISR/IVA (rentas persona física, honorarios, fletes) sin rechazarlos por descuadre de totales.

**Acceptance criteria:**
- [ ] CFDIs reales con IEPS trasladado pasan validación y exponen desglose `iepsCents`.
- [ ] CFDIs con retenciones de ISR e IVA concilian `subtotal + traslados - retenciones = total`.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/finance/operating-cfdi-parser.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Subir XML CFDI 4.0 con IEPS y XML con retenciones en vista de gastos y verificar vista previa exacta.

**Dependencies:** None

**Files likely touched:**
- `lib/services/operating-cfdi-parser.ts`
- `tests/unit/finance/operating-cfdi-parser.test.ts`

**Estimated scope:** Small (2 files)

---

## Task 23: Gestión multi-tenant de CSD/FIEL y habilitación controlada de Buzón SAT

**Description:** Eliminar el cableado a RFC/CSD de prueba en `lib/services/fiscal-service.ts` para cargar credenciales fiscales por `companyId` desde configuración segura del tenant, y reemplazar el bloqueo duro de entorno en `lib/fiscal/buzon-access.ts` por feature flag / validación de credenciales configuradas por empresa.

**Acceptance criteria:**
- [ ] `fiscal-service` usa RFC y CSD configurados para el `companyId` (falla con error accionable si faltan, sin caer silenciosamente a datos de sandbox en producción).
- [ ] `buzon-access.ts` permite acceso en producción cuando la empresa tiene credenciales válidas y permiso RBAC.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/finance/fiscal-service-tenant.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Verificar que una empresa sin CSD configurado recibe error claro en lugar de timbrar con RFC de prueba.

**Dependencies:** Task 1

**Files likely touched:**
- `lib/services/fiscal-service.ts`
- `lib/fiscal/buzon-access.ts`
- `tests/unit/finance/fiscal-service-tenant.test.ts`

**Estimated scope:** Small (3 files)

---

## Task 24: Implementar layout oficial IDSE DISPMAG (168 bytes) y tope SDI 25 UMAs

**Description:** Reescribir `renderIdse` en `lib/services/compliance/imss-parser.ts` para emitir el formato oficial DISPMAG de ancho fijo (168 caracteres por línea, sin pipes, respetando orden `apellido paterno / materno / nombre`) y actualizar `calculateSDI` en `imss-rules.ts` para aplicar el tope legal de 25 UMAs y soporte de salario mixto/variable.

**Acceptance criteria:**
- [ ] Cada línea generada por `renderIdse` mide exactamente 168 caracteres según especificación DISPMAG (sin delimitadores `|`).
- [ ] Los apellidos y nombre se colocan en las posiciones oficiales sin inversión.
- [ ] `calculateSDI` topa el resultado en `25 * UMA_DIARIA` y soporta componente variable.

**Verification:**
- [ ] Tests pass: `pnpm test:unit lib/services/compliance/imss-parser.test.ts lib/services/compliance/imss-rules.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Exportar archivo IDSE de prueba y validar longitud de 168 bytes por línea.

**Dependencies:** Task 1

**Files likely touched:**
- `lib/services/compliance/imss-parser.ts`
- `lib/services/compliance/imss-rules.ts`
- `lib/services/compliance/imss-parser.test.ts`
- `lib/services/compliance/imss-rules.test.ts`

**Estimated scope:** Medium (4 files)

---

## Task 25: Completar cálculo legal de finiquito (renuncia voluntaria vs despido)

**Description:** Actualizar `lib/services/ai-severance-calculator.ts` para distinguir explícitamente renuncia voluntaria vs despido injustificado/justificado, usar `unpaidVacationDays` y `proportionalAguinaldoDays`, aplicar la regla de 15 años de antigüedad para prima de antigüedad en renuncia (Art. 162-III LFT) y calcular retención ISR Art. 95 cuando aplique.

**Acceptance criteria:**
- [ ] Renuncia voluntaria con <15 años no incluye 3 meses de indemnización ni prima de antigüedad; con >=15 años sí incluye prima de antigüedad topada a 2 salarios mínimos.
- [ ] Incluye días de vacaciones no pagadas, prima vacacional y aguinaldo proporcional reales.
- [ ] Calcula ISR de separación conforme al Art. 95 LISR.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/labor/severance-calculator.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Comparar escenario de renuncia (3 años) vs despido injustificado (3 años) y validar desglose.

**Dependencies:** None

**Files likely touched:**
- `lib/services/ai-severance-calculator.ts`
- `tests/unit/labor/severance-calculator.test.ts`

**Estimated scope:** Small (2 files)

---

## Task 26: Conectar cortes POS (`daily_sales_cuts`) con `sales_entries` y arqueo vía `PATCH`

**Description:** Crear el puente de sincronización entre `daily_sales_cuts` (subida de archivo POS) y `sales_entries` para que el P&L y Food Cost usen ventas reales sin doble captura, añadir un endpoint `PATCH` para capturar `cashCountedCents` (arqueo) en cortes subidos por archivo, y aplicar validación de periodo cerrado incluso si el módulo contable completo está apagado.

**Acceptance criteria:**
- [ ] Subir un corte POS en `/api/sales/cuts/upload` alimenta o vincula `sales_entries` sin duplicar ventas.
- [ ] Existe `PATCH` para registrar `cashCountedCents` y recalcular diferencia de caja.
- [ ] Cortes en periodos cerrados son rechazados independientemente del flag de contabilidad.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/finance/sales-cut-bridge.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Subir corte POS, capturar arqueo vía `PATCH` y verificar que el P&L refleja ventas reales.

**Dependencies:** Task 10

**Files likely touched:**
- `app/api/sales/cuts/upload/route.ts`
- `lib/services/accounting/sales-cut-capture.ts`
- `app/api/sales/cuts/[id]/route.ts`
- `tests/unit/finance/sales-cut-bridge.test.ts`

**Estimated scope:** Medium (4 files)

---

## Task 27: Parser bancario MX (`Cargo`/`Abono`) y conciliación de agregadores Art. 113-A

**Description:** Extender el parser de estados de cuenta bancarios para soportar columnas separadas `Cargo`/`Abono` y encabezados previos típicos de BBVA, Banorte y Santander, y ampliar el modelo de conciliación de agregadores (Rappi/Uber/DiDi) para contemplar promociones co-fondeadas, contracargos y retenciones fiscales Art. 113-A / 18-J.

**Acceptance criteria:**
- [ ] El parser bancario ingesta CSV/XLSX con columnas `Cargo` y `Abono` y omite filas de encabezado institucional.
- [ ] La conciliación de agregadores desglosa comisión, promociones co-fondeadas, contracargos y retenciones ISR/IVA Art. 113-A/18-J en centavos enteros.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/finance/bank-and-aggregators-mx.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Importar un estado de cuenta formato BBVA/Banorte y verificar signos de cargo/abono correctos.

**Dependencies:** None

**Files likely touched:**
- `lib/services/bank-reconciliation-service.ts`
- `lib/services/aggregator-reconciliation-service.ts`
- `tests/unit/finance/bank-and-aggregators-mx.test.ts`

**Estimated scope:** Medium (3 files)

---

## Task 28: Nómina por sucursal/periodicidad e ISN estatal por sucursal

**Description:** Permitir que `executePayrollRun` filtre empleados por `branchId` y periodicidad (`WEEKLY` piso vs `BIWEEKLY` corporativo), y leer la tasa de ISN desde la configuración/estado de cada sucursal en lugar de una sola tasa global por empresa.

**Acceptance criteria:**
- [ ] `POST /api/payroll/run` acepta `branchId` (opcional) y `payFrequency` (`WEEKLY`/`BIWEEKLY`) generando corridas independientes sin colisión.
- [ ] El cálculo de ISN aplica la tasa correspondiente al estado de cada sucursal (ej. CDMX 4%, NL 3%, Jalisco 2%).

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/labor/payroll-branch-isn.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Ejecutar nómina semanal para Sucursal CDMX y quincenal para Corporativo NL verificando tasas ISN distintas.

**Dependencies:** Task 12

**Files likely touched:**
- `lib/services/payroll-service.ts`
- `app/api/payroll/run/route.ts`
- `tests/unit/labor/payroll-branch-isn.test.ts`

**Estimated scope:** Small (3 files)

---

## Task 29: Dossier de Auditoría 1-clic por sucursal e integración de `temperature_logs` en NOM-251

**Description:** Integrar los registros de `temperature_logs` y calibración de equipos en el reporte NOM-251 de `ComplianceReportService`, y crear un endpoint de Dossier de Auditoría 1-clic por sucursal que empaquete evidencias de NOM-251, Protección Civil, NOM-035 e IMSS en un solo descargable con acceso restringido por tenant/sucursal.

**Acceptance criteria:**
- [ ] El reporte NOM-251 incluye lecturas y desviaciones reales de `temperature_logs` junto con checklists completados.
- [ ] `GET /api/compliance/audit-dossier?branchId=...` genera un paquete consolidado (PDF/ZIP) con las 4 secciones normativas y respeta RBAC/branch scope.
- [ ] Se añade acción de descarga 1-clic en la vista de cumplimiento por sucursal.

**Verification:**
- [ ] Tests pass: `pnpm test:unit tests/unit/compliance/audit-dossier.test.ts`
- [ ] Build succeeds: `pnpm run build`
- [ ] Manual check: Descargar Dossier 1-clic para una sucursal y verificar que incluye `temperature_logs`, Protección Civil, NOM-035 e IMSS.

**Dependencies:** Task 3, Task 7, Task 24

**Files likely touched:**
- `lib/services/ComplianceReportService.ts`
- `app/api/compliance/audit-dossier/route.ts`
- `app/dashboard/compliance/page.tsx`
- `tests/unit/compliance/audit-dossier.test.ts`

**Estimated scope:** Medium (4 files)

---

### Checkpoint 5: Madurez Comercial ICP Completa (After Tasks 22–29)
- [ ] `pnpm test:unit` y `pnpm test:integration` pasan al 100%
- [ ] `pnpm run build` y `pnpm run lint` limpios
- [ ] Todos los hallazgos P0, P1 y P2 de la auditoría cerrados y verificados
- [ ] Listo para revisión final y lanzamiento comercial ICP

---

## Parallelization Opportunities

- **Seguro paralelizar (después de Task 1):**
  - Ola 1A: Tasks 2, 3, 4, 5, 6, 7 y 8 tocan rutas de API independientes y pueden ejecutarse en paralelo.
  - Ola 1B: Tasks 9, 10, 11 y 12 pertenecen a subsistemas distintos (Compras, Caja Chica, Propinas, Nómina).
  - Ola 2: Stream WhatsApp/Workflows (Tasks 13→14, 15, 16, 17) en paralelo con Stream Turnos (Tasks 18→19) y Stream Inventario (Tasks 20, 21).
  - Ola 3: Tasks 22, 23, 24, 25, 26, 27 y 28 son independientes entre sí (solo Task 29 depende de 3, 7 y 24).
- **Debe ser secuencial:**
  - `Task 1` antes de las demás tareas de seguridad/RBAC.
  - `Task 13` antes de `Task 14` (estado de WhatsApp antes del procesador de evidencia).
  - `Task 18` antes de `Task 19` (turnos MX antes de sincronización de breaks/overtime).
  - `Task 12` antes de `Task 28` (snapshot de nómina antes de segmentación por sucursal).

## Risks and Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| Endurecer branch scope o RBAC rompe flujos existentes de `GERENTE`/`OWNER` | High | Ejecutar `lib/rbac/__tests__/*` y verificar manualmente cada rol en Checkpoint 1 antes de avanzar. |
| Cambio de timezone UTC → `America/Mexico_City` altera registros históricos de turnos | High | Aplicar conversión solo en cálculos/nuevos registros y cubrir casos borde (18:00–06:00) con tests unitarios en Task 18. |
| `drizzle-kit push` destructivo si alguna tarea de Ola 3 requiere columna nueva (ej. ISN estatal por sucursal) | High | Usar únicamente migraciones incrementales (`pnpm db:generate` + `pnpm db:migrate`), nunca `pnpm db:push`. |
| Credenciales reales de FiscalAPI/SAT no disponibles en CI | Med | Mantener mocks deterministas en unit tests y validar flujo de error accionable cuando faltan CSD en Task 23. |
| `strict: false` en TypeScript oculta errores de tipo en refactors | Med | Escribir unit tests con Vitest para cada tarea y correr `pnpm run build` en cada checkpoint. |

## Decisions Locked (Resolved Open Questions)

1. **Ingesta de email POS (Task 5):** Resend Inbound en subdominio `@cortes.pulso.mx` con formato `<slugEmpresa>+<branchCode>@cortes.pulso.mx` (y fallback `<slugEmpresa>@cortes.pulso.mx` por remitente del tenant), leyendo destinatario *envelope* para soportar CC y CCO (BCC).
2. **Nómina mixta (Task 28):** Pospuesta fuera de Ola 3; Ola 3 cubre nómina por sucursal/periodicidad e ISN estatal por sucursal.
3. **CSD/FIEL multi-tenant (Task 23):** Cifrado AES-256-GCM en Postgres (Neon) con llave maestra en `.env`.
4. **Orden de ejecución:** Ola 1 completa (Phase 1 Tasks 1–8 → Checkpoint 1 → Phase 2 Tasks 9–12 → Checkpoint 2) antes de Ola 2.
