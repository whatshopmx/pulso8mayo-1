import { NextRequest, NextResponse } from "next/server";
import { LaborCalculator } from "@/lib/services/labor-calculator";
import { auth } from "@/lib/auth";
import { isApiError } from "@/lib/api/error";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import type { Role } from "@/lib/permissions";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";

const OVERTIME_REPORT_MANAGER_ROLES: ReadonlySet<string> = new Set([
    "SUPER_ADMIN",
    "OWNER",
    "ADMIN",
    "GERENTE",
    "SUPERVISOR",
    "READONLY",
]);

export interface OvertimeReportFilters {
    startDate: string;
    endDate: string;
    userId?: string;
    branchId?: string;
}

export async function GET(req: NextRequest) {
    try {
        const session = await auth.api.getSession({ headers: req.headers });
        if (!session?.user?.id || !session.user.companyId) {
            return NextResponse.json(
                { error: "No autorizado" },
                { status: 401 }
            );
        }

        const userRole = ((session.user as { role?: string }).role || 'EMPLEADO') as Role;
        const userBranchId = (session.user as { branchId?: string | null }).branchId ?? null;
        const isManager = OVERTIME_REPORT_MANAGER_ROLES.has(userRole);

        const { searchParams } = new URL(req.url);
        const startDate = searchParams.get("startDate");
        const endDate = searchParams.get("endDate");
        const userId = searchParams.get("userId");
        const rawBranchId = searchParams.get("branchId");
        const requestedBranchId = rawBranchId && rawBranchId !== "all" ? rawBranchId : null;
        const simulationHoursRaw = searchParams.get("simulationHours");
        const simulationHours = simulationHoursRaw ? parseInt(simulationHoursRaw, 10) : undefined;

        if (!startDate || !endDate) {
            return NextResponse.json(
                { error: "startDate y endDate son requeridos" },
                { status: 400 }
            );
        }

        const calcOptions = simulationHours ? { simulationWeeklyHours: simulationHours } : undefined;

        // If userId is provided, verify tenant, RBAC, and branch scope before calculating
        if (userId) {
            if (!isManager && userId !== session.user.id) {
                return NextResponse.json(
                    { error: "No tienes permisos para consultar horas extra de otro empleado" },
                    { status: 403 }
                );
            }

            if (userId !== session.user.id) {
                const targetUser = await db.query.users.findFirst({
                    where: and(eq(users.id, userId), eq(users.companyId, session.user.companyId)),
                    columns: { id: true, branchId: true },
                });
                if (!targetUser) {
                    return NextResponse.json({ error: "Empleado no encontrado" }, { status: 404 });
                }
                const targetScope = resolveBranchScope(userRole, userBranchId, targetUser.branchId);
                if (
                    targetScope.kind === "NONE" ||
                    (targetScope.kind === "BRANCH" && targetUser.branchId && targetScope.branchId !== targetUser.branchId)
                ) {
                    return NextResponse.json(
                        { error: "No tienes acceso al reporte de empleados de otra sucursal" },
                        { status: 403 }
                    );
                }
            }

            const overtime = await LaborCalculator.calculateOvertime(
                userId,
                new Date(startDate),
                new Date(endDate),
                calcOptions
            );

            const enriched = await enrichReportsWithCostAndCompliance([overtime]);
            let baselineSummary = null;
            if (simulationHours && simulationHours !== 48) {
                const baselineOvertime = await LaborCalculator.calculateOvertime(
                    userId,
                    new Date(startDate),
                    new Date(endDate),
                    { simulationWeeklyHours: 48 }
                );
                const enrichedBaseline = await enrichReportsWithCostAndCompliance([baselineOvertime]);
                baselineSummary = calculateSummary(enrichedBaseline);
            }

            return NextResponse.json({
                data: enriched,
                summary: calculateSummary(enriched, simulationHours, baselineSummary)
            });
        }

        // Get users in company/branch for managers, or self for standard employees
        let allUsers;
        let effectiveBranchId: string | undefined;
        if (isManager) {
            const scope = resolveBranchScope(userRole, userBranchId, requestedBranchId);
            if (scope.kind === "NONE") {
                return NextResponse.json({
                    data: [],
                    summary: calculateSummary([], simulationHours, null),
                });
            }
            const whereConditions = [eq(users.companyId, session.user.companyId)];
            if (scope.kind === "BRANCH") {
                await assertBranchOfCompany(session.user.companyId, scope.branchId);
                effectiveBranchId = scope.branchId;
                whereConditions.push(eq(users.branchId, scope.branchId));
            }
            allUsers = await db.query.users.findMany({
                where: and(...whereConditions),
                columns: { id: true, name: true, role: true, branchId: true }
            });
        } else {
            allUsers = await db.query.users.findMany({
                where: eq(users.id, session.user.id),
                columns: { id: true, name: true, role: true, branchId: true }
            });
        }

        // Calculate overtime for selected users
        const overtimeReports = await Promise.all(
            allUsers.map(user =>
                LaborCalculator.calculateOvertime(
                    user.id,
                    new Date(startDate),
                    new Date(endDate),
                    calcOptions
                )
            )
        );

        // Filter by branch if specified and not already filtered
        let filteredReports = overtimeReports;
        if (effectiveBranchId) {
            filteredReports = overtimeReports.filter(r => r.branchId === effectiveBranchId);
        }

        const enrichedReports = await enrichReportsWithCostAndCompliance(filteredReports);

        // If simulating a reform threshold (e.g. 46h, 44h, 40h), also compute 48h baseline for delta
        let baselineSummary = null;
        if (simulationHours && simulationHours !== 48) {
            const baselineReports = await Promise.all(
                allUsers.map(user =>
                    LaborCalculator.calculateOvertime(
                        user.id,
                        new Date(startDate),
                        new Date(endDate),
                        { simulationWeeklyHours: 48 }
                    )
                )
            );
            const filteredBaseline = effectiveBranchId ? baselineReports.filter(r => r.branchId === effectiveBranchId) : baselineReports;
            const enrichedBaseline = await enrichReportsWithCostAndCompliance(filteredBaseline);
            baselineSummary = calculateSummary(enrichedBaseline);
        }

        return NextResponse.json({
            data: enrichedReports,
            summary: calculateSummary(enrichedReports, simulationHours, baselineSummary)
        });
    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Error fetching overtime report:", error);
        return NextResponse.json(
            { error: "Error interno del servidor" },
            { status: 500 }
        );
    }
}

