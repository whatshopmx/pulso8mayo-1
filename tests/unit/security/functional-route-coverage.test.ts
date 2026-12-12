import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = process.cwd();

const DOMAIN_ROOTS: Record<"FINANZAS" | "COMPRAS" | "RH", string[]> = {
  FINANZAS: [
    "app/api/finance",
    "app/api/budgets",
    "app/api/expenses",
    "app/api/cost-centers",
  ],
  COMPRAS: [
    "app/api/inventory/purchase-orders",
    "app/api/inventory/suppliers",
    "app/api/inventory/receiving",
    "app/api/inventory/invoices",
  ],
  RH: [
    "app/api/employees",
    "app/api/payroll",
    "app/api/vacations",
    "app/api/leave",
    "app/api/overtime",
    "app/api/labor",
  ],
};

/** Rutas ya cerradas en CF-05.c/d/e/g2/g3/g4/g5/g6: nunca pueden regresar a herencia ADMIN sin perfil funcional. */
const CERTIFIED_FUNCTIONAL_ROUTES = [
  "app/api/budgets/route.ts",
  "app/api/cost-centers/route.ts",
  "app/api/finance/payment-requests/route.ts",
  "app/api/finance/periods/route.ts",
  "app/api/finance/pnl/cost-centers/route.ts",
  "app/api/finance/pnl/frozen/route.ts",
  "app/api/finance/payees/route.ts",
  "app/api/finance/payees/[id]/route.ts",
  "app/api/finance/payees/[id]/finance/route.ts",
  "app/api/finance/expense-invoices/confirm/route.ts",
  "app/api/finance/expense-invoices/preview/route.ts",
  "app/api/finance/expense-invoices/[id]/xml/route.ts",
  "app/api/finance/approvals/inbox/route.ts",
  "app/api/finance/aggregator-settlements/route.ts",
  "app/api/finance/cash-flow/assumptions/route.ts",
  "app/api/finance/channel-imports/route.ts",
  "app/api/finance/commission-rates/route.ts",
  "app/api/finance/commissions/route.ts",
  "app/api/finance/indicators/route.ts",
  "app/api/finance/labor-cost/route.ts",
  "app/api/expenses/route.ts",
  "app/api/expenses/[id]/approve/route.ts",
  "app/api/expenses/[id]/pay/route.ts",
  "app/api/expenses/[id]/reschedule/route.ts",
  "app/api/expenses/approvals/route.ts",
  "app/api/expenses/budget-consumption/route.ts",
  "app/api/expenses/evidence/route.ts",
  "app/api/expenses/reject/route.ts",
  "app/api/inventory/purchase-orders/route.ts",
  "app/api/inventory/purchase-orders/[id]/route.ts",
  "app/api/inventory/purchase-orders/price-check/route.ts",
  "app/api/inventory/purchase-orders/suggestions/route.ts",
  "app/api/inventory/suppliers/route.ts",
  "app/api/inventory/suppliers/[id]/route.ts",
  "app/api/inventory/suppliers/[id]/items/route.ts",
  "app/api/inventory/suppliers/[id]/metrics/route.ts",
  "app/api/inventory/suppliers/[id]/scorecard/route.ts",
  "app/api/inventory/receiving/route.ts",
  "app/api/inventory/invoices/route.ts",
  "app/api/inventory/invoices/upload/route.ts",
  "app/api/inventory/invoices/[id]/route.ts",
  "app/api/inventory/invoices/[id]/approve-exception/route.ts",
  "app/api/employees/route.ts",
  "app/api/employees/[id]/route.ts",
  "app/api/employees/audit/route.ts",
  "app/api/employees/contracts/[id]/route.ts",
  "app/api/employees/create/route.ts",
  "app/api/employees/documents/expiring/route.ts",
  "app/api/employees/lifecycle/route.ts",
  "app/api/employees/search/route.ts",
  "app/api/employees/[id]/benefits/route.ts",
  "app/api/employees/[id]/contracts/route.ts",
  "app/api/employees/[id]/documents/route.ts",
  "app/api/employees/[id]/training/route.ts",
  "app/api/vacations/route.ts",
  "app/api/vacations/approve/route.ts",
  "app/api/vacations/history/route.ts",
  "app/api/leave/balances/route.ts",
  "app/api/leave/requests/route.ts",
  "app/api/leave/types/route.ts",
  "app/api/overtime/requests/route.ts",
  "app/api/overtime/requests/[id]/approve/route.ts",
  "app/api/overtime/requests/[id]/reject/route.ts",
  "app/api/labor/breaks/send-bulk-reminders/route.ts",
  "app/api/labor/breaks/send-reminder/route.ts",
  "app/api/labor/breaks/status/route.ts",
  "app/api/labor/emergency-departure/route.ts",
] as const;

