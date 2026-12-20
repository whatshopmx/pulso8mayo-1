import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  equipmentMaintenanceHistory,
} from "@/lib/db/schema";
import { eq, and, gte, lte, or } from "drizzle-orm";
import { addDays } from "date-fns";
import { requireAuth, requireTenant } from "@/lib/tenant-context";
import { resolveEquipmentScope } from "@/lib/equipment/scope";
import { ApiHandler } from "@/lib/api/response";

export async function GET(request: NextRequest) {
  try {
    const [{ user }, tenant] = await Promise.all([requireAuth(), requireTenant()]);
    if (!tenant.id) {
      return ApiHandler.error(new Error("Unauthorized"), 401);
    }

    const scope = resolveEquipmentScope(user.role, user.branchId ?? null, tenant.branchId ?? null);
    if (scope.kind === "NONE") {
      return ApiHandler.success([]);
    }

    const { searchParams } = new URL(request.url);
    const daysParam = searchParams.get("days");
    const days = daysParam ? parseInt(daysParam) : 60;

    const today = new Date();
    const endDate = addDays(today, days);

    const conditions = [
      eq(equipmentMaintenanceHistory.companyId, tenant.id),
      or(
        and(
          gte(equipmentMaintenanceHistory.scheduledDate, today),
          lte(equipmentMaintenanceHistory.scheduledDate, endDate)
        ),
        and(
          eq(equipmentMaintenanceHistory.status, "SCHEDULED"),
          gte(equipmentMaintenanceHistory.scheduledDate, new Date("1970-01-01")),
          lte(equipmentMaintenanceHistory.scheduledDate, today)
        )
      ),
    ];
    if (scope.kind === "BRANCH") {
      conditions.push(eq(equipmentMaintenanceHistory.branchId, scope.branchId));
    }

    const maintenanceRecords = await db.query.equipmentMaintenanceHistory.findMany({
      where: and(...conditions),
      orderBy: (history, { asc }) => [asc(history.scheduledDate)],
    });

    const overdueRecords = maintenanceRecords.filter(
      r => r.status === "SCHEDULED" && new Date(r.scheduledDate!) < today
    );

    const scheduledRecords = maintenanceRecords.filter(
      r => r.status === "SCHEDULED" && new Date(r.scheduledDate!) >= today
    );

    const allRecords = [...overdueRecords, ...scheduledRecords];

    const enriched = await Promise.all(
      allRecords.map(async (record) => {
        const equipment = await db.query.branchEquipments.findFirst({
          where: (equip, { eq }) => eq(equip.id, record.equipmentId),
        });
        return {
          maintenance: record,
          equipment: equipment || null,
        };
      })
    );

    return ApiHandler.success(enriched);
  } catch (error) {
    return ApiHandler.error(error);
  }
}
