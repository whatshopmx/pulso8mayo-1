"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PnlSourceDetail, type PnlDetailLine } from "./pnl-source-detail";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/empty-state";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { TrendingUp, Loader2, AlertTriangle, AlertCircle, Download } from "lucide-react";
import { formatCents } from "@/lib/utils";
import {
  commissionChannelLabel,
  formatCommissionProvenanceTag,
  formatRateBps,
} from "@/lib/services/commission-types";
import { noDataLine } from "@/lib/services/pnl-types";
import { netPnLView } from "@/lib/services/pnl-net-view";
import { pnlConfidence } from "@/lib/services/pnl-confidence";
import type { BranchPnL, CorporatePnLOverhead, LineSource, PnLLine } from "@/lib/services/pnl-types";
import type { DateRange } from "@/components/finance/period-selector";
import { format } from "date-fns";

export type BranchPnLItem = BranchPnL;

/**
 * Regla de presentación (docs/plan-pnl-real.md §3.2):
 *
 *  - MEASURED       → se muestra normal.
 *  - DERIVED        → marcado con † y la nota del método.
 *  - ESTIMATED      → marcado con ‡ : es tu dato por una tarifa que configuraste,
 *                     no un importe que el sistema haya visto.
 *  - SECTOR_DEFAULT → marcado con * : NO son datos del cliente.
 *  - NO_DATA        → guion, NUNCA cero. Un cero se lee como "no gastamos nada".
 */
const MARKER: Record<LineSource, string> = {
  MEASURED: "",
  DERIVED: "†",
  ESTIMATED: "‡",
  SECTOR_DEFAULT: "*",
  NO_DATA: "",
};

const SOURCE_CLASS: Record<LineSource, string> = {
  MEASURED: "",
  DERIVED: "text-warning-text",
  ESTIMATED: "text-warning-text",
  SECTOR_DEFAULT: "text-warning-text italic",
  NO_DATA: "text-muted-foreground",
};

/** Nota de celda accesible: Tooltip Radix (foco de teclado + táctil) en vez de `title`. */
type Inspect = { label: string; onSelect: () => void };
function NoteTip({ note, children, inspect }: { note?: string | null; children: ReactNode; inspect?: Inspect }) {
  if (inspect) return (
    <Tooltip><TooltipTrigger asChild>
      <button type="button" onClick={inspect.onSelect} aria-label={inspect.label} aria-controls="pnl-source-detail"
        className="min-h-9 rounded-sm underline decoration-dotted underline-offset-4 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {children}
      </button>
    </TooltipTrigger><TooltipContent className="max-w-72">{note || inspect.label}</TooltipContent></Tooltip>
  );
  if (!note) return <>{children}</>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          role="button"
          tabIndex={0}
          className="cursor-help focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring rounded-xs"
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") e.preventDefault();
          }}
        >
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-72">{note}</TooltipContent>
    </Tooltip>
  );
}

/** Celda de dinero o porcentaje que respeta la procedencia del renglón. */
function LineCell({
  value,
  mode,
  extraNote,
  className = "",
  inspect,
}: {
  value: PnLLine;
  mode: "money" | "percent";
  /** Nota adicional (p. ej. la merma del período) que vive en el tooltip. */
  extraNote?: string;
  className?: string;
  inspect?: Inspect;
}) {
  const isNoData = value.source === "NO_DATA";
  const percentUnavailable = mode === "percent" && value.percentOfSales === null;
  const note = [value.note, extraNote].filter(Boolean).join(" ") || null;

  // Sin datos (o sin ventas contra las que calcular un %) → guion, no cero.
  if (isNoData || percentUnavailable) {
    return (
      <TableCell className={`text-right text-muted-foreground ${className}`}>
        <NoteTip note={note} inspect={inspect}>
          <span aria-label="Sin datos">—</span>
        </NoteTip>
      </TableCell>
    );
  }

  return (
    <TableCell className={`text-right ${SOURCE_CLASS[value.source]} ${className}`}>
      <NoteTip note={note} inspect={inspect}>
        <span>
          {mode === "money" ? formatCents(value.cents) : `${value.percentOfSales}%`}
          {MARKER[value.source] && (
            <sup className="ml-0.5 font-semibold" aria-hidden="true">
              {MARKER[value.source]}
            </sup>
          )}
        </span>
      </NoteTip>
    </TableCell>
  );
}

/** Celda de utilidad: pesos y margen juntos, con la procedencia del renglón.
 *  El tinte sigue la polaridad: una pérdida no puede reposar sobre verde. */
