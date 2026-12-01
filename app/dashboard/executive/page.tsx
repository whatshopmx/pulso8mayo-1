/**
 * Executive Dashboard — Cockpit de Dirección & Unit Economics
 *
 * Route: /dashboard/executive
 * Audience: Dueño / Director General / Socio Operador (3 a 15 sucursales)
 *
 * Organizado en 3 modos de decisión vía ?view=cockpit|economics|liquidity:
 *  1. Despacho & Decisiones (La Rutina de 60 Segundos)
 *  2. Unit Economics & Prime Cost (Rentabilidad & Fugas de Margen)
 *  3. Oxígeno & Flujo 14D (Capital, Nómina e Hitos Críticos)
 */

import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { companies } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { ExecutiveTwinEngine } from "@/lib/services/executive-twin-engine";
import { CrossBranchService } from "@/lib/services/cross-branch-service";
import { buildAccessContextFrom } from "@/lib/rbac/abac";
import { hasPermission, type Role } from "@/lib/permissions";
import { getDefaultDashboard, type UserRole } from "@/lib/rbac/permissions";
import { MorningBriefService } from "@/lib/services/morning-brief-service";
import { ExecutiveDecisionService } from "@/lib/services/executive-decision-service";
import type { ExecutiveViewMode } from "@/components/dashboard/executive/executive-cockpit-header";
import { ExecutiveCockpitTabs } from "@/components/dashboard/executive/executive-cockpit-tabs";
import { ExecutiveDecisionDeck } from "@/components/dashboard/executive/executive-decision-deck";
import { ExecutiveCopilotCard } from "@/components/dashboard/executive/executive-copilot-card";
import { PrimeCostStackCard } from "@/components/dashboard/executive/prime-cost-stack-card";
import { PnlExecutiveWaterfall } from "@/components/dashboard/executive/pnl-executive-waterfall";
import { CashRunwayCard } from "@/components/dashboard/executive/cash-runway-card";
import type { CashFlowDay, Obligation } from "@/lib/services/intelligence/types";

interface PageProps {
  searchParams?: Promise<{ view?: string }>;
}

export default async function ExecutiveDashboardPage(props: PageProps) {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session) redirect("/sign-in");
  if (!session.user.companyId) redirect("/onboarding");

  const userRole = ((session.user as { role?: Role }).role ?? "EMPLEADO") as Role;
  if (!hasPermission(userRole, "executive", "read")) {
    redirect(getDefaultDashboard(userRole as UserRole));
  }
  const canResolveDecisions = hasPermission(userRole, "executive", "resolve");

  const companyId = session.user.companyId;

  // Resolve searchParams safely in Next.js 15+
  const resolvedParams = props.searchParams ? await props.searchParams : {};
  const rawView = resolvedParams?.view;
  const currentView: ExecutiveViewMode =
    rawView === "economics" || rawView === "liquidity" ? rawView : "cockpit";

  // C22 — el consolidado se calcula sobre lo que este actor puede ver: sin el
  // alcance, una sesión con empresa leía ventas, costos y nómina de sucursales
  // ajenas. Un rol que ve toda la empresa sigue viendo el consolidado completo.
  const alcance = buildAccessContextFrom(session.user as any) ?? undefined;

  // Fetch core executive models in parallel (incluye resoluciones ya despachadas)
  const [companyRow, twin, ranking, brief, resolvedDecisions] = await Promise.all([
    db.select({ name: companies.name }).from(companies).where(eq(companies.id, companyId)).limit(1),
    ExecutiveTwinEngine.getLatest(companyId),
    CrossBranchService.getBranchRanking(companyId, 30, alcance),
    MorningBriefService.getLatest(companyId),
    ExecutiveDecisionService.list(companyId),
  ]);

  const companyName = companyRow[0]?.name ?? "Grupo Restaurantero";

  // Compute Vital Signs Data
  const totalSalesCents = ranking.branches.reduce((acc, b) => acc + b.salesTotalCents, 0);
  const totalSalesMxn = totalSalesCents / 100;

  // Contador de pendientes = casos vivos menos los ya resueltos y persistidos.
  // Las claves replican la derivación de `ExecutiveDecisionDeck` (brief-<rank>-<title>
  // y el id de la anomalía) para que el badge del servidor y la cola coincidan.
  const decisionKeys = new Set<string>([
    ...(brief?.brief?.priorities ?? []).map((p) => `brief-${p.rank}-${p.title}`),
    ...(ranking.anomalies ?? []).map((a) => a.id),
  ]);
  const resolvedDecisionCount = Object.keys(resolvedDecisions).filter((key) =>
    decisionKeys.has(key)
  ).length;

  // C30 — la venta y los costos de red no se inventan cuando faltan: se pasan
  // como ausencia y la cabecera lo dice. Los valores del Twin conservan su
  // default propio (otro motor, fuera de este hallazgo).
  const hayVentasMedidas = ranking.branches.some((b) => b.quality?.sales === "MEASURED");

  const vitalSigns = {
    healthScore: twin?.healthScore ?? null,
    driftScore: twin?.driftScore ?? null,
    salesMonthMxn: hayVentasMedidas ? totalSalesMxn : null,
    salesTargetPercent: null,
    primeCostPercent: ranking.networkAveragePrimeCost,
    foodCostPercent: ranking.networkAverageFoodCost,
    laborCostPercent: ranking.networkAverageLaborCost,
    freeCash14dCents: twin?.projectedCashFlowCents ?? null,
    liquidityRisk: twin?.liquidityRisk ?? null,
    pendingDecisionsCount: Math.max(
      0,
      (brief?.brief?.priorities?.length ?? 0) + (ranking.anomalies?.length ?? 0) - resolvedDecisionCount
    ),
  };

  const cashFlowDays = (twin?.executiveState?.cashFlowProjection as CashFlowDay[]) ?? [];
  const obligations = (twin?.executiveState?.upcomingObligations as Obligation[]) ?? [];

  // Sucursal con la mayor fuga de Prime Cost: se destaca dentro de la cascada
  // P&L. Sólo entran las que tienen prime cost medido.
  const leakBranch =
    [...ranking.branches]
      .filter((b) => b.primeCostPercent !== null)
      .sort((a, b) => (b.primeCostPercent ?? 0) - (a.primeCostPercent ?? 0))[0] ?? null;

  // Fecha de referencia del servidor: mantiene determinista la proyección
  // preliminar de tesorería entre SSR e hidratación.
  const asOf = new Date().toISOString().slice(0, 10);

  return (
    <ExecutiveCockpitTabs
      companyName={companyName}
      data={vitalSigns}
      initialView={currentView}
      cockpit={
        <div className="space-y-6">
          <ExecutiveDecisionDeck
            priorities={brief?.brief?.priorities}
            anomalies={ranking.anomalies}
            initialResolutions={resolvedDecisions}
            canResolve={canResolveDecisions}
          />
          <ExecutiveCopilotCard />
        </div>
      }
      economics={
        <div className="space-y-6">
          <PrimeCostStackCard ranking={ranking} />
          <PnlExecutiveWaterfall
            salesTotalCents={totalSalesCents}
            foodCostPercent={vitalSigns.foodCostPercent}
            laborCostPercent={vitalSigns.laborCostPercent}
            leakBranch={leakBranch}
          />
        </div>
      }
      liquidity={
        <CashRunwayCard
          projectionData={cashFlowDays}
          obligations={obligations}
          liquidityRisk={vitalSigns.liquidityRisk}
          asOf={asOf}
        />
      }
    />
  );
}
