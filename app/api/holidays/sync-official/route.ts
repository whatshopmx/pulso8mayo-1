import { NextRequest } from "next/server";
import { HolidayService } from "@/lib/services/holiday-service";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { requireAuth, requireTenant } from "@/lib/tenant-context";

const HOLIDAY_WRITE_ROLES: ReadonlySet<string> = new Set([
    "SUPER_ADMIN",
    "OWNER",
    "ADMIN",
    "GERENTE",
]);

export async function POST(req: NextRequest) {
    try {
        const tenant = await requireTenant();
        const { user } = await requireAuth();
        if (!HOLIDAY_WRITE_ROLES.has(user.role)) {
            throw ApiError.forbidden("No tienes permisos para sincronizar días festivos oficiales.");
        }
        let year = new Date().getFullYear();

        try {
            const body = await req.json();
            if (body.year) year = Number(body.year);
        } catch {
            // body vacío es aceptable, default a año en curso
        }

        const result = await HolidayService.syncOfficialHolidays(tenant.id, year);
        return ApiHandler.success({
            message: `Festivos oficiales sincronizados correctamente para ${year}`,
            ...result,
        });
    } catch (error) {
        return ApiHandler.error(error);
    }
}
