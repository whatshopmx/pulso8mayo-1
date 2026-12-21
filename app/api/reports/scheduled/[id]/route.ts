import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import { db } from "@/lib/db";
import { reportTemplates } from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import { isApiError } from "@/lib/api/error";
import type { Role } from "@/lib/permissions";

const SCHEDULED_REPORT_WRITE_ROLES: ReadonlySet<Role> = new Set([
  "SUPER_ADMIN",
  "OWNER",
  "ADMIN",
  "GERENTE",
]);

interface ScheduleConfig {
  frequency?: string;
  time?: string;
  dayOfWeek?: string;
  dayOfMonth?: string;
  format?: string;
  timezone?: string;
}

function calculateNextRunDate(schedule: ScheduleConfig, fromDate: Date): Date | null {
  if (!schedule) return null;
  const next = new Date(fromDate);
  const frequency = schedule.frequency || "DAILY";
  switch (frequency) {
    case "DAILY": next.setDate(next.getDate() + 1); break;
    case "WEEKLY": next.setDate(next.getDate() + 7); break;
    case "MONTHLY": next.setMonth(next.getMonth() + 1); break;
    default: return null;
  }
  if (schedule.time) {
    const [hours, minutes] = schedule.time.split(":").map(Number);
    next.setHours(hours || 7, minutes || 0, 0, 0);
  }
  return next;
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth.api.getSession({ headers: await headers() });
    if (!session?.user?.companyId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const role = ((session.user as { role?: Role }).role ?? "EMPLEADO") as Role;
    if (!SCHEDULED_REPORT_WRITE_ROLES.has(role)) {
      return NextResponse.json(
        { error: "No tienes permisos para modificar reportes programados" },
        { status: 403 }
      );
    }

    const { id } = await params;

    const existing = await db
      .select()
      .from(reportTemplates)
      .where(
        and(
          eq(reportTemplates.id, id),
          eq(reportTemplates.companyId, session.user.companyId)
        )
      )
      .limit(1);

    if (existing.length === 0) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const body: Record<string, unknown> = await request.json();
    const targetBranchId =
      typeof body.branchId === "string" ? body.branchId : existing[0].branchId ?? null;
    const scope = resolveBranchScope(role, session.user.branchId ?? null, targetBranchId);
    if (
      scope.kind === "NONE" ||
      (scope.kind === "BRANCH" && targetBranchId && targetBranchId !== scope.branchId)
    ) {
      return NextResponse.json(
        { error: "No tienes permisos para modificar reportes de otra sucursal" },
        { status: 403 }
      );
    }
    if (typeof body.branchId === "string" && body.branchId) {
      await assertBranchOfCompany(session.user.companyId, body.branchId);
    }

    const updateData: Record<string, unknown> = {};

    if (body.name !== undefined) updateData.name = body.name;
    if (body.description !== undefined) updateData.description = body.description;
    if (body.dataSource !== undefined) updateData.dataSource = body.dataSource;
    if (body.fields !== undefined) updateData.fields = body.fields;
    if (body.branchId !== undefined) updateData.branchId = body.branchId;
    if (body.deliveryMethod !== undefined) updateData.deliveryMethod = body.deliveryMethod;
    if (body.deliveryEmails !== undefined) updateData.deliveryEmails = body.deliveryEmails;
    if (body.schedule !== undefined) {
      updateData.schedule = body.schedule;
      updateData.nextRunAt = calculateNextRunDate(body.schedule as ScheduleConfig, new Date());
    }

    const [report] = await db
      .update(reportTemplates)
      .set(updateData)
      .where(
        and(
          eq(reportTemplates.id, id),
          eq(reportTemplates.companyId, session.user.companyId)
        )
      )
      .returning();

    return NextResponse.json({ report });
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error("[SCHEDULED_REPORTS_PUT]", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth.api.getSession({ headers: await headers() });
    if (!session?.user?.companyId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const role = ((session.user as { role?: Role }).role ?? "EMPLEADO") as Role;
    if (!SCHEDULED_REPORT_WRITE_ROLES.has(role)) {
      return NextResponse.json(
        { error: "No tienes permisos para eliminar reportes programados" },
        { status: 403 }
      );
    }

    const { id } = await params;

    const existing = await db
      .select()
      .from(reportTemplates)
      .where(
        and(
          eq(reportTemplates.id, id),
          eq(reportTemplates.companyId, session.user.companyId)
        )
      )
      .limit(1);

    if (existing.length === 0) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const scope = resolveBranchScope(role, session.user.branchId ?? null, existing[0].branchId ?? null);
    if (
      scope.kind === "NONE" ||
      (scope.kind === "BRANCH" && existing[0].branchId && existing[0].branchId !== scope.branchId)
    ) {
      return NextResponse.json(
        { error: "No tienes permisos para eliminar reportes de otra sucursal" },
        { status: 403 }
      );
    }

    await db
      .delete(reportTemplates)
      .where(
        and(
          eq(reportTemplates.id, id),
          eq(reportTemplates.companyId, session.user.companyId)
        )
      );

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[SCHEDULED_REPORTS_DELETE]", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
