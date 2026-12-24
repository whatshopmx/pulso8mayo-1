import { NextRequest } from "next/server";
import { z } from "zod";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { equipmentRequestAccess } from "@/lib/equipment/access";
import { changeEquipmentAlert } from "@/lib/services/equipment-alert-service";

const schema = z.object({ action: z.enum(["ACKNOWLEDGE", "RESOLVE"]), notes: z.string().trim().min(1).max(2000).optional() });

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const access = await equipmentRequestAccess(request);
    if (!access.canWrite) throw ApiError.forbidden("No tienes permisos para modificar alertas de equipos.");
    const id = z.string().uuid().parse((await params).id);
    const data = schema.parse(await request.json());
    const alert = await changeEquipmentAlert({ ...data, id, companyId: access.companyId, scope: access.scope, actorId: access.user.id });
    return ApiHandler.success(alert);
  } catch (error) { return ApiHandler.error(error); }
}
