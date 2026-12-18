import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import { BillingService, PlanId } from "@/lib/services/billing-service";
import { isApiError } from "@/lib/api/error";
import { configChangeReasonSchema } from "@/lib/company/config-change-reason";
import { z } from "zod";

const BILLING_ROLES = new Set(["SUPER_ADMIN", "OWNER", "ADMIN"]);

export async function GET() {
    try {
        const session = await auth.api.getSession({
            headers: await headers()
        });
        if (!session?.user?.companyId) {
            return new NextResponse("Unauthorized", { status: 401 });
        }

        const plan = await BillingService.getCompanyPlan(session.user.companyId);
        return NextResponse.json(plan);
    } catch (error) {
        console.error("Error fetching plan:", error);
        return new NextResponse("Internal Server Error", { status: 500 });
    }
}

const subscribeSchema = z.object({
    planId: z.enum(['FREE', 'BASIC', 'PRO', 'ENTERPRISE']),
    reason: configChangeReasonSchema.optional(),
});

export async function POST(req: Request) {
    try {
        const session = await auth.api.getSession({
            headers: await headers()
        });
        if (!session?.user?.id || !session?.user?.companyId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        if (!BILLING_ROLES.has(session.user.role)) {
            return NextResponse.json(
                { error: "Solo OWNER o ADMIN pueden modificar el plan de suscripción." },
                { status: 403 }
            );
        }

        let rawBody: unknown;
        try {
            rawBody = await req.json();
        } catch {
            return NextResponse.json({ error: "Cuerpo JSON inválido" }, { status: 400 });
        }

        const parsed = subscribeSchema.safeParse(rawBody);
        if (!parsed.success) {
            return NextResponse.json(
                { error: parsed.error.issues[0]?.message || "Datos inválidos" },
                { status: 400 }
            );
        }

        const result = await BillingService.subscribe(
            session.user.companyId,
            parsed.data.planId as PlanId,
            { actorId: session.user.id, reason: parsed.data.reason }
        );
        return NextResponse.json(result);

    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Error subscribing:", error);
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
}
