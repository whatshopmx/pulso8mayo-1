/**
 * OPE-03.handoff — Servicio de entrega de turno con pendientes trazables,
 * aceptación explícita del receptor e idempotencia ante reintentos.
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  branches,
  shiftHandoffItems,
  shiftHandoffs,
  users,
} from "@/lib/db/schema";
import { ApiError } from "@/lib/api/error";

export interface HandoffPendingItemInput {
  itemKey: string;
  originType: "WORKFLOW" | "EXCEPTION" | "MAINTENANCE" | "MANUAL";
  originId?: string | null;
  ownerId: string;
  title: string;
  notes?: string | null;
}

export async function createOrSyncShiftHandoff(params: {
  companyId: string;
  branchId: string;
  handoffKey: string;
  outgoingShift: string;
  incomingShift: string;
  handedOverBy: string;
  summaryNotes?: string | null;
  items: HandoffPendingItemInput[];
}) {
  const key = params.handoffKey.trim();
  if (!key) throw ApiError.badRequest("handoffKey es obligatorio.");

  for (const item of params.items) {
    if (!item.itemKey.trim() || !item.title.trim() || !item.ownerId.trim()) {
      throw ApiError.badRequest(
        "Cada pendiente debe incluir itemKey, title y ownerId (responsable).",
      );
    }
  }

  return db.transaction(async (tx) => {
    const [branch] = await tx
      .select({ id: branches.id })
      .from(branches)
      .where(and(eq(branches.id, params.branchId), eq(branches.companyId, params.companyId)))
      .limit(1);
    if (!branch) throw ApiError.notFound("Sucursal no encontrada para la empresa.");

    // Idempotente por (company_id, handoff_key): un reintento no duplica ni pierde pendientes.
    await tx
      .insert(shiftHandoffs)
      .values({
        companyId: params.companyId,
        branchId: params.branchId,
        handoffKey: key,
        outgoingShift: params.outgoingShift.trim(),
        incomingShift: params.incomingShift.trim(),
        handedOverBy: params.handedOverBy,
        summaryNotes: params.summaryNotes?.trim() || null,
        status: "PENDING_ACCEPTANCE",
      })
      .onConflictDoNothing();

    const [handoff] = await tx
      .select()
      .from(shiftHandoffs)
      .where(
        and(
          eq(shiftHandoffs.companyId, params.companyId),
          eq(shiftHandoffs.handoffKey, key),
        ),
      )
      .for("update");

    if (!handoff) {
      throw ApiError.conflict("No se pudo recuperar la entrega de turno.");
    }
    if (handoff.branchId !== params.branchId) {
      throw ApiError.forbidden("La entrega pertenece a otra sucursal.");
    }

    for (const item of params.items) {
      await tx
        .insert(shiftHandoffItems)
        .values({
          handoffId: handoff.id,
          companyId: params.companyId,
          itemKey: item.itemKey.trim(),
          originType: item.originType,
          originId: item.originId ?? null,
          ownerId: item.ownerId,
          title: item.title.trim(),
          notes: item.notes?.trim() || null,
          status: "OPEN",
        })
        .onConflictDoNothing();
    }

    const items = await tx
      .select()
      .from(shiftHandoffItems)
      .where(eq(shiftHandoffItems.handoffId, handoff.id));

    return { handoff, items };
  });
}

export async function acceptShiftHandoff(params: {
  companyId: string;
  branchId: string;
  handoffId: string;
  acceptedBy: string;
  acceptanceNotes?: string | null;
}) {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(shiftHandoffs)
      .where(
        and(
          eq(shiftHandoffs.id, params.handoffId),
          eq(shiftHandoffs.companyId, params.companyId),
        ),
      )
      .for("update");

    if (!existing) throw ApiError.notFound("Entrega de turno no encontrada.");
    if (existing.branchId !== params.branchId) {
      throw ApiError.forbidden("La entrega pertenece a otra sucursal.");
    }
    if (existing.handedOverBy === params.acceptedBy) {
      throw ApiError.forbidden(
        "El receptor debe ser distinto de quien entrega el turno (OPE-03.handoff).",
      );
    }
    if (existing.status === "ACCEPTED") {
      return { handoff: existing, alreadyAccepted: true };
    }

    const now = new Date();
    const [updated] = await tx
      .update(shiftHandoffs)
      .set({
        status: "ACCEPTED",
        acceptedBy: params.acceptedBy,
        acceptedAt: now,
        acceptanceNotes: params.acceptanceNotes?.trim() || null,
        updatedAt: now,
      })
      .where(eq(shiftHandoffs.id, existing.id))
      .returning();

    return { handoff: updated, alreadyAccepted: false };
  });
}

export async function listShiftHandoffs(params: {
  companyId: string;
  branchId?: string;
  limit?: number;
}) {
  const conditions = [eq(shiftHandoffs.companyId, params.companyId)];
  if (params.branchId) conditions.push(eq(shiftHandoffs.branchId, params.branchId));

  const rows = await db
    .select({
      handoff: shiftHandoffs,
      branchName: branches.name,
    })
    .from(shiftHandoffs)
    .leftJoin(branches, eq(shiftHandoffs.branchId, branches.id))
    .where(and(...conditions))
    .orderBy(desc(shiftHandoffs.handedOverAt))
    .limit(Math.min(100, Math.max(1, params.limit ?? 20)));

  if (rows.length === 0) return [];

  const handoffIds = rows.map((r) => r.handoff.id);
  const allItems = await db
    .select()
    .from(shiftHandoffItems)
    .where(
      and(
        eq(shiftHandoffItems.companyId, params.companyId),
        inArray(shiftHandoffItems.handoffId, handoffIds),
      ),
    );

  const userIds = new Set<string>();
  for (const r of rows) {
    if (r.handoff.handedOverBy) userIds.add(r.handoff.handedOverBy);
    if (r.handoff.acceptedBy) userIds.add(r.handoff.acceptedBy);
  }
  for (const item of allItems) {
    if (item.ownerId) userIds.add(item.ownerId);
  }

  const userNameMap = new Map<string, string>();
  if (userIds.size > 0) {
    const userRows = await db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, Array.from(userIds)));
    for (const u of userRows) {
      if (u.name) userNameMap.set(u.id, u.name);
    }
  }

  const itemsByHandoff = new Map<
    string,
    Array<(typeof allItems)[number] & { ownerName: string | null }>
  >();
  for (const item of allItems) {
    const list = itemsByHandoff.get(item.handoffId) ?? [];
    list.push({
      ...item,
      ownerName: userNameMap.get(item.ownerId) ?? null,
    });
    itemsByHandoff.set(item.handoffId, list);
  }

  return rows.map((r) => ({
    ...r.handoff,
    branchName: r.branchName ?? null,
    handedOverByName: userNameMap.get(r.handoff.handedOverBy) ?? null,
    acceptedByName: r.handoff.acceptedBy ? (userNameMap.get(r.handoff.acceptedBy) ?? null) : null,
    items: itemsByHandoff.get(r.handoff.id) ?? [],
  }));
}