function walkRouteFiles(relDir: string): string[] {
  const abs = join(REPO_ROOT, relDir);
  try {
    if (!statSync(abs).isDirectory()) return [];
  } catch {
    return [];
  }
  const results: string[] = [];
  for (const entry of readdirSync(abs, { withFileTypes: true })) {
    const childRel = join(relDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkRouteFiles(childRel));
    } else if (entry.isFile() && entry.name === "route.ts") {
      results.push(relative(REPO_ROOT, join(REPO_ROOT, childRel)).replace(/\\/g, "/"));
    }
  }
  return results.sort();
}

function classifyRoute(relPath: string): "EXPLICIT" | "ABAC" | "LEGACY_ADMIN" {
  const src = readFileSync(join(REPO_ROOT, relPath), "utf8");
  if (/hasFunctionalActorPermission|hasActorPermission|requireFunctionalPermissionApi|assertFunctionalPermission/.test(src)) {
    return "EXPLICIT";
  }
  if (/requirePermissionApi|journalPrincipal/.test(src)) {
    return "ABAC";
  }
  return "LEGACY_ADMIN";
}

describe("CF-05.g — Inventario y guardia anti-regresión de rutas funcionales (Finanzas, Compras, RH)", () => {
  it("ninguna ruta certificada en CF-05.c/d/e/g2/g3/g4 regresa a herencia ADMIN sin perfil funcional", () => {
    for (const relPath of CERTIFIED_FUNCTIONAL_ROUTES) {
      const src = readFileSync(join(REPO_ROOT, relPath), "utf8");
      expect(src, `${relPath} debe cargar identidad vía with-auth`).toMatch(/requireTenantAuth|withTenantAuth|withRoleAuth|loadPersistedFunctionalProfile/);
      expect(classifyRoute(relPath), `${relPath} perdió guardia funcional explícito`).toBe("EXPLICIT");
    }
  });

  it("no aumenta el número de rutas sin guardia funcional en Finanzas, Compras o RH (ratchet)", () => {
    const counts = {
      FINANZAS: { total: 0, explicit: 0, abac: 0, legacy: 0 },
      COMPRAS: { total: 0, explicit: 0, abac: 0, legacy: 0 },
      RH: { total: 0, explicit: 0, abac: 0, legacy: 0 },
    };

    for (const domain of Object.keys(DOMAIN_ROOTS) as Array<keyof typeof DOMAIN_ROOTS>) {
      const files = DOMAIN_ROOTS[domain].flatMap(walkRouteFiles);
      counts[domain].total = files.length;
      for (const file of files) {
        const cls = classifyRoute(file);
        if (cls === "EXPLICIT") counts[domain].explicit++;
        else if (cls === "ABAC") counts[domain].abac++;
        else counts[domain].legacy++;
      }
    }

    process.stdout.write(`Functional route coverage: ${JSON.stringify(counts)}\n`);

    // Techo máximo legacy-ADMIN: 0; el inventario se recalcula sobre el árbol actual.
    expect(counts.FINANZAS.legacy).toBe(0);
    expect(counts.COMPRAS.legacy).toBe(0);
    expect(counts.RH.legacy).toBe(0);

    // Piso mínimo de rutas explícitamente cubiertas
    expect(counts.FINANZAS.explicit).toBeGreaterThanOrEqual(28);
    expect(counts.COMPRAS.explicit).toBeGreaterThanOrEqual(14);
    expect(counts.RH.explicit).toBeGreaterThanOrEqual(25);
  });
});