type RawOvertimeReport = Awaited<ReturnType<typeof LaborCalculator.calculateOvertime>>;

interface EnrichedOvertimeReport extends RawOvertimeReport {
    hourlyRate: number;
    estimatedCostMXN: number;
    lftStatus: "NORMAL" | "WARNING" | "CRITICAL" | "NONE";
}

interface OvertimeSummaryResult {
    totalEmployees: number;
    totalRegularMinutes: number;
    totalOvertimeMinutes: number;
    totalEstimatedCostMXN: number;
    employeesWithOvertime: number;
    employeesExceedingLimit: number;
    employeesNearLimit: number;
    complianceRate: number;
    averageOvertimePerEmployee: number;
    overtimeByType: {
        diurnal: number;
        nocturnal: number;
        holiday: number;
        weekly: number;
    };
    simulation: {
        isSimulated: boolean;
        simulationWeeklyHours: number;
        baselineWeeklyHours: number;
        baselineCostMXN: number;
        simulatedCostMXN: number;
        deltaCostMXN: number;
        percentIncrease: number;
        additionalOvertimeMinutes: number;
        additionalOvertimeHours: number;
    } | null;
}

async function enrichReportsWithCostAndCompliance(reports: RawOvertimeReport[]): Promise<EnrichedOvertimeReport[]> {
    return reports.map(report => {
        // Base rate calculation: fallback to $50 MXN/hr if contract baseSalary is not set
        // Standard Mexican HORECA entry wage ~$350-400 MXN/day = ~$45-50 MXN/hr
        const hourlyRate = 50;

        const diurnalCost = (report.overtimeMinutes.diurnal / 60) * hourlyRate * 2.0;
        const nocturnalCost = (report.overtimeMinutes.nocturnal / 60) * hourlyRate * 3.0;
        const holidayCost = (report.overtimeMinutes.holiday / 60) * hourlyRate * 3.0;
        // LFT Art. 68: First 9 weekly hours are double (2x), excess over 9 weekly hours is triple (3x)
        const weeklyExcessMinutes = Math.max(0, report.overtimeMinutes.weekly - 540);
        const weeklyNormalMinutes = Math.min(report.overtimeMinutes.weekly, 540);
        const weeklyCost = ((weeklyNormalMinutes / 60) * hourlyRate * 2.0) + ((weeklyExcessMinutes / 60) * hourlyRate * 3.0);

        const estimatedCostMXN = Math.round((diurnalCost + nocturnalCost + holidayCost + weeklyCost) * 100) / 100;

        // LFT Compliance Status (Weekly 9 hours = 540 minutes maximum)
        let lftStatus: "NORMAL" | "WARNING" | "CRITICAL" | "NONE" = "NONE";
        if (report.totalOvertimeMinutes > 540) {
            lftStatus = "CRITICAL"; // Exceeds 9h weekly limit
        } else if (report.totalOvertimeMinutes >= 360) {
            lftStatus = "WARNING"; // 6h to 9h: near limit
        } else if (report.totalOvertimeMinutes > 0) {
            lftStatus = "NORMAL";
        }

        return {
            ...report,
            hourlyRate,
            estimatedCostMXN,
            lftStatus
        };
    });
}

