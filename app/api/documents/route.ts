import { NextRequest, NextResponse } from "next/server";
import { EmployeeDocumentService, DocumentUploadRequest } from "@/lib/services/employee-document-service";
import { isApiError } from "@/lib/api/error";
import {
    assertCanManageDocuments,
    assertCanReadTeamDocuments,
    assertDocumentInScope,
    assertTargetUserInDocumentScope,
    isCorporateDocumentRole,
    requireDocumentActor,
    resolveDocumentBranchFilter,
} from "@/lib/documents/document-access";

/**
 * GET /api/documents
 * Get employee documents
 */
export async function GET(req: NextRequest) {
    try {
        const actor = await requireDocumentActor(req);
        const searchParams = req.nextUrl.searchParams;
        const userId = searchParams.get("userId");
        const documentId = searchParams.get("documentId");
        const documentType = searchParams.get("documentType");

        // Get specific document
        if (documentId) {
            const document = await EmployeeDocumentService.getDocument(documentId, actor.companyId);
            if (!document) {
                return NextResponse.json({ error: "Documento no encontrado" }, { status: 404 });
            }
            await assertDocumentInScope(actor, document, "read");
            return NextResponse.json({ document });
        }

        // Get documents by type (team read only, branch-scoped for non-corporate)
        if (documentType) {
            assertCanReadTeamDocuments(actor);
            const branchFilter = await resolveDocumentBranchFilter(actor, searchParams.get("branchId"));
            const documents = await EmployeeDocumentService.getDocumentsByType(
                actor.companyId,
                documentType as never
            );
            const scoped = branchFilter
                ? documents.filter((d) => d.branchId === branchFilter)
                : documents;
            return NextResponse.json({ documents: scoped });
        }

        // Get employee documents (default to current user if no userId)
        const targetUserId = userId || actor.userId;
        await assertTargetUserInDocumentScope(actor, targetUserId, "read");
        const documents = await EmployeeDocumentService.getEmployeeDocuments(
            targetUserId,
            actor.companyId
        );

        return NextResponse.json({ documents });
    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Error fetching documents:", error);
        return NextResponse.json({ error: "Error interno" }, { status: 500 });
    }
}

/**
 * POST /api/documents
 * Upload a new employee document
 */
export async function POST(req: NextRequest) {
    try {
        const actor = await requireDocumentActor(req);

        let body: Record<string, unknown>;
        try {
            body = (await req.json()) as Record<string, unknown>;
        } catch {
            return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
        }

        const targetUserId = (typeof body.userId === "string" && body.userId) || actor.userId;
        const target = await assertTargetUserInDocumentScope(actor, targetUserId, "upload");

        const requestedBranch = typeof body.branchId === "string" ? body.branchId : null;
        const resolvedBranch = isCorporateDocumentRole(actor.role)
            ? requestedBranch || target.branchId || undefined
            : target.branchId || actor.branchId || undefined;

        const uploadData: DocumentUploadRequest = {
            userId: target.userId,
            companyId: actor.companyId,
            branchId: resolvedBranch,
            documentType: body.documentType as DocumentUploadRequest["documentType"],
            documentName: body.documentName as string,
            documentUrl: body.documentUrl as string,
            fileKey: body.fileKey as string | undefined,
            fileSize: body.fileSize as number | undefined,
            mimeType: body.mimeType as string | undefined,
            uploadedBy: actor.userId,
            issueDate: body.issueDate ? new Date(String(body.issueDate)) : undefined,
            expirationDate: body.expirationDate ? new Date(String(body.expirationDate)) : undefined,
            isRequired: Boolean(body.isRequired),
            notes: body.notes as string | undefined,
        };

        // Validate required fields
        if (!uploadData.documentType || !uploadData.documentName || !uploadData.documentUrl) {
            return NextResponse.json(
                { error: "documentType, documentName y documentUrl son requeridos" },
                { status: 400 }
            );
        }

        const document = await EmployeeDocumentService.uploadDocument(uploadData);
        return NextResponse.json({ success: true, document });
    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Error uploading document:", error);
        return NextResponse.json({ error: "Error al subir documento" }, { status: 500 });
    }
}

/**
 * DELETE /api/documents
 * Delete a document
 */
export async function DELETE(req: NextRequest) {
    try {
        const actor = await requireDocumentActor(req);
        assertCanManageDocuments(actor);

        const searchParams = req.nextUrl.searchParams;
        const documentId = searchParams.get("documentId");

        if (!documentId) {
            return NextResponse.json({ error: "documentId requerido" }, { status: 400 });
        }

        const existing = await EmployeeDocumentService.getDocument(documentId, actor.companyId);
        if (!existing) {
            return NextResponse.json({ error: "Documento no encontrado" }, { status: 404 });
        }
        await assertDocumentInScope(actor, existing, "manage");

        await EmployeeDocumentService.deleteDocument(documentId, actor.companyId);
        return NextResponse.json({ success: true });
    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Error deleting document:", error);
        return NextResponse.json({ error: "Error al eliminar documento" }, { status: 500 });
    }
}
