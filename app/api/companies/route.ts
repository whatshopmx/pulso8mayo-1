import { NextRequest } from "next/server";
import { CompanyService } from "@/lib/services/company-service";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { createCompanySchema } from "@/lib/validations/company";
import { auth } from "@/lib/auth";
import { headers } from "next/headers";

export async function POST(req: NextRequest) {
    try {
        const session = await auth.api.getSession({ headers: await headers() });
        if (!session?.user?.id) throw ApiError.unauthorized();

        let body: unknown;
        try {
            body = await req.json();
        } catch {
            throw ApiError.badRequest("Cuerpo JSON inválido");
        }
        const data = createCompanySchema.parse(body);

        const company = await CompanyService.createCompany(data, session.user.id);
        return ApiHandler.success(company, 201);
    } catch (error) {
        return ApiHandler.error(error);
    }
}
