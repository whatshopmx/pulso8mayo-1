import { NextRequest } from "next/server";
import { WorkflowTemplateService } from "@/lib/services/workflow-template-service";
import { ApiHandler } from "@/lib/api/response";
import { requireTemplateAccess } from "@/lib/workflows/template-access";

export async function POST(req: NextRequest) {
    try {
        const actor = await requireTemplateAccess("create");
        const body = await req.json();

        // Basic validation here or in service
        if (!body.steps || !Array.isArray(body.steps)) {
            throw new Error("Invalid steps format");
        }

        const template = await WorkflowTemplateService.createTemplate(body, actor.companyId);
        return ApiHandler.success(template, 201);
    } catch (error) {
        return ApiHandler.error(error);
    }
}

export async function GET() {
    try {
        const actor = await requireTemplateAccess("read");
        const templates = await WorkflowTemplateService.listTemplates(actor.companyId);
        return ApiHandler.success(templates);
    } catch (error) {
        return ApiHandler.error(error);
    }
}
