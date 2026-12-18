import { NextRequest, NextResponse } from "next/server";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { CompanyService } from "@/lib/services/company-service";
import { auth } from "@/lib/auth";
import { headers } from "next/headers";

export async function POST(req: NextRequest) {
    try {
        const session = await auth.api.getSession({
            headers: await headers()
        });

        if (!session?.user?.id) {
            throw ApiError.unauthorized();
        }

        let rawBody: unknown;
        try {
            rawBody = await req.json();
        } catch {
            throw ApiError.badRequest("Cuerpo JSON inválido");
        }
        if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
            throw ApiError.badRequest("Cuerpo JSON inválido");
        }

        const { companyName, branchName, address } = rawBody as Record<string, unknown>;
        const normalizedCompanyName = typeof companyName === "string" ? companyName.trim() : "";
        const normalizedBranchName = typeof branchName === "string" ? branchName.trim() : "";
        const normalizedAddress = typeof address === "string" ? address.trim() : "";

        if (!normalizedCompanyName) {
            throw ApiError.badRequest("El nombre de la empresa es obligatorio.");
        }
        if (!normalizedBranchName) {
            throw ApiError.badRequest("El nombre de la sucursal inicial es obligatorio.");
        }

        // Atomic bootstrap: locks user FOR UPDATE, rejects already-associated users (409),
        // creates company + default operating config + initial branch + user assignment in one transaction.
        const { company, branch } = await CompanyService.bootstrapCompany({
            company: {
                name: normalizedCompanyName,
                plan: "FREE",
            },
            ownerUserId: session.user.id,
            initialBranch: {
                name: normalizedBranchName,
                address: normalizedAddress,
                timezone: "America/Mexico_City",
            },
        });

        return NextResponse.json({
            success: true,
            company,
            branch,
            redirectUrl: "/dashboard"
        });
    } catch (error) {
        console.error("Onboarding Failed:", error);
        return ApiHandler.error(error);
    }
}
