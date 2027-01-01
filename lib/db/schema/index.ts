// Schema modules barrel export
export * from './auth';
export * from './core';
export * from './equipment';
export * from './civil-protection';
export * from './operational-twin';

// Pilar 1–4 security tables (Sprint Sec-0). See docs/pulso-executive-os-security.md §11.
export * from './security';

// Gaps avanzados grupo restaurantero: tiering, playbooks corporativos, morning brief.
export * from './subscription';
export * from './playbooks';
export * from './morning-brief';

// Supuestos capturados de tesorería (saldo inicial de la proyección de flujo).
export * from './finance';

// Control OC/OS: órdenes de servicio, matriz de autorización, centros de costo y presupuestos.
export * from './service-orders';

// Control de Egresos: contratos recurrentes y corridas de tesorería.
export * from './treasury';

// Producción Diaria: planes de producción y control de lotes FEFO generados internamente.
export * from './production';

// Cabina ejecutiva: resoluciones persistidas de la Cola de Decisiones.
export * from './executive-decisions';

// Reformas laborales LFT 2026-2030: ley con vigencia por fecha (DOF 1-may-2026)
// y readiness del registro electrónico de jornada 2027.
export * from './labor-law-ref';

// Phase 0 / Control Core: excepción canónica con lifecycle, owner y SLA.
export * from './exceptions';

// Fase 2 / EVI-01: evidencia común durable (adjunto con empresa, entidad y autor).
export * from './evidence';

// FC-05: ledger accounts linked to existing operational catalogs.
export * from './accounting';

// APR-01: canonical document approvals (OC, OS, expense, payment run, payroll).
export * from './document-approvals';

// INV-04: frozen versioned inventory cost & variance snapshots per branch/period.
export * from './inventory-period-snapshots';

// INV-05: per-branch PAR / min-max parameters.
export * from './branch-inventory-par';

// OPE-03.aceite: fryer oil quality measurements, replacement & evidence.
export * from './oil-measurements';

// OPE-03.handoff: shift handoffs with traceable pending items & receiver acceptance.
export * from './shift-handoffs';

// OPE-04: manual delivery channel availability tracking.
export * from './delivery-availability';

// CMP-01: append-only close/reopen history for corrective action plans.
export * from './corrective-plans';

// FIN-02.a: versioned financial period close contract (DRAFT/CLOSED/REOPENED).
export * from './financial-period-closes';

// FIN-04: traceable payment requests with unique obligation & independent approval/execution.
export * from './payment-requests';

// INT-01 & INT-02: versioned channel SKU mappings & idempotent channel import batches.
export * from './channel-integrations';

// QSR-INV-03: deferred POS sale consumption shortfalls reconciled on receiving.
export * from './inventory-shortfalls';

// INV-CTL-06: cyclic count ABC configuration and idempotent daily runs.
export * from './cyclic-counts';

// INV-CTL-08: daily inventory valuation per branch for KPI averages.
export * from './inventory-daily-valuations';
