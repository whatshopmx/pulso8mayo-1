import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { employeeCommunications, communicationReadReceipts, users } from '@/lib/db/schema';
import { eq, and, desc, sql } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantAuth, withRoleAuth } from '@/lib/api/with-auth';
import { ApiError } from '@/lib/api/error';
import { assertBranchOfCompany, enforceBranchScope } from '@/lib/branch-scope';
import type { Role } from '@/lib/permissions';
import type { UserRole } from '@/lib/rbac/permissions';
import {
  canReadCommunication,
  communicationVisibilityCondition,
  loadCommunicationActor,
  validateAnnouncementScope,
} from '@/lib/services/communication-access';

const MANAGEMENT_ROLES: UserRole[] = ['SUPER_ADMIN', 'OWNER', 'ADMIN', 'GERENTE', 'SUPERVISOR'];

// Validation schemas — companyId y userId siempre vienen de la sesión, nunca del cliente.
const createCommunicationSchema = z.object({
  branchId: z.string().uuid().optional().nullable(),
  communicationType: z.enum(['MESSAGE', 'ANNOUNCEMENT', 'NOTIFICATION']),
  title: z.string().min(1).max(200),
  content: z.string().min(1),
  targetType: z.enum(['INDIVIDUAL', 'DEPARTMENT', 'BRANCH', 'COMPANY']),
  targetIds: z.array(z.string()).optional(),
  isPinned: z.boolean().default(false),
  deliveredVia: z.array(z.enum(['EMAIL', 'WHATSAPP', 'IN_APP'])).default(['IN_APP']),
});

const sendCommunicationSchema = z.object({
  communicationId: z.string().uuid(),
});

const markAsReadSchema = z.object({
  communicationId: z.string().uuid(),
});

// GET - List communications scoped strictly to the authenticated tenant
export const GET = withTenantAuth(async (request: NextRequest, { auth }) => {
  const { searchParams } = new URL(request.url);
  const communicationType = searchParams.get('communicationType');
  const status = searchParams.get('status');
  const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '20', 10) || 20));

  const conditions = [communicationVisibilityCondition(await loadCommunicationActor({
    companyId: auth.tenantId,
    userId: auth.user.id,
    role: auth.user.role,
    branchId: auth.branchId,
  }))];

  if (communicationType) {
    conditions.push(eq(employeeCommunications.communicationType, communicationType as 'MESSAGE' | 'ANNOUNCEMENT' | 'NOTIFICATION'));
  }
  if (status) {
    conditions.push(eq(employeeCommunications.status, status));
  }

  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(employeeCommunications)
    .where(and(...conditions));

  const communications = await db
    .select({
      id: employeeCommunications.id,
      companyId: employeeCommunications.companyId,
      branchId: employeeCommunications.branchId,
      communicationType: employeeCommunications.communicationType,
      title: employeeCommunications.title,
      content: employeeCommunications.content,
      targetType: employeeCommunications.targetType,
      targetIds: employeeCommunications.targetIds,
      status: employeeCommunications.status,
      isPinned: employeeCommunications.isPinned,
      sentAt: employeeCommunications.sentAt,
      deliveredVia: employeeCommunications.deliveredVia,
      readCount: employeeCommunications.readCount,
      totalRecipients: employeeCommunications.totalRecipients,
      createdAt: employeeCommunications.createdAt,
      createdBy: employeeCommunications.createdBy,
      creatorName: users.name,
    })
    .from(employeeCommunications)
    .leftJoin(users, eq(employeeCommunications.createdBy, users.id))
    .where(and(...conditions))
    .orderBy(desc(employeeCommunications.isPinned), desc(employeeCommunications.createdAt))
    .limit(limit)
    .offset((page - 1) * limit);

  return NextResponse.json({
    communications,
    pagination: {
      page,
      limit,
      total: count,
      totalPages: Math.ceil(count / limit),
    },
  });
});

// POST - Create a new communication (management roles only, tenant from session)
export const POST = withRoleAuth(MANAGEMENT_ROLES, async (request: NextRequest, { auth }) => {
  const body = await request.json();
  const validated = createCommunicationSchema.safeParse(body);

  if (!validated.success) {
    return NextResponse.json(
      { error: 'Invalid input', details: validated.error.issues },
      { status: 400 }
    );
  }

  const data = validated.data;
  // QSR-17 — la sucursal se resuelve desde la sesión: omitir `branchId` no
  // amplía el alcance de un rol de sucursal.
  const scopedBranchId = enforceBranchScope(auth.user.role as Role, auth.branchId, data.branchId ?? null);
  const actor = await loadCommunicationActor({
    companyId: auth.tenantId,
    userId: auth.user.id,
    role: auth.user.role,
    branchId: auth.branchId,
  });
  const scope = validateAnnouncementScope(actor, {
    branchId: scopedBranchId,
    audience: { targetType: data.targetType, targetIds: data.targetIds, targetRoles: data.targetRoles },
  });
  if (!scope.ok) {
    if (scope.code === 'INSUFFICIENT_ROLE' || scope.code === 'BRANCH_SCOPE') {
      throw ApiError.forbidden(scope.message);
    }
    throw ApiError.badRequest(scope.message);
  }

  if (scope.branchId) {
    await assertBranchOfCompany(auth.tenantId, scope.branchId);
  }

  const [newCommunication] = await db
    .insert(employeeCommunications)
    .values({
      ...data,
      companyId: auth.tenantId,
      branchId: scope.branchId,
      status: 'DRAFT',
      createdBy: auth.user.id,
    })
    .returning();

  return NextResponse.json(
    { communication: newCommunication, message: 'Communication created successfully' },
    { status: 201 }
  );
});

