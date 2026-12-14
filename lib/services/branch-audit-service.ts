import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { branches, companies, configChangeLogs, users } from "@/lib/db/schema";
import { ApiError } from "@/lib/api/error";
import { configChangeReasonSchema } from "@/lib/company/config-change-reason";
import { branchAuditKey, branchAuditSnapshot, branchCreationId, sameBranchAuditSnapshot } from "@/lib/company/branch-audit-contract";
import { createBranchSchema, updateBranchSchema, type CreateBranchInput, type UpdateBranchInput } from "@/lib/validations/branch";
import type { DbExecutor } from "./fefo-allocator";

type AuditAuthor = { actorId: string; reason: string };
async function lockCompany(tx: DbExecutor, companyId: string) {
  const [company] = await tx.select({ id: companies.id }).from(companies).where(eq(companies.id, companyId)).for("update");
  if (!company) throw ApiError.notFound("Company not found");
}
async function assertOwnPeople(tx: DbExecutor, companyId: string, identifiers: Array<string | null | undefined>) {
  const ids = [...new Set(identifiers.filter(id => id !== null && id !== undefined))];
  const people = await tx.select({ id: users.id }).from(users)
    .where(and(eq(users.companyId, companyId), inArray(users.id, ids))).orderBy(asc(users.id)).for("share");
  if (people.length !== ids.length) throw ApiError.badRequest("El autor o responsable no pertenece a esta empresa.");
}
async function withManager(tx: DbExecutor, row: typeof branches.$inferSelect) {
  const [manager] = row.managerId ? await tx.select({ id: users.id, name: users.name, email: users.email, role: users.role })
    .from(users).where(and(eq(users.id, row.managerId), eq(users.companyId, row.companyId))).limit(1) : [];
  return { ...row, managerId: manager ? row.managerId : null, manager: manager ?? null };
}
async function writeBranchChange(companyId: string, branchId: string, data: UpdateBranchInput, author: AuditAuthor, deactivate: boolean) {
  const reason = configChangeReasonSchema.parse(author.reason);
  if (!author.actorId?.trim()) throw ApiError.badRequest("Falta el autor del cambio.");
  return db.transaction(async tx => {
    await lockCompany(tx, companyId);
    const [previous] = await tx.select().from(branches)
      .where(and(eq(branches.id, branchId), eq(branches.companyId, companyId))).for("update");
    if (!previous) throw ApiError.notFound("Branch not found");
    const patch = { ...data };
    const ownership = data.ownershipType ?? previous.ownershipType;
    if (!deactivate) {
      const franchisee = data.franchiseeUserId !== undefined ? data.franchiseeUserId : previous.franchiseeUserId;
      if (ownership === "FRANCHISE" && !franchisee) throw ApiError.badRequest("Elige quién responde por la sucursal: sin franquiciatario no se puede ver.");
      // Validate submitted identifiers even when OWNED will clear the franchisee.
      const franchiseeToCheck = data.franchiseeUserId !== undefined ? data.franchiseeUserId : ownership === "FRANCHISE" ? franchisee : null;
      await assertOwnPeople(tx, companyId, [author.actorId, data.managerId !== undefined ? data.managerId : previous.managerId, franchiseeToCheck]);
      if (ownership === "OWNED") patch.franchiseeUserId = null;
    } else await assertOwnPeople(tx, companyId, [author.actorId]);
    if (sameBranchAuditSnapshot(previous, { ...previous, ...patch })) return withManager(tx, previous);
    const [updated] = await tx.update(branches).set(patch)
      .where(and(eq(branches.id, branchId), eq(branches.companyId, companyId))).returning();
    const action = previous.active !== false && updated.active === false ? "DEACTIVATE" : "UPDATE";
    await tx.insert(configChangeLogs).values({ companyId, userId: author.actorId,
      fieldName: branchAuditKey(updated.id, action), oldValue: branchAuditSnapshot(previous), newValue: branchAuditSnapshot(updated),
      reason, performedAt: sql`clock_timestamp()`,
    });
    return withManager(tx, updated);
  });
}
export async function updateAuditedBranch(companyId: string, branchId: string, input: UpdateBranchInput, author: AuditAuthor) {
  const data = updateBranchSchema.parse(input);
  if (!Object.values(data).some(value => value !== undefined)) throw ApiError.badRequest("Incluye al menos un dato de sucursal.");
  return writeBranchChange(companyId, branchId, data, author, false);
}
export async function deactivateAuditedBranch(companyId: string, branchId: string, author: AuditAuthor) {
  return writeBranchChange(companyId, branchId, { active: false }, author, true);
}

/** Replay returns the current branch without overwriting edits or reactivating a deactivated unit. */
export async function createAuditedBranch(companyId: string, input: Omit<CreateBranchInput, "companyId">, author: AuditAuthor, requestId: string) {
  const reason = configChangeReasonSchema.parse(author.reason);
  if (!author.actorId?.trim()) throw ApiError.badRequest("Falta el autor del cambio.");
  const id = branchCreationId(companyId, requestId);
  const data = createBranchSchema.parse({ ...input, companyId });
  const normalized = { ...data, ownershipType: data.ownershipType ?? "OWNED",
    franchiseeUserId: data.ownershipType === "FRANCHISE" ? data.franchiseeUserId ?? null : null, active: true };
  return db.transaction(async tx => {
    await lockCompany(tx, companyId);
    await assertOwnPeople(tx, companyId, [author.actorId]);
    const [creation] = await tx.select().from(configChangeLogs)
      .where(and(eq(configChangeLogs.companyId, companyId), eq(configChangeLogs.fieldName, branchAuditKey(id, "CREATE")))).limit(1);
    const [existing] = await tx.select().from(branches)
      .where(and(eq(branches.id, id), eq(branches.companyId, companyId))).for("update");
    if (creation) {
      if (!existing || creation.userId !== author.actorId || creation.reason !== reason ||
        !creation.newValue || typeof creation.newValue !== "object" ||
        !sameBranchAuditSnapshot(creation.newValue as Record<string, unknown>, normalized)) {
        throw ApiError.conflict("Esta petición de alta ya se usó con otros datos o autor. Revisa las sucursales antes de crear otra.");
      }
      return { ...await withManager(tx, existing), replayed: true };
    }
    if (existing) throw ApiError.conflict("La identidad de esta alta ya está ocupada. Revisa las sucursales.");
    await assertOwnPeople(tx, companyId, [author.actorId, data.managerId, data.franchiseeUserId]);
    const [created] = await tx.insert(branches).values({ ...normalized, id }).returning();
    await tx.insert(configChangeLogs).values({ companyId, userId: author.actorId,
      fieldName: branchAuditKey(id, "CREATE"), oldValue: null, newValue: branchAuditSnapshot(created), reason,
      performedAt: sql`clock_timestamp()`,
    });
    return { ...await withManager(tx, created), replayed: false };
  });
}
