import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { employeeCommunications, communicationReadReceipts, users, employeeProfiles } from '@/lib/db/schema';
import { eq, and, desc, or, sql, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { WhatsAppService } from '@/lib/services/whatsapp-service';
import { withTenantAuth, withRoleAuth } from '@/lib/api/with-auth';
import { assertBranchOfCompany, enforceBranchScope } from '@/lib/branch-scope';
import type { Role } from '@/lib/permissions';
import type { UserRole } from '@/lib/rbac/permissions';
import { inngest } from '@/lib/inngest/client';
import {
  canReadCommunication,
  communicationVisibilityCondition,
  loadCommunicationActor,
  pickEditableCommunicationFields,
  validateAnnouncementScope,
} from '@/lib/services/communication-access';

// QSR-17 — publicar es de mando; el alcance se resuelve desde la sesión.
const MANAGEMENT_ROLES: UserRole[] = ['SUPER_ADMIN', 'OWNER', 'ADMIN', 'GERENTE', 'SUPERVISOR'];

const createAnnouncementSchema = z.object({
  branchId: z.string().uuid().optional().nullable(),
  communicationType: z.enum(['MESSAGE', 'ANNOUNCEMENT', 'NOTIFICATION', 'POLICY']).default('ANNOUNCEMENT'),
  title: z.string().min(1).max(200),
  content: z.string().min(1),
  targetType: z.enum(['INDIVIDUAL', 'DEPARTMENT', 'BRANCH', 'COMPANY']).default('COMPANY'),
  targetIds: z.array(z.string()).optional(),
  targetRoles: z.array(z.string()).optional(),
  isPinned: z.boolean().default(false),
  deliveredVia: z.array(z.string()).optional(),
});

// GET - List announcements
export const GET = withTenantAuth(async (request: NextRequest, { auth }) => {
  try {
    const { searchParams } = new URL(request.url);
    const branchId = searchParams.get('branchId');
    const type = searchParams.get('type');
    const pinnedOnly = searchParams.get('pinnedOnly');
    const page = parseInt(searchParams.get('page') || '1');
    const limit = parseInt(searchParams.get('limit') || '20');

    // QSR-16 — el listado de anuncios usa la misma audiencia que
    // /api/communications: sin esto, un EMPLEADO veía borradores y mensajes
    // individuales ajenos por la puerta de los anuncios.
    const conditions = [communicationVisibilityCondition(await loadCommunicationActor({
      companyId: auth.tenantId,
      userId: auth.user.id,
      role: auth.user.role,
      branchId: auth.branchId,
    }))];

    if (branchId) conditions.push(eq(employeeCommunications.branchId, branchId));
    if (type) conditions.push(eq(employeeCommunications.communicationType, type));
    if (pinnedOnly === 'true') conditions.push(eq(employeeCommunications.isPinned, true));

    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(employeeCommunications)
      .where(and(...conditions));

    const announcements = await db
      .select({
        id: employeeCommunications.id,
        companyId: employeeCommunications.companyId,
        branchId: employeeCommunications.branchId,
        communicationType: employeeCommunications.communicationType,
        title: employeeCommunications.title,
        content: employeeCommunications.content,
        targetType: employeeCommunications.targetType,
        targetIds: employeeCommunications.targetIds,
        targetRoles: employeeCommunications.targetRoles,
        status: employeeCommunications.status,
        isPinned: employeeCommunications.isPinned,
        sentAt: employeeCommunications.sentAt,
        deliveredVia: employeeCommunications.deliveredVia,
        readCount: employeeCommunications.readCount,
        totalRecipients: employeeCommunications.totalRecipients,
        createdBy: employeeCommunications.createdBy,
        createdAt: employeeCommunications.createdAt,
        authorName: users.name,
      })
      .from(employeeCommunications)
      .leftJoin(users, eq(employeeCommunications.createdBy, users.id))
      .where(and(...conditions))
      .orderBy(desc(employeeCommunications.isPinned), desc(employeeCommunications.createdAt))
      .limit(limit)
      .offset((page - 1) * limit);

    return NextResponse.json({
      announcements,
      pagination: { page, limit, total: count, totalPages: Math.ceil(count / limit) },
    });
  } catch (error) {
    console.error('Error fetching announcements:', error);
    return NextResponse.json({ error: 'Failed to fetch announcements' }, { status: 500 });
  }
});

// POST - Create announcement
export const POST = withRoleAuth(MANAGEMENT_ROLES, async (request: NextRequest, { auth }) => {
  try {
    const body = await request.json();
    const validated = createAnnouncementSchema.safeParse(body);

    if (!validated.success) {
      return NextResponse.json(
        { error: 'Invalid input', details: validated.error.issues },
        { status: 400 }
      );
    }

    const data = validated.data;

    // QSR-17 — sucursal y audiencia desde la sesión. Un gerente no publica en
    // otra sucursal ni para toda la empresa omitiendo `branchId`.
    const scopedBranchId = enforceBranchScope(auth.user.role as Role, auth.branchId, data.branchId ?? null);
    const actor = await loadCommunicationActor({
      companyId: auth.tenantId,
      userId: auth.user.id,
      role: auth.user.role,
      branchId: auth.branchId,
    });
    const scope = validateAnnouncementScope(actor, {
      branchId: scopedBranchId,
      audience: {
        targetType: data.targetType,
        targetIds: data.targetIds ?? null,
        targetRoles: data.targetRoles ?? null,
      },
    });
    if ('code' in scope) {
      const status = scope.code === 'BRANCH_SCOPE' || scope.code === 'INSUFFICIENT_ROLE' ? 403 : 400;
      return NextResponse.json({ error: scope.message, code: scope.code }, { status });
    }
    if (scope.branchId) {
      await assertBranchOfCompany(auth.tenantId, scope.branchId);
    }

    // Audiencia efectiva: sin ids, una publicación de sucursal es para su sucursal.
    const audienceIds = (data.targetIds && data.targetIds.length > 0)
      ? data.targetIds
      : (data.targetType === 'BRANCH' && scope.branchId ? [scope.branchId] : []);

    // 1. Resolve Target Users to calculate totalRecipients — scoped to authenticated tenant
    const userConditions = [eq(users.companyId, auth.tenantId), isNull(users.deletedAt)];

    // La sucursal del actor acota los destinatarios aunque la audiencia sea nominal.
    if (scope.branchId) {
      userConditions.push(eq(users.branchId, scope.branchId));
    }

    // Role filtering
    if (data.targetRoles && data.targetRoles.length > 0) {
      userConditions.push(inArray(users.role, data.targetRoles as never));
    }

    // Branch filtering
    if (data.targetType === 'BRANCH' && audienceIds.length > 0) {
      userConditions.push(inArray(users.branchId, audienceIds));
    }

    // Individual targeting
    if (data.targetType === 'INDIVIDUAL' && audienceIds.length > 0) {
      userConditions.push(inArray(users.id, audienceIds));
    }

    let query = db.select({
      id: users.id,
      name: users.name,
      phone: users.phone,
      whatsappPhone: users.whatsappPhone,
    }).from(users);

    // Department filtering requires join with employeeProfiles
    if (data.targetType === 'DEPARTMENT' && audienceIds.length > 0) {
      // @ts-ignore - leftJoin might type weird in some versions but works
      query = query.leftJoin(employeeProfiles, eq(users.id, employeeProfiles.userId));
      userConditions.push(inArray(employeeProfiles.department, audienceIds));
    }

    const targetUsers = await query.where(and(...userConditions));

    // 2. Insert Announcement with calculated recipient count
    const [newAnnouncement] = await db
      .insert(employeeCommunications)
      .values({
        ...data,
        targetIds: audienceIds.length > 0 ? audienceIds : null,
        companyId: auth.tenantId,
        branchId: scope.branchId,
        createdBy: auth.user.id,
        status: 'SENT',
        sentAt: new Date(),
        totalRecipients: targetUsers.length,
      })
      .returning();

    // 3. Trigger Inngest broadcast if WhatsApp delivery requested
    if (data.deliveredVia?.includes('WHATSAPP') && targetUsers.length > 0) {
      try {
        await inngest.send({
          name: "communication/announcement.broadcast",
          data: {
            announcementId: newAnnouncement.id,
            companyId: auth.tenantId,
          },
        });
      } catch (inngestErr) {
        console.error("Error sending Inngest broadcast event:", inngestErr);
      }
    }

    return NextResponse.json(
      { announcement: newAnnouncement, message: 'Announcement created successfully' },
      { status: 201 }
    );
  } catch (error) {
    console.error('Error creating announcement:', error);
    return NextResponse.json({ error: 'Failed to create announcement' }, { status: 500 });
  }
});

// PATCH - Update announcement (pin/unpin, edit, archive)
export const PATCH = withRoleAuth(MANAGEMENT_ROLES, async (request: NextRequest, { auth }) => {
  try {
    const { searchParams } = new URL(request.url);
    const announcementId = searchParams.get('id');

    if (!announcementId) {
      return NextResponse.json({ error: 'ID is required' }, { status: 400 });
    }

    const body = await request.json();

    // QSR-17 — la transición no acepta estado, autor, empresa, sucursal,
    // audiencia ni métricas desde el cuerpo: sólo contenido, fijado y canales.
    const editable = pickEditableCommunicationFields(body as Record<string, unknown>);
    if (Object.keys(editable).length === 0) {
      return NextResponse.json({ error: 'Sin campos editables', code: 'INVALID_INPUT' }, { status: 400 });
    }

    const actor = await loadCommunicationActor({
      companyId: auth.tenantId,
      userId: auth.user.id,
      role: auth.user.role,
      branchId: auth.branchId,
    });
    const [existing] = await db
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
      .where(and(
        eq(employeeCommunications.id, announcementId),
        eq(employeeCommunications.companyId, auth.tenantId)
      ))
      .limit(1);

    if (!existing || !canReadCommunication(actor, existing)) {
      return NextResponse.json({ error: 'Announcement not found' }, { status: 404 });
    }
    if (actor.branchId && existing.branchId && existing.branchId !== actor.branchId) {
      return NextResponse.json({ error: 'Announcement not found' }, { status: 404 });
    }

    const [updated] = await db
      .update(employeeCommunications)
      .set({ ...editable, updatedAt: new Date() })
      .where(and(
        eq(employeeCommunications.id, announcementId),
        eq(employeeCommunications.companyId, auth.tenantId)
      ))
      .returning();

    if (!updated) {
      return NextResponse.json({ error: 'Announcement not found' }, { status: 404 });
    }

    return NextResponse.json({ announcement: updated, message: 'Updated successfully' });
  } catch (error) {
    console.error('Error updating announcement:', error);
    return NextResponse.json({ error: 'Failed to update announcement' }, { status: 500 });
  }
});

// DELETE - Delete announcement
export const DELETE = withRoleAuth(MANAGEMENT_ROLES, async (request: NextRequest, { auth }) => {
  try {
    const { searchParams } = new URL(request.url);
    const announcementId = searchParams.get('id');

    if (!announcementId) {
      return NextResponse.json({ error: 'ID is required' }, { status: 400 });
    }

    // QSR-17 — borrar exige poder leer y pertenecer a la empresa; el WHERE
    // lleva company_id para que un id ajeno no alcance otra empresa.
    const actor = await loadCommunicationActor({
      companyId: auth.tenantId,
      userId: auth.user.id,
      role: auth.user.role,
      branchId: auth.branchId,
    });
    const [existing] = await db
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
      .where(and(
        eq(employeeCommunications.id, announcementId),
        eq(employeeCommunications.companyId, auth.tenantId)
      ))
      .limit(1);

    if (!existing || !canReadCommunication(actor, existing)) {
      return NextResponse.json({ error: 'Announcement not found' }, { status: 404 });
    }
    if (actor.branchId && existing.branchId && existing.branchId !== actor.branchId) {
      return NextResponse.json({ error: 'Announcement not found' }, { status: 404 });
    }

    const deleted = await db
      .delete(employeeCommunications)
      .where(and(
        eq(employeeCommunications.id, announcementId),
        eq(employeeCommunications.companyId, auth.tenantId)
      ))
      .returning();

    if (deleted.length === 0) {
      return NextResponse.json({ error: 'Announcement not found' }, { status: 404 });
    }

    return NextResponse.json({ message: 'Announcement deleted successfully' });
  } catch (error) {
    console.error('Error deleting announcement:', error);
    return NextResponse.json({ error: 'Failed to delete announcement' }, { status: 500 });
  }
});
