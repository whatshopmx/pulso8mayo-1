"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  OperationsTabs,
  type OperationsTabKey,
} from "@/components/dashboard/operations/operations-tabs";
import type { CompletionDataPoint } from "@/components/dashboard/operations/completion-rate-chart";
import type { ActiveFlow } from "@/components/dashboard/operations/active-workflows-list";
import { useBranch } from "@/lib/branch-context";

type PeriodOption = "7d" | "30d" | "90d";

const VALID_TABS: readonly OperationsTabKey[] = ["turno", "handoff", "inocuidad", "delivery"];

interface StatsState {
  key: string;
  completionRate: CompletionDataPoint[];
  activeWorkflows: ActiveFlow[];
  error: string | null;
}

export default function OperationsClient() {
  const searchParams = useSearchParams();
  // Branch scope flows from the header BranchScopeControl (AD-1).
  const { selectedBranchId } = useBranch();
  const branchId = selectedBranchId ?? "all";

  const startDate = searchParams.get("startDate");
  const endDate = searchParams.get("endDate");
  const tabParam = searchParams.get("tab") as OperationsTabKey | null;
  const initialTab: OperationsTabKey =
    tabParam && VALID_TABS.includes(tabParam) ? tabParam : "turno";

  const defaultPeriod: PeriodOption = (() => {
    if (!startDate) return "30d";
    const now = endDate ? new Date(endDate) : new Date();
    const start = new Date(startDate);
    const diffDays = Math.floor((now.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
    if (diffDays <= 8) return "7d";
    if (diffDays <= 32) return "30d";
    return "90d";
  })();

  const [period, setPeriod] = useState<PeriodOption>(defaultPeriod);
  const [attempt, setAttempt] = useState(0);
  const [stats, setStats] = useState<StatsState>({
    key: "",
    completionRate: [],
    activeWorkflows: [],
    error: null,
  });

  const requestKey = `${branchId}:${period}:${attempt}`;
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ days: period.replace("d", "") });
    if (branchId !== "all") params.set("branchId", branchId);

    fetch(`/api/reports/stats?${params.toString()}`, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error("No se pudo cargar la operación.");
        return res.json();
      })
      .then((data) => {
        if (!controller.signal.aborted) {
          setStats({
            key: requestKey,
            completionRate: Array.isArray(data?.completionRate) ? data.completionRate : [],
            activeWorkflows: Array.isArray(data?.activeWorkflows) ? data.activeWorkflows : [],
            error: null,
          });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setStats({
            key: requestKey,
            completionRate: [],
            activeWorkflows: [],
            error: "No se pudo cargar la operación. Comprueba tu conexión y vuelve a intentarlo.",
          });
        }
      });

    return () => controller.abort();
  }, [branchId, period, requestKey]);

  const isCurrent = stats.key === requestKey;

  return (
    <div className="flex flex-col gap-5 p-6 lg:p-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">Operación de Turno</h1>
          <p className="text-sm text-muted-foreground">
            Ejecución diaria, entrega de turno, inocuidad NOM-251 y disponibilidad de canales delivery por sucursal.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border border-border bg-muted/30 p-0.5" role="group" aria-label="Período de análisis">
            {(["7d", "30d", "90d"] as const).map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => setPeriod(opt)}
                className={`px-2.5 py-1 text-xs font-medium rounded-sm transition-colors ${
                  period === opt
                    ? "bg-background text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {opt === "7d" ? "7 días" : opt === "30d" ? "30 días" : "90 días"}
              </button>
            ))}
          </div>
          <Button variant="outline" size="sm" className="h-8 text-xs" asChild>
            <Link href="/dashboard/workflows">Hoy en sucursales</Link>
          </Button>
          <Button variant="outline" size="sm" className="h-8 text-xs" asChild>
            <Link href="/dashboard/exceptions">Excepciones</Link>
          </Button>
        </div>
      </div>

      <OperationsTabs
        completionRate={isCurrent ? stats.completionRate : []}
        activeWorkflows={isCurrent ? stats.activeWorkflows : []}
        period={period}
        branchId={branchId}
        initialTab={initialTab}
        statsLoading={!isCurrent}
        statsError={isCurrent ? stats.error : null}
        onStatsRetry={() => setAttempt((value) => value + 1)}
      />
    </div>
  );
}
