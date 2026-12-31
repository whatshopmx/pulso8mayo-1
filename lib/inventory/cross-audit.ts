import {
  classifyInventoryAbc,
  type AbcClassifiableItem,
  type AbcCountClass,
} from "@/lib/inventory/abc-classification";

export interface CrossAuditBranch {
  id: string;
  name: string;
}

export interface CrossAuditItem extends AbcClassifiableItem {
  category: string;
  sku?: string | null;
}

export interface CrossAuditCandidateAuditor {
  id: string;
  name: string;
  role: string;
  branchId: string | null;
}

export interface CrossAuditPlan {
  branch: CrossAuditBranch;
  auditor: CrossAuditCandidateAuditor;
  items: Array<{
    id: string;
    name: string;
    sku: string | null;
    category: string;
    abcClass: AbcCountClass;
  }>;
  categories: string[];
  separationOfDutiesVerified: true;
}

export type CrossAuditPlanResult =
  | { ok: true; plan: CrossAuditPlan }
  | {
      ok: false;
      code: "NO_BRANCHES" | "NO_CRITICAL_ITEMS" | "NO_INDEPENDENT_AUDITOR";
      message: string;
    };

const CORPORATE_AUDITOR_ROLES = new Set([
  "SUPER_ADMIN",
  "OWNER",
  "ADMIN",
  "AREA_MANAGER",
]);

const CROSS_BRANCH_MANAGER_ROLES = new Set(["GERENTE", "MANAGER"]);

function shuffle<T>(list: readonly T[], random: () => number): T[] {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Planifica una auditoría cruzada aleatoria corporativa sobre los SKUs críticos
 * (Top 10 `A_CRITICAL`, con fallback a `B_HIGH_TURN` si aún no hay historial de costo),
 * garantizando separación de funciones: el auditor asignado nunca pertenece a la
 * sucursal auditada.
 */
export function selectCrossAuditPlan(params: {
  branches: readonly CrossAuditBranch[];
  items: readonly CrossAuditItem[];
  auditors: readonly CrossAuditCandidateAuditor[];
  recentBranchIds?: readonly string[];
  preferredBranchId?: string | null;
  sampleSize?: number;
  random?: () => number;
}): CrossAuditPlanResult {
  const random = params.random ?? Math.random;
  const sampleSize = Math.max(1, Math.min(10, Math.trunc(params.sampleSize ?? 5)));

  if (params.branches.length === 0) {
    return {
      ok: false,
      code: "NO_BRANCHES",
      message: "No hay sucursales activas disponibles para auditar.",
    };
  }

  // 1. Seleccionar sucursal objetivo (preferida o aleatoria evitando las recientes)
  let targetBranch: CrossAuditBranch | undefined;
  if (params.preferredBranchId) {
    targetBranch = params.branches.find((b) => b.id === params.preferredBranchId);
  }
  if (!targetBranch) {
    const recentSet = new Set(params.recentBranchIds ?? []);
    const freshBranches = params.branches.filter((b) => !recentSet.has(b.id));
    const pool = freshBranches.length > 0 ? freshBranches : params.branches;
    targetBranch = pool[Math.floor(random() * pool.length)];
  }

  // 2. Separación de funciones: nunca asignar a alguien adscrito a la sucursal auditada
  const eligible = params.auditors.filter((u) => {
    const role = (u.role || "").toUpperCase();
    if (!CORPORATE_AUDITOR_ROLES.has(role) && !CROSS_BRANCH_MANAGER_ROLES.has(role)) {
      return false;
    }
    if (u.branchId && u.branchId === targetBranch.id) {
      return false;
    }
    return true;
  });

  if (eligible.length === 0) {
    return {
      ok: false,
      code: "NO_INDEPENDENT_AUDITOR",
      message: `No hay un auditor independiente (ajeno a ${targetBranch.name}) disponible para garantizar separación de funciones.`,
    };
  }

  // Priorizar roles corporativos (OWNER/ADMIN/AREA_MANAGER) sobre gerentes de otra sucursal
  const corporateEligible = eligible.filter((u) =>
    CORPORATE_AUDITOR_ROLES.has((u.role || "").toUpperCase()),
  );
  const auditorPool = corporateEligible.length > 0 ? corporateEligible : eligible;
  const auditor = auditorPool[Math.floor(random() * auditorPool.length)];

  // 3. Seleccionar muestra aleatoria de SKUs críticos (A_CRITICAL -> fallback B_HIGH_TURN)
  const classified = classifyInventoryAbc(params.items);
  const critical = classified.filter((c) => c.abcClass === "A_CRITICAL");
  const candidatePool =
    critical.length > 0
      ? critical
      : classified.filter((c) => c.abcClass === "B_HIGH_TURN");

  if (candidatePool.length === 0) {
    return {
      ok: false,
      code: "NO_CRITICAL_ITEMS",
      message: "No hay SKUs críticos o de alto valor clasificados para auditar.",
    };
  }

  const sampled = shuffle(candidatePool, random).slice(0, sampleSize);
  const categories = Array.from(
    new Set(sampled.map((s) => s.item.category).filter((c) => Boolean(c?.trim()))),
  );

  if (categories.length === 0) {
    return {
      ok: false,
      code: "NO_CRITICAL_ITEMS",
      message: "Los SKUs críticos seleccionados no tienen categoría asignada.",
    };
  }

  return {
    ok: true,
    plan: {
      branch: targetBranch,
      auditor,
      items: sampled.map((s) => ({
        id: s.item.id,
        name: s.item.name,
        sku: s.item.sku ?? null,
        category: s.item.category,
        abcClass: s.abcClass,
      })),
      categories,
      separationOfDutiesVerified: true,
    },
  };
}
