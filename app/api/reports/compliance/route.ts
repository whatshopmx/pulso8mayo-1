import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { isApiError } from "@/lib/api/error";
import { enforceBranchScope } from "@/lib/branch-scope";
import type { Role } from "@/lib/permissions";
import { ComplianceReportService } from "@/lib/services/ComplianceReportService";
import { db } from "@/lib/db";
import { branches } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

const COMPLIANCE_REPORT_READ_ROLES: ReadonlySet<string> = new Set([
    "SUPER_ADMIN",
    "OWNER",
    "ADMIN",
    "GERENTE",
    "SUPERVISOR",
    "READONLY",
]);

const COMPLIANCE_REPORT_WRITE_ROLES: ReadonlySet<string> = new Set([
    "SUPER_ADMIN",
    "OWNER",
    "ADMIN",
    "GERENTE",
    "SUPERVISOR",
]);

/**
 * GET /api/reports/compliance
 * Generate compliance reports (NOM-251, NOM-035)
 */
export async function GET(req: NextRequest) {
    try {
        const session = await getSession();
        if (!session?.user?.companyId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }
        const userRole = ((session.user as { role?: string }).role || "EMPLEADO") as Role;
        if (!COMPLIANCE_REPORT_READ_ROLES.has(userRole)) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        const { searchParams } = new URL(req.url);
        const type = searchParams.get("type");
        const branchId = searchParams.get("branchId");
        const startDate = searchParams.get("startDate");
        const endDate = searchParams.get("endDate");

        if (!type || !["NOM-251", "NOM-035", "LABOR_LAW"].includes(type)) {
            return NextResponse.json({ error: "Invalid report type" }, { status: 400 });
        }

        if (!branchId || !startDate || !endDate) {
            return NextResponse.json({ 
                error: "Branch ID, start date, and end date required" 
            }, { status: 400 });
        }

        const effectiveBranchId = enforceBranchScope(
            userRole,
            (session.user as { branchId?: string | null }).branchId ?? null,
            branchId
        );
        if (!effectiveBranchId || effectiveBranchId !== branchId) {
            return NextResponse.json({ error: "Forbidden: branch outside your scope" }, { status: 403 });
        }

        // Verify branch belongs to user's company
        const branch = await db.query.branches.findFirst({
            where: eq(branches.id, effectiveBranchId)
        });

        if (!branch || branch.companyId !== session.user.companyId) {
            return NextResponse.json({ error: "Branch not found" }, { status: 404 });
        }

// Generate report
    const service = new ComplianceReportService();
    await service.generateReport(
      type as "NOM-251" | "NOM-035" | "LABOR_LAW",
      {
        startDate: new Date(startDate),
        endDate: new Date(endDate),
        branchId: effectiveBranchId,
        companyId: session.user.companyId
      }
    );

    // For JSON format, we need to get the data object
    // The service returns Uint8Array (PDF bytes), so for JSON we need to call the specific method
    if (type === "NOM-251") {
      const data = await service.generateNOM251Report({
        startDate: new Date(startDate),
        endDate: new Date(endDate),
        branchId,
        companyId: session.user.companyId
      });
      return NextResponse.json(data);
    } else if (type === "NOM-035") {
      const data = await service.generateNOM035Report({
        startDate: new Date(startDate),
        endDate: new Date(endDate),
        branchId,
        companyId: session.user.companyId
      });
      return NextResponse.json(data);
    }

    return NextResponse.json({ error: "Report type not supported for JSON format" }, { status: 400 });

    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("[Compliance Reports API] Error:", error);
        return NextResponse.json(
            { error: "Internal server error" },
            { status: 500 }
        );
    }
}

/**
 * POST /api/reports/compliance
 * Generate and email compliance report
 */
export async function POST(req: NextRequest) {
    try {
        const session = await getSession();
        if (!session?.user?.companyId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }
        const userRole = ((session.user as { role?: string }).role || "EMPLEADO") as Role;
        if (!COMPLIANCE_REPORT_WRITE_ROLES.has(userRole)) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        const body = await req.json();
        const { type, branchId, startDate, endDate } = body;

        if (!type || !branchId || !startDate || !endDate) {
            return NextResponse.json({ 
                error: "Type, branch ID, start date, and end date required" 
            }, { status: 400 });
        }

        const effectiveBranchId = enforceBranchScope(
            userRole,
            (session.user as { branchId?: string | null }).branchId ?? null,
            branchId
        );
        if (!effectiveBranchId || effectiveBranchId !== branchId) {
            return NextResponse.json({ error: "Forbidden: branch outside your scope" }, { status: 403 });
        }

        // Verify branch
        const branch = await db.query.branches.findFirst({
            where: eq(branches.id, effectiveBranchId)
        });

        if (!branch || branch.companyId !== session.user.companyId) {
            return NextResponse.json({ error: "Branch not found" }, { status: 404 });
        }

    // Generate report
    const service = new ComplianceReportService();
    await service.generateReport(
      type,
      {
        startDate: new Date(startDate),
        endDate: new Date(endDate),
        branchId: effectiveBranchId,
        companyId: session.user.companyId
      }
    );

    // TODO: Send email with PDF attachment
    // For now, return success
    return NextResponse.json({
      success: true,
      message: "Report generated successfully. Email functionality pending."
    });

    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("[Compliance Reports API] Error:", error);
        return NextResponse.json(
            { error: "Internal server error" },
            { status: 500 }
        );
    }
}
