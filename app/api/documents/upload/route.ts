import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { employeeDocuments } from '@/lib/db/schema';
import { handleDocumentUpload } from '@/lib/storage/upload-handler';
import { isApiError } from '@/lib/api/error';
import {
    assertTargetUserInDocumentScope,
    isCorporateDocumentRole,
    requireDocumentActor,
} from '@/lib/documents/document-access';

/**
 * POST /api/documents/upload
 * Upload document to R2 storage
 */
export async function POST(req: NextRequest) {
    try {
        const actor = await requireDocumentActor(req);

        const formData = await req.formData();
        const file = formData.get('file') as File;
        const documentType = formData.get('documentType') as string;
        const documentName = formData.get('documentName') as string;
        const requestedUserId = (formData.get('userId') as string) || actor.userId;
        const target = await assertTargetUserInDocumentScope(actor, requestedUserId, 'upload');

        const companyId = actor.companyId;
        const requestedBranchId = formData.get('branchId') as string | null;
        const branchId = isCorporateDocumentRole(actor.role)
            ? requestedBranchId || target.branchId || null
            : target.branchId || actor.branchId || null;
        const issueDate = formData.get('issueDate') as string;
        const expirationDate = formData.get('expirationDate') as string;
        const isRequired = formData.get('isRequired') === 'true';
        const notes = formData.get('notes') as string;

        // Validate required fields
        if (!file || !documentType || !documentName) {
            return NextResponse.json(
                { error: 'file, documentType, and documentName are required' },
                { status: 400 }
            );
        }

        // Convert file to buffer
        const bytes = await file.arrayBuffer();
        const buffer = Buffer.from(bytes);

        // Upload to R2
        const uploadResult = await handleDocumentUpload({
            companyId,
            userId: target.userId,
            documentType,
            fileName: file.name,
            file: buffer,
            mimeType: file.type,
        });

        // Save document record
        const [document] = await db
            .insert(employeeDocuments)
            .values({
                userId: target.userId,
                companyId,
                branchId,
                documentType: documentType as never,
                documentName,
                documentUrl: uploadResult.url,
                fileKey: uploadResult.fileKey,
                fileSize: uploadResult.fileSize,
                mimeType: uploadResult.mimeType,
                uploadedBy: actor.userId,
                issueDate: issueDate ? new Date(issueDate) : null,
                expirationDate: expirationDate ? new Date(expirationDate) : null,
                isRequired,
                status: 'PENDING',
                notes: notes || null,
            })
            .returning();

        return NextResponse.json({
            success: true,
            document,
            url: uploadResult.url,
        });
    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error('Error uploading document:', error);
        return NextResponse.json(
            { error: error instanceof Error ? error.message : 'Internal server error' },
            { status: 500 }
        );
    }
}