function calculateSummary(
    reports: EnrichedOvertimeReport[],
    simulationHours?: number,
    baselineSummary?: OvertimeSummaryResult | null
): OvertimeSummaryResult {
    const totalEmployees = reports.length;
    const employeesWithOvertime = reports.filter(r => r.totalOvertimeMinutes > 0).length;
    const employeesExceedingLimit = reports.filter(r => r.lftStatus === "CRITICAL").length;
    const employeesNearLimit = reports.filter(r => r.lftStatus === "WARNING").length;
    const totalEstimatedCostMXN = reports.reduce((sum, r) => sum + (r.estimatedCostMXN || 0), 0);
    const totalRegularMinutes = reports.reduce((sum, r) => sum + r.regularMinutes, 0);
    const totalOvertimeMinutes = reports.reduce((sum, r) => sum + r.totalOvertimeMinutes, 0);

    let simulation: OvertimeSummaryResult["simulation"] = null;
    if (simulationHours && simulationHours !== 48 && baselineSummary) {
        const deltaCostMXN = Math.max(0, Math.round((totalEstimatedCostMXN - baselineSummary.totalEstimatedCostMXN) * 100) / 100);
        const percentIncrease = baselineSummary.totalEstimatedCostMXN > 0
            ? Math.round((deltaCostMXN / baselineSummary.totalEstimatedCostMXN) * 1000) / 10
            : (totalEstimatedCostMXN > 0 ? 100 : 0);
        const additionalOvertimeMinutes = Math.max(0, totalOvertimeMinutes - baselineSummary.totalOvertimeMinutes);

        simulation = {
            isSimulated: true,
            simulationWeeklyHours: simulationHours,
            baselineWeeklyHours: 48,
            baselineCostMXN: baselineSummary.totalEstimatedCostMXN,
            simulatedCostMXN: Math.round(totalEstimatedCostMXN * 100) / 100,
            deltaCostMXN,
            percentIncrease,
            additionalOvertimeMinutes,
            additionalOvertimeHours: Math.round((additionalOvertimeMinutes / 60) * 10) / 10
        };
    }

    return {
        totalEmployees,
        totalRegularMinutes,
        totalOvertimeMinutes,
        totalEstimatedCostMXN: Math.round(totalEstimatedCostMXN * 100) / 100,
        employeesWithOvertime,
        employeesExceedingLimit,
        employeesNearLimit,
        complianceRate: totalEmployees > 0 ? Math.round(((totalEmployees - employeesExceedingLimit) / totalEmployees) * 100) : 100,
        averageOvertimePerEmployee: totalEmployees > 0 ? Math.round(totalOvertimeMinutes / totalEmployees) : 0,
        overtimeByType: {
            diurnal: reports.reduce((sum, r) => sum + r.overtimeMinutes.diurnal, 0),
            nocturnal: reports.reduce((sum, r) => sum + r.overtimeMinutes.nocturnal, 0),
            holiday: reports.reduce((sum, r) => sum + r.overtimeMinutes.holiday, 0),
            weekly: reports.reduce((sum, r) => sum + r.overtimeMinutes.weekly, 0)
        },
        simulation
    };
}
