import { NextRequest } from "next/server";
import { ApiHandler } from "@/lib/api/response";
import { equipmentRequestAccess } from "@/lib/equipment/access";
import { listEquipmentAlerts } from "@/lib/services/equipment-alert-service";

export async function GET(request: NextRequest) {
  try {
    const access = await equipmentRequestAccess(request);
    const alerts = await listEquipmentAlerts(access.companyId, access.scope);
    return ApiHandler.success({ alerts, scope: access.scope, canWrite: access.canWrite });
  } catch (error) { return ApiHandler.error(error); }
}
