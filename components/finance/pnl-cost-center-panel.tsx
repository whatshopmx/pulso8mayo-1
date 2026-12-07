"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCents } from "@/lib/utils";
import type { DateRange } from "@/components/finance/period-selector";
import { AlertCircle, CheckCircle2, Layers } from "lucide-react";

interface CostCenterBucket {
  costCenterId: string | null;
  code: string;
  name: string;
  isUnassigned: boolean;
  operatingExpensesCents: number;
  serviceOrdersCents?: number;
  pettyCashCents: number;
  totalAttributedCents: number;
  expenseCount: number;
  serviceOrdersCount?: number;
  pettyCashCount: number;
}

interface BranchCostCenterReport {
  branchId: string;
  branchName: string;
  prorationApplied: boolean;
  costCenters: CostCenterBucket[];
  unassigned: CostCenterBucket;
  attributedOperatingExpensesCents: number;
  attributedPettyCashCents: number;
  reconcilesWithBranch: boolean;
  discrepancyCents: number;
}

interface Props {
  branchId: string;
  dateRange: DateRange;
}

export function PnlCostCenterPanel({ branchId, dateRange }: Props) {
  const [branches, setBranches] = useState<BranchCostCenterReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const startDate = dateRange.from ? dateRange.from.toISOString().slice(0, 10) : undefined;
  const endDate = dateRange.to ? dateRange.to.toISOString().slice(0, 10) : undefined;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (startDate) params.set("startDate", startDate);
      if (endDate) params.set("endDate", endDate);
      if (branchId && branchId !== "ALL") {
        params.set("branchId", branchId);
      }
      const qs = params.toString();
      const res = await fetch(`/api/finance/pnl/cost-centers${qs ? `?${qs}` : ""}`);
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudo cargar el desglose por centro de costo.");
        setBranches([]);
        return;
      }
      const data = json?.data ?? json;
      setBranches(Array.isArray(data?.branches) ? data.branches : []);
    } catch {
      setError("Error de red al consultar P&L por centro de costo.");
    } finally {
      setLoading(false);
    }
  }, [branchId, startDate, endDate]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Card className="border-border bg-card shadow-none">
      <CardHeader className="pb-3">
        <CardTitle className="text-base font-semibold flex items-center gap-2">
          <Layers className="h-4 w-4 text-muted-foreground" />
          Egresos por Centro de Costo
        </CardTitle>
        <CardDescription>
          Cuadre exacto con cada sucursal separando egresos explícitos y partidas sin imputar, sin prorrateo implícito.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        {error && (
          <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {loading && (
          <div className="text-xs text-muted-foreground py-4">Cargando centros de costo...</div>
        )}

        {!loading && !error && branches.length === 0 && (
          <div className="rounded-md border border-dashed border-border bg-muted/30 px-4 py-6 text-center text-xs text-muted-foreground">
            Sin datos de centros de costo en el período seleccionado.
          </div>
        )}

        {!loading &&
          branches.map((branch) => {
            const rows = [...branch.costCenters, branch.unassigned].filter(
              (r) => r.totalAttributedCents > 0 || !r.isUnassigned,
            );
            return (
              <div key={branch.branchId} className="space-y-2 rounded-md border border-border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-medium text-sm">{branch.branchName}</div>
                  <div className="flex items-center gap-2 text-xs">
                    <Badge variant="outline">Sin prorrateo</Badge>
                    {branch.reconcilesWithBranch ? (
                      <Badge variant="secondary" className="gap-1">
                        <CheckCircle2 className="h-3 w-3 text-success-text" />
                        Cuadre exacto
                      </Badge>
                    ) : (
                      <Badge variant="destructive">
                        Diferencia: {formatCents(branch.discrepancyCents)}
                      </Badge>
                    )}
                  </div>
                </div>

                {rows.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Sin egresos imputados en esta sucursal.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Centro de costo</TableHead>
                          <TableHead className="text-right">Gastos operativos</TableHead>
                          <TableHead className="text-right">Servicios (OS)</TableHead>
                          <TableHead className="text-right">Caja chica</TableHead>
                          <TableHead className="text-right">Total atribuido</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {rows.map((bucket) => (
                          <TableRow key={bucket.costCenterId ?? "UNASSIGNED"}>
                            <TableCell className="text-xs">
                              <span className="font-mono text-muted-foreground mr-2">{bucket.code}</span>
                              <span className={bucket.isUnassigned ? "italic text-muted-foreground" : "font-medium"}>
                                {bucket.name}
                              </span>
                            </TableCell>
                            <TableCell className="text-right text-xs tabular-nums">
                              {formatCents(bucket.operatingExpensesCents)}
                            </TableCell>
                            <TableCell className="text-right text-xs tabular-nums">
                              {formatCents(bucket.serviceOrdersCents ?? 0)}
                            </TableCell>
                            <TableCell className="text-right text-xs tabular-nums">
                              {formatCents(bucket.pettyCashCents)}
                            </TableCell>
                            <TableCell className="text-right text-xs font-semibold tabular-nums">
                              {formatCents(bucket.totalAttributedCents)}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </div>
            );
          })}
      </CardContent>
    </Card>
  );
}
