import { and, asc, eq, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { branches, companies, configChangeLogs, users } from "@/lib/db/schema";
import { setTenantContext } from "@/lib/db/tenant-context";
import { ApiError } from "@/lib/api/error";
import { configChangeReasonSchema } from "@/lib/company/config-change-reason";
import { branchAuditKey, branchAuditSnapshot } from "@/lib/company/branch-audit-contract";
import type { DbExecutor } from "./fefo-allocator";

export type InviteCanonicalRole = "EMPLEADO" | "GERENTE";
export type InviteAcceptanceChannel = "WEB_JOIN" | "WHATSAPP_JOIN";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PRIVILEGED_ROLES = new Set(["SUPER_ADMIN", "OWNER", "ADMIN", "SUPERVISOR"]);

export function parseInviteToken(raw: unknown): string {
  if (!raw || typeof raw !== "string") {
    throw ApiError.badRequest("Invalid or missing invite token");
  }
  const normalized = raw.trim().toLowerCase();
  if (!UUID_REGEX.test(normalized)) {
    throw ApiError.badRequest("Invalid invite token format");
  }
  return normalized;
}

type ResolvedInvite = {
  branch: typeof branches.$inferSelect;
  role: InviteCanonicalRole;
  isManagerInvite: boolean;
};

async function resolveBranchInviteCapability(
  executor: DbExecutor,
  normalizedToken: string,
  lockRows: boolean,
): Promise<ResolvedInvite> {
  const baseQuery = executor
    .select()
    .from(branches)
    .where(
      or(
        eq(branches.inviteToken, normalizedToken),
        eq(branches.managerInviteToken, normalizedToken),
      ),
    )
    .orderBy(asc(branches.id));

  const matches = lockRows ? await baseQuery.for("update") : await baseQuery;

  if (matches.length === 0) {
    throw ApiError.badRequest("Invalid invite link");
  }
  if (matches.length > 1) {
    throw ApiError.conflict("La invitación es ambigua y no puede aplicarse.");
  }

  const branch = matches[0];
  const matchesEmployee = branch.inviteToken?.toLowerCase() === normalizedToken;
  const matchesManager = branch.managerInviteToken?.toLowerCase() === normalizedToken;

  if (matchesEmployee && matchesManager) {
    throw ApiError.conflict("La invitación es ambigua y no puede aplicarse.");
  }
  if (branch.active === false) {
    throw ApiError.badRequest("La sucursal de esta invitación no está activa.");
  }

  return {
    branch,
    role: matchesManager ? "GERENTE" : "EMPLEADO",
    isManagerInvite: matchesManager,
  };
}

/**
 * Read-only preflight before creating a new Auth account so invalid, inactive,
 * or ambiguous tokens never produce orphan users.
 */
export async function preflightBranchInviteToken(rawToken: unknown): Promise<{
  normalizedToken: string;
  companyId: string;
  branchId: string;
  role: InviteCanonicalRole;
}> {
  const normalizedToken = parseInviteToken(rawToken);
  const { branch, role } = await resolveBranchInviteCapability(db, normalizedToken, false);
  return {
    normalizedToken,
    companyId: branch.companyId,
    branchId: branch.id,
    role,
  };
}

export interface AcceptBranchInviteInput {
  inviteToken: string;
  subjectUserId: string;
  existing: boolean;
  channel: InviteAcceptanceChannel;
  name?: string;
  phone?: string;
}

export interface AcceptBranchInviteResult {
  userId: string;
  existing: boolean;
  role: InviteCanonicalRole;
  replayed: boolean;
}

export async function acceptBranchInvite(
  input: AcceptBranchInviteInput,
): Promise<AcceptBranchInviteResult> {
  const normalizedToken = parseInviteToken(input.inviteToken);
  const preflight = await resolveBranchInviteCapability(db, normalizedToken, false);

  return db.transaction(async (tx) => {
    // Lock in canonical order: companies -> branches -> users (matches branch-audit-service).
    const [company] = await tx
      .select({ id: companies.id })
      .from(companies)
      .where(eq(companies.id, preflight.branch.companyId))
      .for("update");
    if (!company) {
      throw ApiError.notFound("Company not found");
    }

    await setTenantContext(tx, {
      companyId: company.id,
      actorId: input.subjectUserId,
    });

    const { branch, role, isManagerInvite } = await resolveBranchInviteCapability(
      tx,
      normalizedToken,
      true,
    );
    if (branch.companyId !== company.id) {
      throw ApiError.conflict("La invitación cambió de empresa durante la aceptación.");
    }

    const [subject] = await tx
      .select()
      .from(users)
      .where(eq(users.id, input.subjectUserId))
      .for("update");
    if (!subject) {
      throw ApiError.notFound("User not found");
    }

    if (subject.companyId !== null && subject.companyId !== branch.companyId) {
      throw ApiError.conflict(
        "Tu cuenta ya pertenece a otra empresa; una invitación no puede transferir tu membresía.",
      );
    }

    if (subject.role && PRIVILEGED_ROLES.has(subject.role)) {
      throw ApiError.conflict(
        "Tu rol actual no puede ser modificado mediante una invitación de sucursal.",
      );
    }

    if (subject.role && subject.role !== "EMPLEADO" && subject.role !== "GERENTE") {
      throw ApiError.conflict("Tu rol actual no es elegible para una invitación de sucursal.");
    }

    if (subject.role === "GERENTE" && role === "EMPLEADO") {
      throw ApiError.conflict("Una invitación de empleado no puede degradar un rol de gerente.");
    }

    const sameMembership =
      subject.companyId === branch.companyId &&
      subject.branchId === branch.id &&
      subject.role === role;
    const sameManager = !isManagerInvite || branch.managerId === subject.id;

    if (sameMembership && sameManager) {
      return {
        userId: subject.id,
        existing: input.existing,
        role,
        replayed: true,
      };
    }

    const channelLabel = input.channel === "WHATSAPP_JOIN" ? "WhatsApp" : "web";
    const branchLabel = (branch.name?.trim() || "sucursal").slice(0, 120);
    const reason = configChangeReasonSchema.parse(
      `Aceptación de invitación ${channelLabel} como ${role} en ${branchLabel}`,
    );

    const userPatch: Partial<typeof users.$inferInsert> = {
      companyId: branch.companyId,
      branchId: branch.id,
      role,
    };
    const trimmedName = input.name?.trim();
    if (trimmedName) {
      userPatch.name = trimmedName;
    }
    const trimmedPhone = input.phone?.trim();
    if (trimmedPhone) {
      userPatch.whatsappPhone = trimmedPhone;
    }

    await tx.update(users).set(userPatch).where(eq(users.id, subject.id));

    await tx.insert(configChangeLogs).values({
      companyId: branch.companyId,
      userId: subject.id,
      fieldName: "user.branch_assignment",
      oldValue: {
        userId: subject.id,
        companyId: subject.companyId ?? null,
        branchId: subject.branchId ?? null,
        role: subject.role ?? null,
      },
      newValue: {
        userId: subject.id,
        companyId: branch.companyId,
        branchId: branch.id,
        role,
        channel: input.channel,
      },
      reason,
      performedAt: sql`clock_timestamp()`,
    });

    if (isManagerInvite && branch.managerId !== subject.id) {
      const [updatedBranch] = await tx
        .update(branches)
        .set({ managerId: subject.id })
        .where(and(eq(branches.id, branch.id), eq(branches.companyId, branch.companyId)))
        .returning();

      await tx.insert(configChangeLogs).values({
        companyId: branch.companyId,
        userId: subject.id,
        fieldName: branchAuditKey(updatedBranch.id, "UPDATE"),
        oldValue: branchAuditSnapshot(branch),
        newValue: branchAuditSnapshot(updatedBranch),
        reason,
        performedAt: sql`clock_timestamp()`,
      });
    }

    return {
      userId: subject.id,
      existing: input.existing,
      role,
      replayed: false,
    };
  });
}
