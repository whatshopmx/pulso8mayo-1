import { getCurrentTenant } from "@/lib/tenant-context"
import { EmptyState, PageContainer } from "@/components/shared"
import { EmployeeService } from "@/lib/services/employee-service"
import { db } from "@/lib/db"
import { plannedShifts, shiftSessions, users, employeeProfiles, shiftApprovals, employeeDocuments, leaveRequests, leaveTypes, vacationRequests, breakLogs, shiftTemplates, shiftChangeRequests, incidents, branches } from "@/lib/db/schema"
import { eq, and, sql, gte, lte, isNull, inArray, count, desc } from "drizzle-orm"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { MetricCard, MetricGrid } from "@/components/ui/metric-card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Calendar, Clock, Users, FileText, CheckSquare, Coffee, UserCheck, AlertTriangle, BarChart3, Shield, ChevronRight } from "lucide-react"
import Link from "next/link"
import { requireManagementRole } from "@/lib/rbac/require-role"
import { LaborQuickActionDrawer } from "@/components/labor/labor-quick-action-drawer"
import { EmergencyDepartureDialog } from "@/components/labor/emergency-departure-dialog"
import { observedPercent } from "@/lib/ui/observed-percent"
import { businessDateIso, businessDayStart, businessDayEnd } from "@/lib/business-date"