function ProfitCell({
  value,
  approximate,
  inspect,
}: {
  value: PnLLine;
  approximate: boolean;
  inspect?: Inspect;
}) {
  const isNoData = value.source === "NO_DATA";
  return (
    <TableCell
      className={`text-right font-bold ${
        isNoData
          ? "text-muted-foreground"
          : value.cents >= 0
            ? "bg-success/5 text-success"
            : "bg-destructive/5 text-destructive"
      }`}
    >
      <NoteTip note={value.note} inspect={inspect}>
        <span>
          {isNoData ? (
            <span aria-label="Sin datos">—</span>
          ) : (
            <>
              {formatCents(value.cents)} · {value.percentOfSales !== null ? `${value.percentOfSales}%` : "—"}
              {approximate && (
                <sup className="ml-0.5" aria-hidden="true">
                  ≈
                </sup>
              )}
            </>
          )}
        </span>
      </NoteTip>
    </TableCell>
  );
}

/** Confianza como punto de color + texto para lectores de pantalla, no badge icon-only. */
function ConfidenceDot({
  approximate,
  label,
  detail,
}: {
  approximate: boolean;
  label: string;
  detail: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          role="button"
          tabIndex={0}
          className="inline-flex justify-center items-center cursor-help focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring rounded-full p-1 min-w-[28px] min-h-[28px]"
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") e.preventDefault();
          }}
        >
          <span
            aria-hidden="true"
            className={`w-2 h-2 rounded-full ${approximate ? "bg-warning" : "bg-success"}`}
          />
          <span className="ml-1 text-xs">{label}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-72">{detail}</TooltipContent>
    </Tooltip>
  );
}

/** Encabezado ordenable para las columnas que el dueño realmente reordena. */
function SortableHead({
  label,
  active,
  dir,
  onSort,
}: {
  label: string;
  active: boolean;
  dir: "asc" | "desc";
  onSort: () => void;
}) {
  return (
    <TableHead
      className="text-right"
      aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : "none"}
    >
      <button
        type="button"
        onClick={onSort}
        className="inline-flex items-center gap-1 rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {label}
        <span aria-hidden="true" className={active ? "" : "opacity-0"}>
          {dir === "asc" ? "↑" : "↓"}
        </span>
      </button>
    </TableHead>
  );
}

/**
 * Renglón de comisiones de una sucursal, tolerante a snapshots viejos.
 *
 * `BranchPnL.commissions` es opcional porque los P&L congelados antes de la
 * Fase 4 no lo traen. Un `?? { cents: 0 }` habría hecho que esos períodos
 * afirmaran no haber pagado comisiones; devolver `NO_DATA` los deja diciendo
 * lo único cierto: que en su momento nadie las calculó.
 */
function commissionsOf(b: BranchPnLItem): PnLLine {
  return (
    b.commissions ??
    noDataLine(
      "Este P&L se calculó antes de que existiera el renglón de comisiones, así que el período " +
        "no lo tiene. No significa que no se hayan pagado.",
    )
  );
}

/** Celda de comisiones con el desglose por canal en el tooltip. */
function CommissionCell({ item, inspect }: { item: BranchPnLItem; inspect?: Inspect }) {
  const value = commissionsOf(item);
  const breakdown = item.commissionsByChannel ?? [];

  if (value.source === "NO_DATA") {
    return (
      <TableCell className="text-right text-muted-foreground">
        <NoteTip note={value.note} inspect={inspect}>
          <span aria-label="Sin datos">—</span>
        </NoteTip>
      </TableCell>
    );
  }

  // El desglose es el punto del renglón: "me cuestan $40,000 de comisiones" no
  // sirve para decidir nada; "Rappi $31,000 al 27.5% y la terminal $9,000"
  // responde la pregunta de si conviene el agregador.
  const detalle =
    breakdown.length > 0
      ? breakdown
          .map((c) => {
            const provenance =
              c.amountSource && c.reconciliationStatus
                ? formatCommissionProvenanceTag(c.amountSource, c.reconciliationStatus)
                : c.measured
                  ? "Conciliada en banco · Confirmada"
                  : c.rateBps !== null
                    ? formatRateBps(c.rateBps)
                    : "varias tarifas en el período";
            return `${commissionChannelLabel(c.channel)}: ${formatCents(c.cents)} (${provenance})`;
          })
          .join(" · ")
      : null;

  return (
    <TableCell className={`text-right ${SOURCE_CLASS[value.source]}`}>
      <NoteTip note={[detalle, value.note].filter(Boolean).join(" — ")} inspect={inspect}>
        <span>
          {formatCents(value.cents)}
          {MARKER[value.source] && (
            <sup className="ml-0.5 font-semibold" aria-hidden="true">
              {MARKER[value.source]}
            </sup>
          )}
        </span>
      </NoteTip>
    </TableCell>
  );
}

