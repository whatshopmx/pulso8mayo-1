import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { branches, configChangeLogs, electronicRegistryReadiness } from "@/lib/db/schema";
import { ApiError } from "@/lib/api/error";

export const ELECTRONIC_REGISTRY_STATUSES = ["OFF", "WIRING", "READY"] as const;
export type ElectronicRegistryStatus = (typeof ELECTRONIC_REGISTRY_STATUSES)[number];

export const ELECTRONIC_REGISTRY_LEGAL_META = {
  legalBasis: "LFT Art. 132 fr. XXXIV (lineamientos STPS, vigor 1-ene-2027)",
  effectiveFrom: "2027-01-01",
  enforcedToday: false,
  note: "Estado informativo de preparación por sucursal; OFF o sin captura no activa obligaciones ni bloquea operación.",
} as const;

export interface BranchReadinessItem {
  branchId: string;
  branchName: string;
  status: ElectronicRegistryStatus;
  registrySystemName: string | null;
  signedAgreementUrl: string | null;
  notes: string | null;
  updatedAt: Date | null;
  configured: boolean;
}

export interface UpsertBranchReadinessInput {
  branchId: string;
  status: ElectronicRegistryStatus;
  registrySystemName?: string | null;
  signedAgreementUrl?: string | null;
  notes?: string | null;
}

export async function listElectronicRegistryReadiness(
  companyId: string,
  branchId?: string | null,
): Promise<{
  legalMeta: typeof ELECTRONIC_REGISTRY_LEGAL_META;
  items: BranchReadinessItem[];
}> {
  const branchWhere = branchId
    ? and(eq(branches.companyId, companyId), eq(branches.id, branchId))
    : eq(branches.companyId, companyId);

  const [branchRows, readinessRows] = await Promise.all([
    db
      .select({ id: branches.id, name: branches.name })
      .from(branches)
      .where(branchWhere),
    db
      .select()
      .from(electronicRegistryReadiness)
      .where(
        branchId
          ? and(
              eq(electronicRegistryReadiness.companyId, companyId),
              eq(electronicRegistryReadiness.branchId, branchId),
            )
          : eq(electronicRegistryReadiness.companyId, companyId),
      ),
  ]);

  const byBranch = new Map(readinessRows.map((row) => [row.branchId, row]));

  const items: BranchReadinessItem[] = branchRows.map((b) => {
    const row = byBranch.get(b.id);
    const rawStatus = row?.status;
    const status: ElectronicRegistryStatus =
      rawStatus === "WIRING" || rawStatus === "READY" ? rawStatus : "OFF";
    return {
      branchId: b.id,
      branchName: b.name,
      status,
      registrySystemName: row?.registrySystemName ?? null,
      signedAgreementUrl: row?.signedAgreementUrl ?? null,
      notes: row?.notes ?? null,
      updatedAt: row?.updatedAt ?? null,
      configured: Boolean(row),
    };
  });

  return { legalMeta: ELECTRONIC_REGISTRY_LEGAL_META, items };
}

export async function upsertElectronicRegistryReadiness(
  companyId: string,
  actorId: string,
  input: UpsertBranchReadinessInput,
): Promise<BranchReadinessItem> {
  const [branch] = await db
    .select({ id: branches.id, name: branches.name })
    .from(branches)
    .where(and(eq(branches.id, input.branchId), eq(branches.companyId, companyId)))
    .limit(1);

  if (!branch) {
    throw ApiError.notFound("Sucursal no encontrada en esta empresa.");
  }

  const [previous] = await db
    .select()
    .from(electronicRegistryReadiness)
    .where(
      and(
        eq(electronicRegistryReadiness.companyId, companyId),
        eq(electronicRegistryReadiness.branchId, input.branchId),
      ),
    )
    .limit(1);

  const cleanSystem = input.registrySystemName?.trim() || null;
  const cleanUrl = input.signedAgreementUrl?.trim() || null;
  const cleanNotes = input.notes?.trim() || null;
  const now = new Date();

  const [saved] = await db
    .insert(electronicRegistryReadiness)
    .values({
      companyId,
      branchId: input.branchId,
      status: input.status,
      registrySystemName: cleanSystem,
      signedAgreementUrl: cleanUrl,
      notes: cleanNotes,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [electronicRegistryReadiness.companyId, electronicRegistryReadiness.branchId],
      set: {
        status: input.status,
        registrySystemName: cleanSystem,
        signedAgreementUrl: cleanUrl,
        notes: cleanNotes,
        updatedAt: now,
      },
    })
    .returning();

  await db.insert(configChangeLogs).values({
    companyId,
    userId: actorId,
    fieldName: `electronic_registry_readiness:${input.branchId}`,
    oldValue: previous
      ? {
          status: previous.status,
          registrySystemName: previous.registrySystemName,
          signedAgreementUrl: previous.signedAgreementUrl,
          notes: previous.notes,
        }
      : null,
    newValue: {
      status: saved.status,
      registrySystemName: saved.registrySystemName,
      signedAgreementUrl: saved.signedAgreementUrl,
      notes: saved.notes,
    },
  });

  return {
    branchId: branch.id,
    branchName: branch.name,
    status: saved.status as ElectronicRegistryStatus,
    registrySystemName: saved.registrySystemName ?? null,
    signedAgreementUrl: saved.signedAgreementUrl ?? null,
    notes: saved.notes ?? null,
    updatedAt: saved.updatedAt ?? now,
    configured: true,
  };
}
