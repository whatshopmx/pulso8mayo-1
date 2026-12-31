"use client";

import Link from "next/link";
import type { DemoDataStatus } from "@/lib/demo/demo-status";

interface DemoDataStatusBannerProps {
  status: DemoDataStatus | null;
  periodHrefBase?: string;
}

/**
 * SA-18 (AUD-07): Banner discreto de vigencia de datos demo.
 * - Nunca se renderiza si `status === null` (clientes reales).
 * - Distingue fecha civil actual vs última fecha con datos sin fingir actividad.
 * - Ofrece enlace explícito al período con datos sin mutar filtros en silencio.
 */
export function DemoDataStatusBanner({
  status,
  periodHrefBase = "/dashboard/finance/results",
}: DemoDataStatusBannerProps) {
  if (!status) return null;

  const periodHref = status.suggestedPeriod
    ? `${periodHrefBase}?dateFrom=${encodeURIComponent(status.suggestedPeriod.dateFrom)}&dateTo=${encodeURIComponent(status.suggestedPeriod.dateTo)}`
    : null;

  const toneClass =
    status.loadStatus === "INCOMPLETE"
      ? "border-destructive/40 bg-destructive/5 text-destructive"
      : status.isStale
        ? "border-amber-500/40 bg-amber-500/5 text-foreground"
        : "border-border bg-muted/40 text-muted-foreground";

  return (
    <aside
      role="status"
      aria-live="polite"
      className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs ${toneClass}`}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-medium text-foreground">
          Entorno demo ({status.scenarioVersion})
        </span>
        <span>Día operativo: {status.todayBusinessDate}</span>
        <span>
          Última actividad: {status.latestDataDate ?? "Sin registros"}
        </span>
        {status.loadStatus === "INCOMPLETE" && (
          <span className="font-medium text-destructive">
            Carga demo incompleta
          </span>
        )}
        {status.loadStatus === "COMPLETE" && status.isStale && (
          <span className="text-amber-700 dark:text-amber-400">
            Datos anteriores al día de hoy
          </span>
        )}
      </div>

      {periodHref && status.suggestedPeriod && status.isStale && (
        <Link
          href={periodHref}
          className="font-medium text-foreground underline underline-offset-4 hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          {status.suggestedPeriod.label}
        </Link>
      )}
    </aside>
  );
}