function PrimeCostCell({
  foodCost,
  labor,
}: {
  foodCost: PnLLine;
  labor: PnLLine;
}) {
  if (foodCost.percentOfSales === null || labor.percentOfSales === null) {
    return <TableCell className="text-right text-muted-foreground">—</TableCell>;
  }

  const primeCost = Number((foodCost.percentOfSales + labor.percentOfSales).toFixed(1));
  const uncertain = [foodCost, labor].some(line => line.source !== 'MEASURED' || line.coveragePercent < 100);
  let badgeClass = "bg-success/15 text-success border-success/20";
  let statusText = "🟢 Óptimo (≤58%)";

  if (primeCost > 65) {
    badgeClass = "bg-destructive/15 text-destructive border-destructive/20 font-bold";
    statusText = "🔴 Crítico (>65%)";
  } else if (primeCost > 58) {
    badgeClass = "bg-warning/15 text-warning-text border-warning/20";
    statusText = "🟡 Atención (58-65%)";
  }

  return (
    <TableCell className="text-right whitespace-nowrap">
      <NoteTip note={`Prime Cost = Food Cost + Nómina: ${primeCost}%. Semáforo QSR: ${statusText}`}>
        <Badge variant="outline" className={`text-xs px-1.5 py-0 font-medium ${uncertain ? 'text-muted-foreground' : badgeClass}`}>
          {primeCost}%{uncertain && ' · Aproximado'}
        </Badge>
      </NoteTip>
    </TableCell>
  );
}

