import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { hasPermission, type Role } from "@/lib/permissions";
import { enforceBranchScope, assertBranchOfCompany } from "@/lib/branch-scope";
import { isApiError } from "@/lib/api/error";
import { PeriodService } from "@/lib/services/period-service";
import { z } from "zod";

const createPeriodSchema = z.object({
  branchId: z.string().uuid(),
  periodStart: z.string(),
  periodEnd: z.string(),
  notes: z.string().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session?.user?.id || !session?.user?.companyId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const role = ((session.user as { role?: Role }).role ?? "EMPLEADO") as Role;
    if (!hasPermission(role, "inventory", "update")) {
      return NextResponse.json({ error: "No tienes permisos para crear períodos de inventario" }, { status: 403 });
    }

    const body = await req.json();
    const validated = createPeriodSchema.parse(body);
    const branchId = enforceBranchScope(role, session.user.branchId, validated.branchId);
    if (!branchId) {
      return NextResponse.json({ error: "Sucursal requerida" }, { status: 400 });
    }
    await assertBranchOfCompany(session.user.companyId, branchId);

    const period = await PeriodService.createPeriod({
      companyId: session.user.companyId,
      branchId,
      periodStart: new Date(validated.periodStart),
      periodEnd: new Date(validated.periodEnd),
      notes: validated.notes,
    });

    return NextResponse.json({ success: true, period });
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error("Error creating period:", error);
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: "Invalid data", details: error.issues }, { status: 400 });
    }
    return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to create period" }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session?.user?.id || !session?.user?.companyId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const role = ((session.user as { role?: Role }).role ?? "EMPLEADO") as Role;
    if (!hasPermission(role, "inventory", "read")) {
      return NextResponse.json({ error: "No tienes permisos para consultar períodos" }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const branchId = enforceBranchScope(role, session.user.branchId, searchParams.get("branchId")) || undefined;
    if (branchId) {
      await assertBranchOfCompany(session.user.companyId, branchId);
    }

    const periods = await PeriodService.getPeriods(session.user.companyId, branchId);

    return NextResponse.json({ success: true, periods });
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error("Error listing periods:", error);
    return NextResponse.json({ error: "Failed to list periods" }, { status: 500 });
  }
}
