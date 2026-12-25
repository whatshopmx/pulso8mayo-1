import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { branchEquipments, equipmentMaintenanceHistory as history } from "@/lib/db/schema/equipment";
import { eq, and, gte, lt, inArray } from "drizzle-orm";
import { ApiHandler } from "@/lib/api/response";
import { equipmentRequestAccess } from "@/lib/equipment/access";
import { equipmentCalendarRange } from "@/lib/equipment/calendar-range";

export async function GET(request: NextRequest) {
  try {
    const access = await equipmentRequestAccess(request);
    const range = equipmentCalendarRange(request.nextUrl.searchParams);
    if (access.scope.kind === "NONE") return ApiHandler.success([]);
    const records = await db.select({ maintenance: history, equipment: branchEquipments }).from(history)
      .innerJoin(branchEquipments, and(eq(branchEquipments.id, history.equipmentId),
        eq(branchEquipments.companyId, history.companyId), eq(branchEquipments.branchId, history.branchId)))
      .where(and(eq(history.companyId, access.companyId),
        access.scope.kind === "BRANCH" ? eq(history.branchId, access.scope.branchId) : undefined,
        range.includeOverdue ? inArray(history.status, ["SCHEDULED", "IN_PROGRESS", "OVERDUE"]) : gte(history.scheduledDate, range.start),
        lt(history.scheduledDate, range.endExclusive),
      )).orderBy(history.scheduledDate, history.id);
    return ApiHandler.success(records);
  } catch (error) { return ApiHandler.error(error); }
}