export function PnlBranchTable({ dateRange }: { dateRange?: DateRange }) {
  const detailTrigger = useRef<HTMLElement | null>(null);
  const pnlRequest = useRef(0);
  const [detail, setDetail] = useState<{ branch: BranchPnLItem; line: PnlDetailLine; period: typeof period } | null>(null);
  const [pnlData, setPnlData] = useState<BranchPnLItem[]>([]);
  const [period, setPeriod] = useState<{ startDate: string; endDate: string; days: number } | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [corporate, setCorporate] = useState<CorporatePnLOverhead | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [onlyRed, setOnlyRed] = useState(false);
  const [sort, setSort] = useState<{
    key: "sales" | "profit";
    dir: "asc" | "desc";
  } | null>(null);
  const [page, setPage] = useState(1);
  const inspect = (branch: BranchPnLItem, line: PnlDetailLine): Inspect => ({
    label: `Ver detalle de ${line === "sales" ? "ventas" : line === "foodCost" ? "food cost" : line === "labor" ? "nómina" : line === "operatingExpenses" ? "gastos operativos" : line === "commissions" ? "comisiones" : "utilidad operativa"} de ${branch.branchName}`,
    onSelect: () => {
      detailTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setDetail({ branch, line, period });
    },
  });
  // El propósito del bloque es ver las sucursales juntas; partir 6-15 filas en
  // páginas de cinco rompe justo la comparación que lo justifica.
  const pageSize = 15;

  const toggleSort = (key: "sales" | "profit") => {
    setSort((prev) =>
      prev?.key === key
        ? prev.dir === "desc"
          ? { key, dir: "asc" }
          : null
        : { key, dir: "desc" },
    );
    setPage(1);
  };

  /** Export para el contador: todas las sucursales (no solo la página visible),
   *  merma como columna propia y la procedencia declarada por renglón. */
  const exportCsv = () => {
    // Números planos con punto decimal: Excel es-MX los parsea como número;
    // "$1,234.56" llegaría como texto.
    const pesos = (cents: number | null) =>
      cents === null ? "" : (cents / 100).toFixed(2);
    const pctOf = (line: PnLLine) =>
      line.source === "NO_DATA" || line.percentOfSales === null ? "" : line.percentOfSales;
    const money = (line: PnLLine) => (line.source === "NO_DATA" ? "" : pesos(line.cents));
    const celda = (v: unknown) => {
      const s = String(v ?? "");
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const fila = (campos: unknown[]) => campos.map(celda).join(",");

    const SOURCE_CSV_LABEL: Record<LineSource, string> = {
      MEASURED: "Medido",
      DERIVED: "Derivado",
      ESTIMATED: "Estimado con tarifa",
      SECTOR_DEFAULT: "Estimación sectorial",
      NO_DATA: "Sin datos",
    };

    const lineas: string[] = [
      fila(["P&L operativo por sucursal · Neto sin IVA"]),
      fila(["Exportado", new Date().toISOString().slice(0, 10)]),
      fila([
        "Período",
        period?.startDate ?? "",
        period?.endDate ?? "",
        period ? `${period.days} días` : "",
      ]),
      "",
      fila([
        "Sucursal",
        "Venta Neta (MXN)",
        "Food Cost %",
        "Merma (MXN)",
        "Nómina %",
        "Gastos Operativos (MXN)",
        "Servicios y Mantenimiento OS (MXN)",
        "Comisiones de Canal (MXN)",
        "Utilidad Operativa (MXN)",
        "Margen %",
        "Procedencia del margen",
      ]),
      ...sorted.map((b) =>
        fila([
          b.branchName,
          money(b.sales),
          pctOf(b.foodCost),
          money(b.waste),
          pctOf(b.labor),
          money(b.operatingExpenses),
          money(b.serviceOrders ?? noDataLine("Sin órdenes de servicio facturadas en el período.")),
          money(commissionsOf(b)),
          money(b.operatingProfit),
          pctOf(b.operatingProfit),
          SOURCE_CSV_LABEL[b.weakestLine],
        ])
      ),
      "",
      fila([
        "TOTAL GRUPO",
        totals.salesHasData ? pesos(totals.sales) : "",
        totals.lineComplete.foodCost && totals.salesComplete
          ? totals.sales > 0
            ? Number(((totals.foodCost / totals.sales) * 100).toFixed(1))
            : ""
          : "",
        totals.lineHasData.waste ? pesos(totals.waste) : "",
        totals.lineComplete.labor && totals.salesComplete
          ? totals.sales > 0
            ? Number(((totals.labor / totals.sales) * 100).toFixed(1))
            : ""
          : "",
        totals.lineHasData.operatingExpenses ? pesos(totals.operatingExpenses) : "",
        totals.lineHasData.serviceOrders ? pesos(totals.serviceOrders) : "",
        totals.lineHasData.commissions ? pesos(totals.commissions) : "",
        totals.profitHasData ? pesos(totals.operatingProfit) : "",
        totals.salesComplete && totals.profitComplete && totals.sales > 0 ? Number(((totals.operatingProfit / totals.sales) * 100).toFixed(1)) : "",
        confidence.label,
      ]),
    ];

    if (salesPartial) {
      lineas.push(
        fila([
          `Nota: el total de ventas es una suma parcial (${salesWithDataMember} de ${groupCount} sucursales con ventas capturadas).`,
        ])
      );
    }

    const blob = new Blob([`\uFEFF${lineas.join("\n")}`], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `pnl-sucursales-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const loadPnL = useCallback(async (range?: DateRange) => {
    const request = ++pnlRequest.current;
    setLoading(true);
    setFailed(false);
    try {
      const url = new URL("/api/finance/pnl", window.location.origin);
      if (range?.from) {
        url.searchParams.set("startDate", format(range.from, "yyyy-MM-dd"));
        if (range.to) {
          url.searchParams.set("endDate", format(range.to, "yyyy-MM-dd"));
        }
      }
      const res = await fetch(url.toString());
      const json = await res.json();
      if (request !== pnlRequest.current) return;
      if (!res.ok || !json.success) {
        setFailed(true);
        return;
      }
      setPnlData((json.data?.branches ?? []).map(netPnLView));
      setCorporate(json.data?.corporate ?? null);
      setPeriod(json.data?.meta?.period ?? null);
    } catch (err) {
      if (request !== pnlRequest.current) return;
      console.error("Failed to load P&L data:", err);
      setFailed(true);
    } finally {
      if (request === pnlRequest.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPnL(dateRange);
    return () => { pnlRequest.current += 1; };
  }, [loadPnL, dateRange]);

  // Totales del grupo. Solo se suman los renglones que tienen datos: un NO_DATA
  // no aporta cero, deja el total marcado como incompleto.
  const totals = useMemo(() => {
    const acc = {
      sales: 0,
      foodCost: 0,
      waste: 0,
      labor: 0,
      operatingExpenses: 0,
      serviceOrders: 0,
      commissions: 0,
      operatingProfit: 0,
      salesHasData: false,
      incompleteLines: 0,
    };
    const lineHasData = {
      foodCost: false,
      waste: false,
      labor: false,
      operatingExpenses: false,
      serviceOrders: false,
      commissions: false,
    };
    for (const b of pnlData) {
      if (b.sales.source !== "NO_DATA") {
        acc.sales += b.sales.cents;
        acc.salesHasData = true;
      }
      const lines = {
        ...b,
        serviceOrders: b.serviceOrders ?? noDataLine("Sin órdenes de servicio facturadas en el período."),
        commissions: commissionsOf(b),
      };
      for (const key of [
        "foodCost",
        "waste",
        "labor",
        "operatingExpenses",
        "serviceOrders",
        "commissions",
      ] as const) {
        if (lines[key].source === "NO_DATA") acc.incompleteLines += 1;
        else {
          acc[key] += lines[key].cents;
          lineHasData[key] = true;
        }
      }
      if (b.operatingProfit.source !== "NO_DATA") acc.operatingProfit += b.operatingProfit.cents;
    }
    if (corporate && corporate.operatingExpensesCents > 0) {
      acc.operatingExpenses += corporate.operatingExpensesCents;
      acc.operatingProfit -= corporate.operatingExpensesCents;
      lineHasData.operatingExpenses = true;
    }
    return { ...acc, lineHasData,
      salesComplete: pnlData.length > 0 && pnlData.every(b => b.sales.source !== 'NO_DATA'),
      profitHasData: pnlData.some(b => b.operatingProfit.source !== 'NO_DATA'),
      profitComplete: pnlData.length > 0 && pnlData.every(b => b.operatingProfit.source !== 'NO_DATA'),
      lineComplete: { foodCost: pnlData.every(b => b.foodCost.source !== 'NO_DATA'),
        labor: pnlData.every(b => b.labor.source !== 'NO_DATA') } };
  }, [pnlData, corporate]);
  const confidence = useMemo(() => pnlConfidence(pnlData), [pnlData]);

  const groupCount = pnlData.length;
  const pct = (cents: number, complete = true) =>
    totals.salesComplete && complete && totals.sales > 0 ? `${Number(((cents / totals.sales) * 100).toFixed(1))}%` : "—";

  /** Sucursales cuyo margen no es confiable porque algún insumo no es MEASURED. */
  const approximateCount = pnlData.filter((b) => pnlConfidence([b]).approximate).length;

  // El número más grande de la pantalla también declara de dónde salió: si se
  // suma solo sobre las sucursales con ventas capturadas, no puede verse firme.
  const salesWithDataMember = pnlData.filter((b) => b.sales.source !== "NO_DATA").length;
  const salesPartial = groupCount > 0 && salesWithDataMember < groupCount;

  /** Notas al pie: solo los métodos que realmente aparecen en la tabla. */
  const footnotes = useMemo(() => {
    const lines: string[] = [];
    const all = pnlData.flatMap((b) => [
      b.sales,
      b.foodCost,
      b.waste,
      b.labor,
      b.operatingExpenses,
      commissionsOf(b),
    ]);
    if (all.some((l) => l.source === "SECTOR_DEFAULT")) {
      lines.push(
        "* Estimación sectorial HORECA: ese renglón NO se calcula con tus datos todavía. " +
          "Llega en cuanto tengas 2-4 semanas de captura.",
      );
    }
    if (all.some((l) => l.source === "DERIVED")) {
      lines.push(
        "† Calculado con tus datos pero por vía indirecta (compras en lugar de consumo, " +
          "o plantilla contratada en lugar de asistencia real). Pasa el cursor sobre la celda para ver el método.",
      );
    }
    if (all.some((l) => l.source === "ESTIMATED")) {
      lines.push(
        "‡ Calculado con una tarifa que tú configuraste, no con un importe medido. La comisión " +
          "real la confirma la liquidación del agregador o el estado de cuenta de la terminal.",
      );
    }
    if (all.some((l) => l.source === "NO_DATA")) {
      lines.push('"—" = sin datos capturados en el período. No es un cero: es un renglón que falta.');
    }
    const hasAppliedBurden = pnlData.some((b) => b.laborBurden?.applied);
    if (hasAppliedBurden) {
      lines.push(
        "La nómina incluye carga patronal e ISN configurados para tu empresa (alineado con Costo Laboral).",
      );
    } else {
      lines.push(
        "La nómina es sueldo bruto: no incluye IMSS, INFONAVIT ni ISN. Configura el factor de carga patronal en Objetivos y semáforos de costo para reflejar el costo real en el P&L.",
      );
    }
    return lines;
  }, [pnlData]);

  const filtered = pnlData.filter((b) => {
    const matchesSearch = b.branchName.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesRed = onlyRed
      ? b.operatingProfit.source !== "NO_DATA" && b.operatingProfit.cents < 0
      : true;
    return matchesSearch && matchesRed;
  });

  // Orden por demanda: sin sort activo manda el orden de la fuente. Las filas
  // sin datos siempre se hunden al final, en cualquier dirección.
  const sorted = useMemo(() => {
    if (!sort) return filtered;
    const centsOf = (b: BranchPnLItem) =>
      sort.key === "sales" ? b.sales : b.operatingProfit;
    return [...filtered].sort((a, b) => {
      const av = centsOf(a);
      const bv = centsOf(b);
      if (av.source === "NO_DATA" || bv.source === "NO_DATA") {
        return (av.source === "NO_DATA" ? 1 : 0) - (bv.source === "NO_DATA" ? 1 : 0);
      }
      return sort.dir === "desc" ? bv.cents - av.cents : av.cents - bv.cents;
    });
  }, [filtered, sort]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paginated = sorted.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  return (
    <Card className="w-full">
      <CardHeader className="pb-3 flex flex-col md:flex-row md:items-center md:justify-between gap-3 space-y-0">
        <div>
          <CardTitle className="text-base font-bold flex items-center gap-2">
            <TrendingUp className="w-5 h-5 text-primary" /> P&L Operativo por Sucursal (Neto sin IVA)
          </CardTitle>
          <CardDescription className="text-xs mt-0.5 max-w-[70ch]">
            Utilidad Operativa = Ventas − Alimentos − Merma − Nómina − Gastos Operativos −
            Comisiones de canal. La merma del período está en el tooltip de Food Cost; el desglose
            de comisiones por canal, en el de Comisiones. Selecciona una cifra para consultar su detalle, merma y caja chica.
            {period && (
              <>
                {" "}
                <span className="font-medium text-foreground">
                  Período: {period.startDate} a {period.endDate} ({period.days} días).
                </span>
              </>
            )}
          </CardDescription>
        </div>

        {!loading && !failed && pnlData.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            onClick={exportCsv}
            className="h-8 px-2.5 text-xs self-start md:self-auto"
          >
            <Download className="w-3.5 h-3.5 mr-1.5" /> Exportar CSV
          </Button>
        )}

        {groupCount > 3 && (
          <div className="flex items-center gap-2 self-start md:self-auto">
            <Input
              type="text"
              placeholder="Buscar sucursal..."
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setPage(1);
              }}
              className="h-8 w-36 md:w-44 text-xs"
            />
            <Button
              variant="outline"
              size="sm"
              aria-pressed={onlyRed}
              onClick={() => {
                setOnlyRed(!onlyRed);
                setPage(1);
              }}
              className={`h-8 px-2.5 text-xs font-medium ${
                onlyRed ? "bg-destructive/10 text-destructive border-destructive/40" : "text-muted-foreground"
              }`}
            >
              {onlyRed ? "Ver Todas" : "En Rojo"}
            </Button>
          </div>
        )}
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="py-8 flex justify-center text-muted-foreground">
            <Loader2 className="w-5 h-5 animate-spin mr-2" /> Calculando P&L por sucursal...
          </div>
        ) : failed ? (
          <EmptyState
            icon={AlertCircle}
            title="No se pudo cargar el P&L por sucursal"
            description="Error al conectar con el servicio de finanzas. Revisa tu conexión e intenta de nuevo."
            action={
              <Button variant="outline" size="sm" onClick={() => loadPnL(dateRange)}>
                Reintentar
              </Button>
            }
          />
        ) : pnlData.length === 0 ? (
          <div className="py-8 flex flex-col items-center gap-3 text-center">
            <AlertCircle className="w-8 h-8 text-muted-foreground" />
            <div className="space-y-1">
              <p className="text-sm font-medium">Sin suficientes datos para el P&L</p>
              <p className="text-xs text-muted-foreground max-w-md">
                Necesitas al menos cortes POS en{" "}
                <Link href="/dashboard/sales" className="text-primary hover:underline">Cortes de Ventas</Link>,
                gastos en{" "}
                <Link href="/dashboard/finance/expenses" className="text-primary hover:underline">Gastos Operativos</Link>,
                y nómina en{" "}
                <Link href="/dashboard/finance/labor-cost" className="text-primary hover:underline">Costo Laboral</Link>{" "}
                para que el sistema calcule la utilidad operativa por sucursal.
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {/* Aviso de confiabilidad: si el margen se apoya en algo que no se
                midió, se dice antes de que el dueño lea el número. */}
            {approximateCount > 0 && (
              <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/5 px-3 py-2 text-xs text-warning-text">
                <AlertTriangle className="w-4 h-4 mt-px shrink-0" />
                <span>
                  {approximateCount === groupCount
                    ? "El margen operativo es aproximado en todas las sucursales"
                    : `El margen operativo es aproximado en ${approximateCount} de ${groupCount} sucursales`}
                  . {confidence.detail} Las celdas marcadas indican los renglones afectados.
                </span>
              </div>
            )}

            <div className="border rounded-md overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/50 text-xs">
                    <TableHead className="md:sticky md:left-0 md:z-10 bg-muted/50">Sucursal</TableHead>
                    <SortableHead
                      label="Venta Neta"
                      active={sort?.key === "sales"}
                      dir={sort?.dir ?? "desc"}
                      onSort={() => toggleSort("sales")}
                    />
                    <TableHead className="text-right">Food Cost %</TableHead>
                    <TableHead className="text-right">Nómina %</TableHead>
                    <TableHead className="text-right">
                      <span className="inline-flex items-center gap-1">
                        Prime Cost %
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button
                              type="button"
                              className="inline-flex items-center justify-center w-4 h-4 min-w-[28px] min-h-[28px] sm:min-w-0 sm:min-h-0 rounded-full border border-muted-foreground/30 text-xs leading-none text-muted-foreground cursor-help focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              aria-label="Qué es Prime Cost"
                            >
                              ?
                            </button>
                          </TooltipTrigger>
                          <TooltipContent className="max-w-72">
                            Prime Cost = Food Cost + Nómina. Es el costo directo de producir y servir. En QSR saludable: ≤58% (verde), 58–65% (precaución), &gt;65% (crítico).
                          </TooltipContent>
                        </Tooltip>
                      </span>
                    </TableHead>
                    <TableHead className="text-right">Gastos Operativos</TableHead>
                    <TableHead className="text-right">Servicios (OS)</TableHead>
                    <TableHead className="text-right">Comisiones</TableHead>
                    <SortableHead
                      label="Utilidad ($ y %)"
                      active={sort?.key === "profit"}
                      dir={sort?.dir ?? "desc"}
                      onSort={() => toggleSort("profit")}
                    />
                    <TableHead className="text-center">Confianza</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {/* Consolidado del grupo */}
                  <TableRow className="bg-primary/5 hover:bg-primary/10 font-bold text-xs border-b-2 border-primary/20">
                    <TableCell className="md:sticky md:left-0 md:z-10 bg-primary/5 font-bold text-foreground flex items-center gap-1.5">
                      <span>TOTAL GRUPO</span>
                      <Badge variant="outline" className="text-xs py-0 font-medium text-foreground bg-background">
                        {groupCount} sucursales
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right font-bold">
                      {totals.salesHasData ? (
                        <NoteTip
                          note={
                            salesPartial
                              ? `Suma parcial: ${salesWithDataMember} de ${groupCount} sucursales tienen ventas capturadas en el período.`
                              : null
                          }
                        >
                          <span>
                            {formatCents(totals.sales)}
                            {salesPartial && (
                              <sup className="ml-0.5" aria-hidden="true">
                                ≈
                              </sup>
                            )}
                          </span>
                        </NoteTip>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      {totals.lineHasData.foodCost ? pct(totals.foodCost, totals.lineComplete.foodCost) : "—"}
                    </TableCell>
                    <TableCell className="text-right">
                      {totals.lineHasData.labor ? pct(totals.labor, totals.lineComplete.labor) : "—"}
                    </TableCell>
                    <PrimeCostCell
                      foodCost={{
                        cents: totals.foodCost,
                        percentOfSales: totals.lineComplete.foodCost && totals.salesComplete && totals.sales > 0 ? Number(((totals.foodCost / totals.sales) * 100).toFixed(1)) : null,
                        source: confidence.source,
                        coveragePercent: confidence.minimumCoverage,
                        note: "",
                      }}
                      labor={{
                        cents: totals.labor,
                        percentOfSales: totals.lineComplete.labor && totals.salesComplete && totals.sales > 0 ? Number(((totals.labor / totals.sales) * 100).toFixed(1)) : null,
                        source: confidence.source,
                        coveragePercent: confidence.minimumCoverage,
                        note: "",
                      }}
                    />
                    <TableCell className="text-right font-bold">
                      {totals.lineHasData.operatingExpenses
                        ? formatCents(totals.operatingExpenses)
                        : "—"}
                    </TableCell>
                    <TableCell className="text-right font-bold">
                      {totals.lineHasData.serviceOrders
                        ? formatCents(totals.serviceOrders)
                        : "—"}
                    </TableCell>
                    <TableCell className="text-right font-bold">
                      {totals.lineHasData.commissions ? formatCents(totals.commissions) : "—"}
                    </TableCell>
                    <TableCell
                      className={`text-right font-bold ${
                        totals.operatingProfit >= 0
                          ? "bg-success/10 text-success"
                          : "bg-destructive/10 text-destructive"
                      }`}
                    >
                      {totals.profitHasData
                        ? `${formatCents(totals.operatingProfit)} · ${pct(totals.operatingProfit, totals.profitComplete)}`
                        : "—"}
                    </TableCell>
                    <TableCell className="text-center">
                      <ConfidenceDot
                        approximate={confidence.approximate}
                        label={confidence.label}
                        detail={confidence.detail}
                      />
                    </TableCell>
                  </TableRow>

                  {/* Sucursales */}
                  {paginated.map((item) => {
                    const approximate = pnlConfidence([item]).approximate;
                    // La merma vive en el tooltip del food cost: es el par
                    // natural (merma inflama food cost) y saca una columna de
                    // la tabla sin esconder el dato.
                    const mermaNote =
                      item.waste.source === "NO_DATA"
                        ? "Merma del período: sin datos capturados."
                        : `Merma del período: ${formatCents(item.waste.cents)}${
                            MARKER[item.waste.source] || ""
                          }.`;
                    // A4.2 — la caja chica va en el tooltip de gastos
                    // operativos, por el mismo criterio que pone la merma en el
                    // de food cost: es su par natural (las dos son salidas de
                    // gasto) y no gasta una columna de una tabla que ya tiene
                    // ocho. **Se resta de la utilidad aunque no tenga columna
                    // propia**, así que esconderla del todo dejaría un margen
                    // que no cuadra con los renglones visibles.
                    const cajaChicaNote =
                      !item.pettyCash || item.pettyCash.source === "NO_DATA"
                        ? "Caja chica del período: sin salidas capturadas. Si la sucursal usó el fondo y no lo registró, la utilidad de abajo está sobreestimada."
                        : `Caja chica del período: ${formatCents(item.pettyCash.cents)}. Ya está restada de la utilidad; no pasa por la cola de autorización de gastos.`;
                    return (
                      <TableRow key={item.branchId} className="hover:bg-muted/40 focus-within:bg-muted/40 transition text-xs">
                        <TableCell className="md:sticky md:left-0 md:z-10 bg-background font-medium">
                          <Link
                            href={`/dashboard/branches?branchId=${item.branchId}`}
                            title={item.branchName}
                            className="hover:underline text-foreground inline-block max-w-[22ch] truncate align-bottom"
                          >
                            {item.branchName}
                          </Link>
                        </TableCell>
                        <LineCell value={item.sales} mode="money" className="font-medium" inspect={inspect(item, "sales")} />
                        <LineCell value={item.foodCost} mode="percent" extraNote={mermaNote} inspect={inspect(item, "foodCost")} />
                        <LineCell value={item.labor} mode="percent" inspect={inspect(item, "labor")} />
                        <PrimeCostCell foodCost={item.foodCost} labor={item.labor} />
                        <LineCell
                          value={item.operatingExpenses}
                          mode="money"
                          className="font-medium"
                          extraNote={cajaChicaNote}
                          inspect={inspect(item, "operatingExpenses")}
                        />
                        <LineCell
                          value={item.serviceOrders ?? noDataLine("Sin órdenes de servicio facturadas en el período.")}
                          mode="money"
                          className="font-medium"
                          inspect={inspect(item, "serviceOrders")}
                        />
                        <CommissionCell item={item} inspect={inspect(item, "commissions")} />
                        <ProfitCell value={item.operatingProfit} approximate={approximate} inspect={inspect(item, "operatingProfit")} />
                        <TableCell className="text-center">
                          <ConfidenceDot
                            approximate={approximate}
                            label={approximate ? "Aproximado" : "Medido"}
                            detail={pnlConfidence([item]).detail}
                          />
                        </TableCell>
                      </TableRow>
                    );
                  })}

                  {corporate && corporate.operatingExpensesCents > 0 && (
                    <TableRow className="bg-muted/30 hover:bg-muted/50 text-xs border-t border-border">
                      <TableCell className="md:sticky md:left-0 md:z-10 bg-muted/30 font-medium text-foreground">
                        <span className="inline-flex items-center gap-1.5">
                          <span>Corporativo (sin sucursal)</span>
                          <Badge variant="secondary" className="text-[10px] py-0 font-normal">
                            Grupo
                          </Badge>
                        </span>
                      </TableCell>
                      <TableCell className="text-right text-muted-foreground">—</TableCell>
                      <TableCell className="text-right text-muted-foreground">—</TableCell>
                      <TableCell className="text-right text-muted-foreground">—</TableCell>
                      <TableCell className="text-right text-muted-foreground">—</TableCell>
                      <TableCell className="text-right font-medium">
                        <NoteTip note={corporate.note}>
                          <span>{formatCents(corporate.operatingExpensesCents)}</span>
                        </NoteTip>
                      </TableCell>
                      <TableCell className="text-right text-muted-foreground">—</TableCell>
                      <TableCell className="text-right text-muted-foreground">—</TableCell>
                      <TableCell className="text-right font-bold bg-destructive/5 text-destructive">
                        <NoteTip note={corporate.note}>
                          <span>{formatCents(-corporate.operatingExpensesCents)}</span>
                        </NoteTip>
                      </TableCell>
                      <TableCell className="text-center">
                        <ConfidenceDot
                          approximate={false}
                          label="Medido"
                          detail={corporate.note}
                        />
                      </TableCell>
                    </TableRow>
                  )}

                  {paginated.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={10} className="text-center py-6 text-xs text-muted-foreground">
                        No se encontraron sucursales con el filtro actual.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>

            {/* Leyenda de procedencia: compacta y siempre en el DOM para que
                sobreviva a Ctrl+P — es la parte que el contador necesita. */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border border-border px-3 py-2 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">Procedencia:</span>
              <span>Sin marca = medido con tus datos</span>
              <span>† = vía indirecta</span>
              <span>‡ = tarifa configurada</span>
              <span>* = estimación sectorial</span>
              <span>— = sin datos (no es cero)</span>
            </div>

            {/* Notas al pie: la parte que hace que este P&L sea seguro de mostrar. */}
            <div className="space-y-1 pt-1 text-xs leading-relaxed text-muted-foreground max-w-[70ch]">
              {footnotes.map((note) => (
                <p key={note}>{note}</p>
              ))}
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-between pt-1 text-xs text-muted-foreground">
                <span>
                  Mostrando {((currentPage - 1) * pageSize) + 1}–
                  {Math.min(currentPage * pageSize, filtered.length)} de {filtered.length} sucursales
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={currentPage === 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="px-3 py-2 min-h-[36px] min-w-[44px] inline-flex items-center justify-center rounded-md border border-input bg-background hover:bg-muted disabled:opacity-40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Anterior
                  </button>
                  <span className="font-medium text-foreground px-1">
                    {currentPage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={currentPage === totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="px-3 py-2 min-h-[36px] min-w-[44px] inline-flex items-center justify-center rounded-md border border-input bg-background hover:bg-muted disabled:opacity-40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Siguiente
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
        {!loading && !failed && detail && period && detail.period === period && (
          <div id="pnl-source-detail">
            <PnlSourceDetail key={`${detail.branch.branchId}:${detail.line}:${period.startDate}:${period.endDate}`}
              branchId={detail.branch.branchId} branchName={detail.branch.branchName} line={detail.line}
              period={period} expected={detail.branch[detail.line] ?? noDataLine("Sin datos")} salesBase={detail.branch.salesBase}
              onLineChange={line => setDetail({ ...detail, line })}
              onClose={() => { setDetail(null); requestAnimationFrame(() => detailTrigger.current?.focus()); }} />
          </div>
        )}
      </CardContent>
    </Card>
  );
}