// PATCH - Send communication (management roles) or mark as read (authenticated user)
export const PATCH = withTenantAuth(async (request: NextRequest, { auth }) => {
  const { searchParams } = new URL(request.url);
  const action = searchParams.get('action'); // 'send' or 'mark-read'
  const body = await request.json();

  if (action === 'send') {
    if (!MANAGEMENT_ROLES.includes(auth.user.role)) {
      throw ApiError.forbidden('No tienes permiso para publicar comunicados.');
    }

    const validated = sendCommunicationSchema.safeParse(body);
    if (!validated.success) {
      return NextResponse.json(
        { error: 'Invalid input', details: validated.error.issues },
        { status: 400 }
      );
    }

    // QSR-16 — publicar exige poder leer el borrador: 404 para lo que no es de
    // la empresa, no es del autor (ni de un administrador) o queda en otra
    // sucursal. Así no se confirma la existencia de mensajes ajenos.
    const actor = await loadCommunicationActor({
      companyId: auth.tenantId,
      userId: auth.user.id,
      role: auth.user.role,
      branchId: auth.branchId,
    });
    const [draft] = await db
      .select({
        id: employeeCommunications.id,
        companyId: employeeCommunications.companyId,
        branchId: employeeCommunications.branchId,
        status: employeeCommunications.status,
        targetType: employeeCommunications.targetType,
        targetIds: employeeCommunications.targetIds,
        targetRoles: employeeCommunications.targetRoles,
        createdBy: employeeCommunications.createdBy,
      })
      .from(employeeCommunications)
      .where(
        and(
          eq(employeeCommunications.id, validated.data.communicationId),
          eq(employeeCommunications.companyId, auth.tenantId)
        )
      )
      .limit(1);

    if (!draft || !canReadCommunication(actor, draft)) {
      return NextResponse.json(
        { error: 'Communication not found' },
        { status: 404 }
      );
    }

    // Una sucursal sólo publica lo suyo; lo corporativo lo firma la empresa.
    if (actor.branchId && draft.branchId && draft.branchId !== actor.branchId) {
      return NextResponse.json(
        { error: 'Communication not found' },
        { status: 404 }
      );
    }

    // QSR-17 — la transición conserva el alcance de la sesión: un rol de
    // sucursal no publica un borrador corporativo ni de otra sucursal.
    const scope = validateAnnouncementScope(actor, {
      branchId: draft.branchId,
      audience: {
        targetType: draft.targetType as 'INDIVIDUAL' | 'DEPARTMENT' | 'BRANCH' | 'COMPANY',
        targetIds: Array.isArray(draft.targetIds) ? draft.targetIds as string[] : null,
        targetRoles: Array.isArray(draft.targetRoles) ? draft.targetRoles as string[] : null,
      },
    });
    if (!scope.ok) {
      return NextResponse.json(
        { error: scope.message },
        { status: scope.code === 'BRANCH_SCOPE' || scope.code === 'INSUFFICIENT_ROLE' ? 403 : 400 }
      );
    }

    const [updatedCommunication] = await db
      .update(employeeCommunications)
      .set({
        status: 'SENT',
        sentAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(employeeCommunications.id, validated.data.communicationId),
          eq(employeeCommunications.companyId, auth.tenantId)
        )
      )
      .returning();

    if (!updatedCommunication) {
      return NextResponse.json(
        { error: 'Communication not found' },
        { status: 404 }
      );
    }

    return NextResponse.json({
      communication: updatedCommunication,
      message: 'Communication sent successfully',
    });
  } else if (action === 'mark-read') {
    const validated = markAsReadSchema.safeParse(body);
    if (!validated.success) {
      return NextResponse.json(
        { error: 'Invalid input', details: validated.error.issues },
        { status: 400 }
      );
    }

    // QSR-16 — sólo se registra lectura de lo publicado y dirigido al actor:
    // un borrador, un mensaje individual ajeno o una publicación de otra
    // sucursal responden 404 sin confirmar que existan.
    const [comm] = await db
      .select({
        id: employeeCommunications.id,
        companyId: employeeCommunications.companyId,
        branchId: employeeCommunications.branchId,
        status: employeeCommunications.status,
        targetType: employeeCommunications.targetType,
        targetIds: employeeCommunications.targetIds,
        targetRoles: employeeCommunications.targetRoles,
        createdBy: employeeCommunications.createdBy,
      })
      .from(employeeCommunications)
      .where(
        and(
          eq(employeeCommunications.id, validated.data.communicationId),
          eq(employeeCommunications.companyId, auth.tenantId)
        )
      )
      .limit(1);

    const actor = await loadCommunicationActor({
      companyId: auth.tenantId,
      userId: auth.user.id,
      role: auth.user.role,
      branchId: auth.branchId,
    });
    if (!comm || comm.status !== 'SENT' || !canReadCommunication(actor, comm)) {
      return NextResponse.json(
        { error: 'Communication not found' },
        { status: 404 }
      );
    }

    const [existingReceipt] = await db
      .select()
      .from(communicationReadReceipts)
      .where(
        and(
          eq(communicationReadReceipts.communicationId, validated.data.communicationId),
          eq(communicationReadReceipts.userId, auth.user.id)
        )
      );

    if (!existingReceipt) {
      await db
        .insert(communicationReadReceipts)
        .values({
          communicationId: validated.data.communicationId,
          userId: auth.user.id,
        });

      await db
        .update(employeeCommunications)
        .set({
          readCount: sql`${employeeCommunications.readCount} + 1`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(employeeCommunications.id, validated.data.communicationId),
            eq(employeeCommunications.companyId, auth.tenantId)
          )
        );
    }

    return NextResponse.json({
      message: 'Marked as read',
    });
  } else {
    return NextResponse.json(
      { error: 'Invalid action' },
      { status: 400 }
    );
  }
});
