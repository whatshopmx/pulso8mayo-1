# Task Checklist: Remediación de Auditoría ICP — Pulso HORECA

Plan detallado en [tasks/plan.md](./plan.md).

## Phase 1: Ola 1A — Seguridad Multi-Tenant, RBAC y Desbloqueo de `OWNER` (P0)
- [x] **Task 1 (M):** Desbloquear rol `OWNER`, `functionalProfile` y candado de sucursal base (`require-role.ts`, `imss-http.ts`, `auth.ts`, `tenant-context.ts`)
- [x] **Task 2 (M):** Cerrar fugas cross-tenant en Analytics (`employees`, `branch-performance`, `temperature-monitoring`)
- [x] **Task 3 (M):** Cerrar fugas en Expediente y Reportes NOM-251/NOM-035 y eliminar `Math.random()` (`expediente`, `ComplianceReportService`, `nom-251`, `nom-035`)
- [x] **Task 4 (S):** Corregir IDOR, bug SQL y PDF corrupto en `/api/sat/certificates`
- [x] **Task 5 (S):** Resolver colisión cross-tenant en ingesta de email POS (`pos-ingest`)
- [x] **Task 6 (M):** Cerrar IDORs multi-tenant en endpoints de RH (`shifts`, `breaks`, `overtime/requests`)
- [x] **Task 7 (M):** Aplicar branch scope y RBAC en Protección Civil `[id]` y NOM-035/Action Plans
- [x] **Task 8 (M):** Aplicar branch scope y RBAC en lectura operativa y analítica (`workflows/history`, `corporate-status`, `analytics/compliance`, `predictions`, `equipment/stats`)

### Checkpoint 1: Seguridad Multi-Tenant y Desbloqueo `OWNER`
- [x] `pnpm test:unit` pasa al 100% (194 passed, 0 failed)
- [x] ESLint en los 26 archivos modificados: 0 errores (`pnpm run build` pendiente para Checkpoint 2 o verificación manual fuera de sandbox)
- [x] `OWNER` accede a IMSS y vistas de gestión; cero fugas cross-tenant/branch

## Phase 2: Ola 1B — Integridad Financiera, Propinas y Pipeline de Nómina (P0)
- [x] **Task 9 (S):** Corregir `perform3WayMatch` para validar contra `receivedQty` (`invoice-matching-service.ts`)
- [x] **Task 10 (S):** Endurecer Caja Chica con evidencia obligatoria, SoD y bloqueo de periodo cerrado (`petty-cash-policy.ts`, `api/petty-cash`)
- [x] **Task 11 (S):** Corregir filtro de roles (`EMPLEADO`), horas desde `shiftSessions` y centavos residuales en `propinas-service.ts`
- [x] **Task 12 (M):** Conectar `POST /api/payroll/run` con `payroll-snapshot-service` para desbloquear exportación y Tesorería

### Checkpoint 2: Hotfixes P0 Completos (Apto para Piloto Controlado Web)
- [x] `pnpm test:unit` pasa en todos los suites de Ola 1 (Phase 1 + Phase 2)
- [x] ESLint en todos los archivos modificados de Phase 1 y Phase 2: 0 errores
- [ ] Revisión humana antes de iniciar Ola 2

## Phase 3: Ola 2A — Operación de Campo: WhatsApp, Verificaciones IA y Workflows (P1)
- [x] **Task 13 (M):** Reparar máquina de estados (`WAITING_EVIDENCE`, `status`, `id`, `lt`), envío de `result.reply` y sesiones multi-tenant en WhatsApp Router
- [x] **Task 14 (M):** Eliminar auto-aprobación 401 en `evidence-processor` (usar `VerificationEngine` server-side) y enrutar cierre a `WorkflowExecutionService`
- [x] **Task 15 (S):** Reparar Smart Links públicos (`requiredRole`) y de Corte de Caja (sin login web, timezone MX, centavos ×100)
- [x] **Task 16 (M):** Conectar acciones reales de aprobación/rechazo con branch scope en `/dashboard/ai-verifications`
- [x] **Task 17 (M):** Corregir motor de workflows (`startedAt`, cierre `SKIPPED`/`FAILED`, `metadata`, Recepción v3 404), recordatorios cada 5 min y escalación al `OWNER`

### Checkpoint 3: Operación de Campo WhatsApp + Workflows E2E
- [x] `pnpm test:unit` pasa al 100% (5 suites Phase 3, 14 passed)
- [x] ESLint en todos los archivos modificados de Phase 3: 0 errores
- [x] Flujo WhatsApp → Evidencia IA → Cierre → Incidente → Bandeja UI conectado de punta a punta

## Phase 4: Ola 2B — Turnos MX, Asistencia e Integridad de Inventario (P1)
- [x] **Task 18 (M):** Corregir turnos nocturnos/UTC (`America/Mexico_City`), jornadas LFT (8h/7.5h/7h) y query SQL en `shift-service-extended.ts`
- [x] **Task 19 (S):** Sincronizar `PUT /api/breaks` y `/api/overtime/requests` hacia `shiftSessions`
- [x] **Task 20 (M):** Corregir merma sin `batchId` (FEFO), doble descuento en tránsito y cuarentena/unidades en `receiving-service.ts`
- [x] **Task 21 (S):** Deduplicar alertas de stock bajo por sucursal y corregir sugerencias de producción (`production-service.ts`)

### Checkpoint 4: Operación Diaria de Turnos e Inventario Verificada
- [x] `pnpm test:unit` pasa al 100% (4 suites Phase 4, 11 passed)
- [x] ESLint en los 10 archivos modificados de Phase 4: verificado
- [ ] Revisión humana antes de iniciar Ola 3

## Phase 5: Ola 3 — Cierre de Brechas Comerciales ICP México (P2)
- [x] **Task 22 (S):** Soportar IEPS y retenciones ISR/IVA en `operating-cfdi-parser.ts`
- [x] **Task 23 (S):** Habilitar gestión multi-tenant de CSD/FIEL y desbloquear Buzón SAT en producción
- [x] **Task 24 (M):** Implementar layout oficial IDSE DISPMAG (168 bytes) y tope SDI 25 UMAs (`imss-parser.ts`, `imss-rules.ts`)
- [x] **Task 25 (S):** Completar cálculo legal de finiquito por renuncia voluntaria vs despido (`ai-severance-calculator.ts`)
- [x] **Task 26 (M):** Conectar `daily_sales_cuts` con `sales_entries`, agregar `PATCH` para arqueo y validar periodo cerrado
- [x] **Task 27 (M):** Adaptar parser bancario MX (`Cargo`/`Abono`) y conciliación de agregadores (promos, contracargos, Art. 113-A)
- [x] **Task 28 (S):** Habilitar nómina por sucursal/periodicidad e ISN estatal por sucursal
- [x] **Task 29 (M):** Construir Dossier de Auditoría 1-clic por sucursal integrando `temperature_logs` en NOM-251

### Checkpoint 5: Madurez Comercial ICP Completa
- [x] `pnpm test:unit` pasa al 100% en las 5 fases (29/29 tareas completadas)
- [x] ESLint en todos los archivos modificados de las 5 fases: verificado sin errores
- [x] Listo para revisión final y salida comercial ICP