export default async function LaborManagementPage() {
  await requireManagementRole();
  const tenant = await getCurrentTenant();
  const companyId = tenant.id;
  const branchId = tenant.branchId;

  // Canonical empty state when the signed-in user has no company context
  // (T7 — replaces the bespoke notice with shared EmptyState variant).
  if (!companyId) {
    return (
      <PageContainer>
        <EmptyState
          icon={Users}
          title="Sin empresa seleccionada"
          description="Debes tener una empresa asignada para ver los indicadores de personal."
        />
      </PageContainer>
    );
  }

  // Date calculations (America/Mexico_City civil date, avoiding UTC rollover after 18:00 CDMX)
  const now = new Date();
  const today = businessDateIso(now);
  const todayStart = businessDayStart(now);
  const todayEnd = businessDayEnd(now);
  const oneWeekAgo = new Date();
  oneWeekAgo.setDate(oneWeekAgo.getDate() - 7);

  // --- 1. Basic Employee Counts (filtered by branch if selected) ---
  const activeEmployeesRes = await EmployeeService.listEmployees(companyId, { status: 'ACTIVE', limit: 500, branchId: branchId || undefined });
  const totalEmployeesRes = await EmployeeService.listEmployees(companyId, { limit: 1, branchId: branchId || undefined });
  const activeCount = activeEmployeesRes.meta.total;
  const totalCount = totalEmployeesRes.meta.total;

  const dialogEmployees = activeEmployeesRes.data.map((emp) => ({
    id: emp.userId as string,
    name: (emp.userName || 'Empleado') as string,
    role: (emp.userRole || undefined) as string | undefined,
    branchId: typeof emp.branchId === 'string' ? emp.branchId : undefined,
  }));

  // --- 2. Attendance & Sessions (Today/Weekly) - Filtered by branch if selected ---
  const branchFilter = branchId ? eq(plannedShifts.branchId, branchId) : undefined;
  const sessionBranchFilter = branchId ? eq(shiftSessions.branchId, branchId) : undefined;

  const [scheduledTodayRes, actualTodayRes, weeklyStatsRes] = await Promise.all([
    // Scheduled today
    db.select({ count: sql<number>`count(distinct ${plannedShifts.userId})` })
    .from(plannedShifts)
    .innerJoin(users, eq(plannedShifts.userId, users.id))
    .where(and(
      eq(plannedShifts.shiftDate, today),
      eq(users.companyId, companyId),
      ...(branchFilter ? [branchFilter] : [])
    )),
    // Actual today (bounded in business timezone so dinner rush after 18:00 CDMX stays on today)
    db.select({ count: sql<number>`count(distinct ${shiftSessions.userId})` })
    .from(shiftSessions)
    .innerJoin(users, eq(shiftSessions.userId, users.id))
    .where(and(
      gte(shiftSessions.startedAt, todayStart),
      lte(shiftSessions.startedAt, todayEnd),
      eq(users.companyId, companyId),
      ...(sessionBranchFilter ? [sessionBranchFilter] : [])
    )),
    // Weekly Stats (Hours, Overtime, Compliance)
    db.select({
      totalMinutes: sql<number>`sum(${shiftSessions.totalWorkMinutes})`,
      totalOvertime: sql<number>`sum(${shiftSessions.overtimeMinutes})`,
      totalSessions: sql<number>`count(*)`,
      compliantSessions: sql<number>`count(*) filter (where cast(${shiftSessions.complianceFlags} as jsonb) = '{}'::jsonb or ${shiftSessions.complianceFlags} is null)`,
      lateSessions: sql<number>`count(*) filter (where (${shiftSessions.lateMinutes} > 0))`,
      avgLateness: sql<number>`avg(${shiftSessions.lateMinutes}) filter (where ${shiftSessions.lateMinutes} > 0)`
    })
    .from(shiftSessions)
    .innerJoin(users, eq(shiftSessions.userId, users.id))
    .where(and(
      eq(users.companyId, companyId),
      gte(shiftSessions.startedAt, oneWeekAgo),
      ...(sessionBranchFilter ? [sessionBranchFilter] : [])
    ))
  ]);

    const scheduledCount = Number(scheduledTodayRes[0]?.count || 0);
    const actualCount = Number(actualTodayRes[0]?.count || 0);
    // LAB-01: sin turnos programados no hay asistencia que medir; 0 % y "1/0"
    // sugerían una falta total en vez de una agenda vacía.
    const hasScheduledToday = scheduledCount > 0;
    const attendancePercent = hasScheduledToday ? Math.round((actualCount / scheduledCount) * 100) : 0;

    const weeklyStats = weeklyStatsRes[0];
    const weeklyHours = Math.round((Number(weeklyStats?.totalMinutes || 0)) / 60);
    const weeklyOvertimeHours = Math.round((Number(weeklyStats?.totalOvertime || 0)) / 60);
    const sessionCount = Number(weeklyStats?.totalSessions || 0);
    const complianceRate = observedPercent(weeklyStats?.compliantSessions, sessionCount);
    const onTimeRate = observedPercent(sessionCount - Number(weeklyStats?.lateSessions || 0), sessionCount);
    const avgLateness = Math.round(Number(weeklyStats?.avgLateness || 0));

  // --- 3. Requests & Approvals ---
  // El panel de acción rápida mostraba tarjetas inventadas. Ahora cada cola
  // trae sus filas reales (las tres más recientes) y el total exacto vía
  // `count(*) over ()`, que Postgres calcula antes del LIMIT. Sin filas, el
  // total es 0 y no hace falta una segunda consulta de conteo.
  const QUEUE_PREVIEW = 3
  const [approvalQueueRes, leaveQueueRes, futureVacationsRes, swapQueueRes] = await Promise.all([
    db.select({
      id: shiftApprovals.id,
      label: shiftApprovals.title,
      detail: shiftApprovals.description,
      createdAt: shiftApprovals.createdAt,
      employeeName: users.name,
      total: sql<number>`count(*) over ()`
    })
    .from(shiftApprovals)
    .leftJoin(users, eq(shiftApprovals.requestedFor, users.id))
    .where(and(
      eq(shiftApprovals.companyId, companyId),
      eq(shiftApprovals.status, 'PENDING'),
      ...(branchId ? [eq(shiftApprovals.branchId, branchId)] : [])
    ))
    .orderBy(desc(shiftApprovals.createdAt))
    .limit(QUEUE_PREVIEW),
    db.select({
      id: leaveRequests.id,
      label: leaveTypes.name,
      detail: leaveRequests.reason,
      createdAt: leaveRequests.requestedAt,
      employeeName: users.name,
      total: sql<number>`count(*) over ()`
    })
    .from(leaveRequests)
    .leftJoin(users, eq(leaveRequests.userId, users.id))
    .leftJoin(leaveTypes, eq(leaveRequests.leaveTypeId, leaveTypes.id))
    .where(and(
      eq(leaveRequests.companyId, companyId),
      eq(leaveRequests.status, 'PENDING'),
      ...(branchId ? [eq(leaveRequests.branchId, branchId)] : [])
    ))
    .orderBy(desc(leaveRequests.requestedAt))
    .limit(QUEUE_PREVIEW),
    db.select({ count: count() }).from(vacationRequests).where(and(
      eq(vacationRequests.companyId, companyId),
      eq(vacationRequests.status, 'APPROVED'),
      gte(vacationRequests.startDate, now),
      ...(branchId ? [eq(vacationRequests.branchId, branchId)] : [])
    )),
    db.select({
      id: shiftChangeRequests.id,
      label: sql<string>`coalesce(nullif(${shiftChangeRequests.reason}, ''), 'Intercambio de turno')`,
      detail: shiftChangeRequests.notes,
      createdAt: shiftChangeRequests.createdAt,
      employeeName: users.name,
      total: sql<number>`count(*) over ()`
    })
    .from(shiftChangeRequests)
    .leftJoin(users, eq(shiftChangeRequests.requestedBy, users.id))
    .where(and(
      eq(shiftChangeRequests.companyId, companyId),
      eq(shiftChangeRequests.status, 'PENDING'),
      ...(branchId ? [eq(shiftChangeRequests.branchId, branchId)] : [])
    ))
    .orderBy(desc(shiftChangeRequests.createdAt))
    .limit(QUEUE_PREVIEW)
  ]);

    const pendingApprovalsCount = Number(approvalQueueRes[0]?.total || 0);
    const pendingLeaveCount = Number(leaveQueueRes[0]?.total || 0);
    const futureVacationsCount = Number(futureVacationsRes[0]?.count || 0);
    const pendingSwapsCount = Number(swapQueueRes[0]?.total || 0);

    const toQueueItem = (
      row: { id: string; label: string | null; detail: string | null; createdAt: Date | null; employeeName: string | null },
      kind: 'approval' | 'swap' | 'leave'
    ) => ({
      id: row.id,
      kind,
      label: row.label?.trim() || 'Solicitud sin título',
      detail: row.detail?.trim() || null,
      employeeName: row.employeeName?.trim() || null,
      createdAt: (row.createdAt ?? now).toISOString(),
    });
    const queue = {
      approvals: approvalQueueRes.map((r) => toQueueItem(r, 'approval')),
      swaps: swapQueueRes.map((r) => toQueueItem(r, 'swap')),
      leaves: leaveQueueRes.map((r) => toQueueItem(r, 'leave')),
    };

    // --- 4. Documents (Expediente required set) ---
    // Keep this list aligned with the enum-backed document schema and required checklist.
    const coreDocTypes = ['CONTRACT', 'ID', 'TAX_ID', 'BANK_INFO'] as const;
    const docsRes = await db.select({ 
        userId: employeeDocuments.userId,
        docType: employeeDocuments.documentType 
    })
    .from(employeeDocuments)
    .innerJoin(users, eq(employeeDocuments.userId, users.id))
    .where(and(
        eq(employeeDocuments.companyId, companyId),
        eq(users.companyId, companyId),
        isNull(users.deletedAt),
        ...(branchId ? [eq(users.branchId, branchId)] : []),
        inArray(employeeDocuments.documentType, coreDocTypes),
        eq(employeeDocuments.status, 'VALIDATED'),
        eq(employeeDocuments.isValid, true)
    ));

    // Calculate unique mandatory docs per user
    const userDocMap = new Map();
    docsRes.forEach(d => {
        if (!userDocMap.has(d.userId)) userDocMap.set(d.userId, new Set());
        userDocMap.get(d.userId).add(d.docType);
    });
    
    const totalTargetDocs = totalCount * coreDocTypes.length;
    let totalPresentDocs = 0;
    userDocMap.forEach(docs => totalPresentDocs += docs.size);
    const dossierPercent = observedPercent(totalPresentDocs, totalTargetDocs);

    // --- 5. Breaks & Holidays & Templates & Incidents ---
    const [breakStatsRes, templateCountRes, incidentCountRes, newEmployeesRes] = await Promise.all([
        db.select({
            total: count(),
            compliant: sql<number>`count(*) filter (where ${breakLogs.isCompliant} = true)`
        })
        .from(breakLogs)
        .innerJoin(shiftSessions, eq(breakLogs.sessionId, shiftSessions.id))
        .innerJoin(users, eq(shiftSessions.userId, users.id))
        .where(and(eq(users.companyId, companyId), gte(breakLogs.startTime, oneWeekAgo), ...(branchId ? [eq(shiftSessions.branchId, branchId)] : []))),
        db.select({ count: count() }).from(shiftTemplates).where(and(eq(shiftTemplates.companyId, companyId), eq(shiftTemplates.isActive, true))),
        db.select({ count: count() }).from(incidents)
            .innerJoin(branches, eq(incidents.branchId, branches.id))
            .where(and(eq(branches.companyId, companyId), inArray(incidents.status, ['DETECTED', 'IN_REMEDIATION']), ...(branchId ? [eq(incidents.branchId, branchId)] : []))),
        // LAB-02: "nuevos" se medía con `users.createdAt`, así que sembrar la
        // demo aparecía como ocho contrataciones. La fecha real de ingreso es
        // `employeeProfiles.hireDate`.
        db.select({ count: sql<number>`count(distinct ${users.id})` })
            .from(users)
            .innerJoin(employeeProfiles, eq(employeeProfiles.userId, users.id))
            .where(and(
                eq(users.companyId, companyId),
                gte(employeeProfiles.hireDate, oneWeekAgo),
                isNull(users.deletedAt),
                ...(branchId ? [eq(users.branchId, branchId)] : [])
            ))
    ]);

    const breakStats = breakStatsRes[0];
    const breakComplianceRate = observedPercent(breakStats?.compliant, breakStats?.total);
    const templateCount = Number(templateCountRes[0]?.count || 0);
    const incidentCount = Number(incidentCountRes[0]?.count || 0);
    const newEmployeesCount = Number(newEmployeesRes[0]?.count || 0);

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <h1 className="text-2xl font-bold tracking-tight">Gestión de Personal</h1>
                    <p className="text-sm text-muted-foreground">
                        Administra turnos, asistencia, horas extras, descansos y expedientes laborales
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                    <Badge variant="outline" className="gap-1 px-2.5 py-1 text-xs font-medium">
                        <Shield className="w-3.5 h-3.5 text-success-text" />
                        Cumplimiento LFT
                    </Badge>
                    <EmergencyDepartureDialog
                        employees={dialogEmployees}
                        branchId={branchId || ''}
                    />
                </div>
            </div>

            {/* Operational Command Banner & Quick Action Drawer */}
            <LaborQuickActionDrawer
                counts={{
                    approvals: pendingApprovalsCount,
                    swaps: pendingSwapsCount,
                    leaves: pendingLeaveCount,
                    incidents: incidentCount,
                }}
                items={queue}
            />

            {/* Top Operational Metrics Ribbon */}
            <MetricGrid columns={4}>
                <MetricCard
                    label="Empleados Activos"
                    value={activeCount}
                    icon={<Users className="h-4 w-4" />}
                    subtitle={newEmployeesCount > 0 ? `+${newEmployeesCount} altas en 7 días` : "Sin altas en 7 días"}
                />
                <MetricCard
                    label="Horas Semanales"
                    value={`${weeklyHours}h`}
                    icon={<Clock className="h-4 w-4" />}
                    subtitle="Últimos 7 días"
                />
                <MetricCard
                    label="Aprobaciones Pendientes"
                    value={pendingApprovalsCount}
                    icon={<AlertTriangle className="h-4 w-4" />}
                    tone={pendingApprovalsCount > 0 ? "warning" : "neutral"}
                    subtitle={pendingApprovalsCount > 0 ? "Requieren acción inmediata" : "Sin pendientes"}
                />
                <MetricCard
                    label="Cumplimiento General"
                    value={complianceRate === null ? "Sin registros" : `${complianceRate}%`}
                    icon={<Shield className="h-4 w-4" />}
                    subtitle={`Últimos 7 días · ${sessionCount} jornadas registradas`}
                />
            </MetricGrid>

            {/* Asymmetric Command Center Grid (2 Columns) */}
            <div className="grid gap-6 lg:grid-cols-12">
                {/* Main Operational Column (Col-span 8) */}
                <div className="lg:col-span-8 space-y-6">
                    {/* Control de Asistencia y Turnos */}
                    <div className="space-y-3">
                        <h2 className="text-sm font-semibold text-foreground uppercase tracking-wider flex items-center gap-2">
                            <Clock className="h-4 w-4 text-muted-foreground" />
                            Operación Diaria de Personal
                        </h2>
                        <div className="grid gap-3 sm:grid-cols-2">
                            <Card className="bg-card border-border shadow-none hover:bg-muted/30 transition-colors group">
                                <Link href="/dashboard/labor/attendance" className="block p-4">
                                    <div className="flex items-center justify-between mb-2">
                                        <span className="text-sm font-semibold text-foreground">Asistencia del Día</span>
                                        <FileText className="h-4 w-4 text-muted-foreground group-hover:text-foreground transition-colors" />
                                    </div>
                                    {hasScheduledToday ? (
                                        <>
                                            <div className="text-2xl font-bold">{attendancePercent}%</div>
                                            <p className="text-xs text-muted-foreground mt-1">Hoy: {actualCount}/{scheduledCount} empleados en turno</p>
                                        </>
                                    ) : (
                                        <>
                                            <div className="text-lg font-bold text-muted-foreground">Sin dotación configurada</div>
                                            <p className="text-xs text-muted-foreground mt-1">No hay turnos programados para hoy</p>
                                        </>
                                    )}
                                </Link>
                            </Card>

                            <Card className="bg-card border-border shadow-none hover:bg-muted/30 transition-colors group">
                                <Link href="/dashboard/labor/breaks" className="block p-4">
                                    <div className="flex items-center justify-between mb-2">
                                        <span className="text-sm font-semibold text-foreground">Descansos (Breaks)</span>
                                        <Coffee className="h-4 w-4 text-muted-foreground group-hover:text-foreground transition-colors" />
                                    </div>
                                    <div className="text-2xl font-bold">{breakComplianceRate === null ? "Sin registros" : `${breakComplianceRate}%`}</div>
                                    <p className="text-xs text-muted-foreground mt-1">Cumplimiento NOM-035 en pausa laboral</p>
                                </Link>
                            </Card>

                            <Card className="bg-card border-border shadow-none hover:bg-muted/30 transition-colors group">
                                <Link href="/dashboard/labor/shifts" className="block p-4">
                                    <div className="flex items-center justify-between mb-2">
                                        <span className="text-sm font-semibold text-foreground">Horarios y Plantillas</span>
                                        <Calendar className="h-4 w-4 text-muted-foreground group-hover:text-foreground transition-colors" />
                                    </div>
                                    <div className="text-2xl font-bold">{templateCount}</div>
                                    <p className="text-xs text-muted-foreground mt-1">Plantillas activas · Crear o publicar cuadrante</p>
                                </Link>
                            </Card>

                            <Card className="bg-card border-border shadow-none hover:bg-muted/30 transition-colors group">
                                <Link href="/dashboard/labor/propinas" className="block p-4">
                                    <div className="flex items-center justify-between mb-2">
                                        <span className="text-sm font-semibold text-foreground">Distribución de Propinas</span>
                                        <BarChart3 className="h-4 w-4 text-muted-foreground group-hover:text-foreground transition-colors" />
                                    </div>
                                    <div className="text-lg font-bold">Art. 346 LFT</div>
                                    <p className="text-xs text-muted-foreground mt-1">Reparto auditable por turno y horas trabajadas</p>
                                </Link>
                            </Card>
                        </div>
                    </div>

                    {/* Quick Access Grid: Overtime, Geolocation, Swaps, Approvals */}
                    <details className="space-y-3 rounded-lg border p-4">
                        <summary className="min-h-11 cursor-pointer text-sm font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-ring">
                            <CheckSquare className="h-4 w-4 text-muted-foreground" />
                            Revisar horas e incidencias
                        </summary>
                        <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4">
                            <Card className="bg-card border-border shadow-none hover:bg-muted/40 transition-colors group">
                                <Link href="/dashboard/labor/overtime" className="block p-3">
                                    <span className="text-xs font-medium text-foreground block mb-1">Horas Extras</span>
                                    <div className="text-lg font-bold">{weeklyOvertimeHours}h</div>
                                    <p className="text-xs text-muted-foreground">Esta semana</p>
                                </Link>
                            </Card>

                            <Card className="bg-card border-border shadow-none hover:bg-muted/40 transition-colors group">
                                <Link href="/dashboard/labor/geolocation" className="block p-3">
                                    <span className="text-xs font-medium text-foreground block mb-1">GPS Verificación</span>
                                    <div className="text-lg font-bold">Ver configuración</div>
                                    <p className="text-xs text-muted-foreground">Geocercas por sucursal</p>
                                </Link>
                            </Card>

                            <Card className="bg-card border-border shadow-none hover:bg-muted/40 transition-colors group">
                                <Link href="/dashboard/labor/shift-changes" className="block p-3">
                                    <span className="text-xs font-medium text-foreground block mb-1">Intercambios</span>
                                    <div className="text-lg font-bold">{pendingSwapsCount}</div>
                                    <p className="text-xs text-muted-foreground">Pendientes</p>
                                </Link>
                            </Card>

                            <Card className="bg-card border-border shadow-none hover:bg-muted/40 transition-colors group">
                                <Link href="/dashboard/labor/violations" className="block p-3">
                                    <span className="text-xs font-medium text-foreground block mb-1">Incidencias</span>
                                    <div className={`text-lg font-bold ${incidentCount > 0 ? 'text-warning-text' : ''}`}>{incidentCount}</div>
                                    <p className="text-xs text-muted-foreground">En revisión</p>
                                </Link>
                            </Card>
                        </div>
                    </details>

                    {/* PRD 8.3 - KPI Tracking Horizontal Bar */}
                    <details className="rounded-lg border p-4">
                      <summary className="min-h-11 cursor-pointer text-sm font-semibold focus-visible:outline-2 focus-visible:outline-ring">Analizar asistencia, jornadas y descansos</summary>
                    <Card className="bg-card border-0 shadow-none">
                        <CardHeader className="pb-3">
                            <CardTitle className="text-sm font-semibold flex items-center gap-2">
                                <BarChart3 className="h-4 w-4 text-muted-foreground" />
                                Indicadores de personal
                            </CardTitle>
                        </CardHeader>
                        <CardContent>
                            <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-5">
                                <div className="p-3 border rounded bg-muted/20">
                                    <span className="text-xs text-muted-foreground block mb-1">Asistencia</span>
                                    <div className="text-lg font-bold">
                                        {hasScheduledToday ? `${attendancePercent}%` : "—"}
                                    </div>
                                    <span className="text-xs text-muted-foreground">
                                        {hasScheduledToday ? "Asistencia hoy" : "Sin turnos hoy"}
                                    </span>
                                </div>
                                <div className="p-3 border rounded bg-muted/20">
                                    <span className="text-xs text-muted-foreground block mb-1">Puntualidad</span>
                                    <div className="text-lg font-bold">{onTimeRate === null ? "Sin registros" : `${onTimeRate}%`}</div>
                                    <span className="text-xs text-muted-foreground">Llegada a tiempo</span>
                                </div>
                                <div className="p-3 border rounded bg-muted/20">
                                    <span className="text-xs text-muted-foreground block mb-1">Descansos</span>
                                    <div className="text-lg font-bold">{breakComplianceRate === null ? "Sin registros" : `${breakComplianceRate}%`}</div>
                                    <span className="text-xs text-muted-foreground">NOM-035</span>
                                </div>
                                <div className="p-3 border rounded bg-muted/20">
                                    <span className="text-xs text-muted-foreground block mb-1">Horas extra</span>
                                    <div className="text-lg font-bold">{weeklyOvertimeHours}h</div>
                                    <span className="text-xs text-muted-foreground">Horas extra</span>
                                </div>
                                <div className="p-3 border rounded bg-muted/20">
                                    <span className="text-xs text-muted-foreground block mb-1">Retraso promedio</span>
                                    <div className="text-lg font-bold">{avgLateness}m</div>
                                    <span className="text-xs text-muted-foreground">Minutos promedio</span>
                                </div>
                            </div>
                        </CardContent>
                    </Card>
                    </details>
                </div>

                {/* Sidebar Column (Col-span 4) */}
                <div className="lg:col-span-4 space-y-6">
                    {/* Expediente & Permisos */}
                    <div className="space-y-3">
                        <h2 className="text-sm font-semibold text-foreground uppercase tracking-wider flex items-center gap-2">
                            <UserCheck className="h-4 w-4 text-muted-foreground" />
                            Personal & Expediente
                        </h2>
                        <div className="grid gap-3">
                            <Card className="bg-card border-border shadow-none hover:bg-muted/40 transition-colors group">
                                <Link href="/dashboard/employees" className="block p-3.5">
                                    <div className="flex items-center justify-between">
                                        <div>
                                            <span className="text-xs font-semibold text-foreground block">Directorio de Empleados</span>
                                            <span className="text-xs text-muted-foreground">{totalCount} perfiles en sistema</span>
                                        </div>
                                        <ChevronRight className="h-4 w-4 text-muted-foreground group-hover:text-foreground transition-colors" />
                                    </div>
                                </Link>
                            </Card>

                            <Card className="bg-card border-border shadow-none hover:bg-muted/40 transition-colors group">
                                <Link href="/dashboard/labor/documents" className="block p-3.5">
                                    <div className="flex items-center justify-between">
                                        <div>
                                            <span className="text-xs font-semibold text-foreground block">Expediente Digital</span>
                                            <span className="text-xs text-muted-foreground">{dossierPercent === null ? "Sin empleados registrados" : `${dossierPercent}% de documentos requeridos`}</span>
                                        </div>
                                        <ChevronRight className="h-4 w-4 text-muted-foreground group-hover:text-foreground transition-colors" />
                                    </div>
                                </Link>
                            </Card>

                            <Card className="bg-card border-border shadow-none hover:bg-muted/40 transition-colors group">
                                <Link href="/dashboard/labor/leave" className="block p-3.5">
                                    <div className="flex items-center justify-between">
                                        <div>
                                            <span className="text-xs font-semibold text-foreground block">Permisos & Licencias</span>
                                            <span className="text-xs text-muted-foreground">{pendingLeaveCount} por autorizar</span>
                                        </div>
                                        <ChevronRight className="h-4 w-4 text-muted-foreground group-hover:text-foreground transition-colors" />
                                    </div>
                                </Link>
                            </Card>

                            <Card className="bg-card border-border shadow-none hover:bg-muted/40 transition-colors group">
                                <Link href="/dashboard/labor/vacations" className="block p-3.5">
                                    <div className="flex items-center justify-between">
                                        <div>
                                            <span className="text-xs font-semibold text-foreground block">Vacaciones Programadas</span>
                                            <span className="text-xs text-muted-foreground">{futureVacationsCount} en calendario</span>
                                        </div>
                                        <ChevronRight className="h-4 w-4 text-muted-foreground group-hover:text-foreground transition-colors" />
                                    </div>
                                </Link>
                            </Card>
                        </div>
                    </div>

                    {/* PRD 7.2.3 - Compliance Reports Info (Compact List) */}
                    <Card className="bg-card border-border shadow-none">
                        <CardHeader className="pb-2">
                            <CardTitle className="text-xs font-semibold uppercase tracking-wider flex items-center gap-1.5">
                                <Shield className="h-3.5 w-3.5 text-muted-foreground" />
                                Marco Legal LFT / NOM-035
                            </CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-2 text-xs">
                            <div className="p-2 border rounded bg-muted/20">
                                <p className="font-semibold text-foreground">Jornada Laboral</p>
                                <p className="text-xs text-muted-foreground">8h diurna / 7.5h mixta / 7h nocturna (Arts. 60-61 LFT)</p>
                            </div>
                            <div className="p-2 border rounded bg-muted/20">
                                <p className="font-semibold text-foreground">Descanso Obligatorio</p>
                                <p className="text-xs text-muted-foreground">30 min después de 5h (Art. 63 LFT)</p>
                            </div>
                            <div className="p-2 border rounded bg-muted/20">
                                <p className="font-semibold text-foreground">Horas Extras</p>
                                <p className="text-xs text-muted-foreground">2x primeras 9h semanales, 3x excedente (Arts. 66-68 LFT)</p>
                            </div>
                            <div className="p-2 border rounded bg-muted/20">
                                <p className="font-semibold text-foreground">Cumplimiento NOM-035</p>
                                <p className="text-xs text-muted-foreground">Factores de riesgo psicosocial</p>
                            </div>
                        </CardContent>
                    </Card>

                    {/* Atajos Rápidos */}
                    <Card className="bg-card border-border shadow-none">
                        <CardHeader className="pb-2">
                            <CardTitle className="text-xs font-semibold uppercase tracking-wider">Acciones Rápidas</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-2">
                            <Button variant="default" size="sm" asChild className="min-h-11 w-full justify-start text-xs">
                                <Link href="/dashboard/labor/shifts">
                                    <Calendar className="h-3.5 w-3.5 mr-2" />
                                    Crear Nuevo Horario
                                </Link>
                            </Button>
                            <Button variant="outline" size="sm" asChild className="min-h-11 w-full justify-start text-xs">
                                <Link href="/dashboard/employees">
                                    <Users className="h-3.5 w-3.5 mr-2" />
                                    Agregar Empleado
                                </Link>
                            </Button>
                            <Button variant="outline" size="sm" asChild className="min-h-11 w-full justify-start text-xs">
                                <Link href="/dashboard/labor/approvals">
                                    <CheckSquare className="h-3.5 w-3.5 mr-2" />
                                    Centro de Aprobaciones
                                </Link>
                            </Button>
                            <Button variant="outline" size="sm" asChild className="min-h-11 w-full justify-start text-xs">
                                <Link href="/dashboard/labor/payroll">
                                    <FileText className="h-3.5 w-3.5 mr-2" />
                                    Nómina y Timbrado CFDI
                                </Link>
                            </Button>
                            <Button variant="outline" size="sm" asChild className="min-h-11 w-full justify-start text-xs">
                                <Link href="/dashboard/labor/holidays">
                                    <Calendar className="h-3.5 w-3.5 mr-2" />
                                    Días Festivos LFT
                                </Link>
                            </Button>
                        </CardContent>
                    </Card>
                </div>
            </div>
        </div>
    )
}

