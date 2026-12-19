import { NextRequest, NextResponse } from "next/server";
import { EmployeeDocumentService } from "@/lib/services/employee-document-service";
import { isApiError } from "@/lib/api/error";
import {
    assertCanManageDocuments,
    assertDocumentInScope,
    requireDocumentActor,
    resolveDocumentBranchFilter,
} from "@/lib/documents/document-access";

/**
 * PATCH /api/documents/validate
 * Validate or reject a document
 */
export async function PATCH(req: NextRequest) {
    try {
        const actor = await requireDocumentActor(req);
        assertCanManageDocuments(actor);

        const searchParams = req.nextUrl.searchParams;
        const documentId = searchParams.get("documentId");

        if (!documentId) {
            return NextResponse.json({ error: "documentId requerido" }, { status: 400 });
        }

        let body: { status?: unknown; rejectionReason?: string; notes?: string };
        try {
            body = (await req.json()) as { status?: unknown; rejectionReason?: string; notes?: string };
        } catch {
            return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
        }

        const { status, rejectionReason, notes } = body;

        if (typeof status !== "string" || !['VALIDATED', 'REJECTED', 'EXPIRED'].includes(status)) {
            return NextResponse.json(
                { error: "Status debe ser VALIDATED, REJECTED o EXPIRED" },
                { status: 400 }
            );
        }

        const existing = await EmployeeDocumentService.getDocument(documentId, actor.companyId);
        if (!existing) {
            return NextResponse.json({ error: "Documento no encontrado" }, { status: 404 });
        }
        await assertDocumentInScope(actor, existing, "manage");

        const document = await EmployeeDocumentService.validateDocument(
            documentId,
            actor.companyId,
            {
                status: status as 'VALIDATED' | 'REJECTED' | 'EXPIRED',
                validatedBy: actor.userId,
                rejectionReason,
                notes
            }
        );

        if (!document) {
            return NextResponse.json({ error: "Documento no encontrado" }, { status: 404 });
        }

        return NextResponse.json({ success: true, document });
    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Error validating document:", error);
        return NextResponse.json({ error: "Error al validar documento" }, { status: 500 });
    }
}

/**
 * GET /api/documents/validate
 * Get document compliance report
 */
export async function GET(req: NextRequest) {
    try {
        const actor = await requireDocumentActor(req);
        assertCanManageDocuments(actor);

        const searchParams = req.nextUrl.searchParams;
        const branchId = await resolveDocumentBranchFilter(actor, searchParams.get("branchId"));

        const report = await EmployeeDocumentService.generateComplianceReport(
            actor.companyId,
            branchId
        );

        return NextResponse.json(report);
    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Error fetching compliance report:", error);
        return NextResponse.json({ error: "Error interno" }, { status: 500 });
    }
}
