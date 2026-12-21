
import { SmartLinkService } from "@/lib/services/smart-link-service";
import { requireExecutionAccess, assertExecutionInScope } from "@/lib/workflows/execution-access";
import { isApiError } from "@/lib/api/error";
import { db } from "@/lib/db";
import { workflowInstances } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";

const generateSchema = z.object({
    instanceId: z.string().uuid(),
    templateId: z.string(),
    sessionId: z.string().uuid().optional(),
    expiresInMinutes: z.number().int().positive().optional(),
});

export async function POST(req: Request) {
    try {
        const actor = await requireExecutionAccess("update");

        const body = await req.json();
        const { instanceId, templateId, sessionId, expiresInMinutes } = generateSchema.parse(body);

        const instance = await db.query.workflowInstances.findFirst({
            where: eq(workflowInstances.id, instanceId),
        });
        if (!instance) {
            return NextResponse.json({ error: "Instancia no encontrada" }, { status: 404 });
        }

        await assertExecutionInScope(actor, instance);

        const result = await SmartLinkService.createSmartLink(
            instanceId,
            templateId,
            sessionId ?? null,
            expiresInMinutes
        );

        return NextResponse.json(result);
    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Error generating smart link:", error);
        if (error instanceof z.ZodError) {
            return new NextResponse("Invalid request data", { status: 400 });
        }
        return new NextResponse("Internal Server Error", { status: 500 });
    }
}
