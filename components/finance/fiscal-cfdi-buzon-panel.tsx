"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { EmptyState } from "@/components/ui/empty-state";
import { useBranch } from "@/lib/branch-context";
import { formatCents, statusBadgeClasses } from "@/lib/utils";
import { apiErrorMessage } from "@/lib/api/error";
import { AlertCircle, FileText, Loader2, RefreshCw, Search } from "lucide-react";

interface FiscalCfdiItem {
  id: string;
  uuid: string;
  serie: string | null;
  folio: string | null;
  fecha: string;
  dueDate: string | null;
  totalCents: number;
  currency: string;
  rfcEmisor: string;
  nombreEmisor: string | null;
  rfcReceptor: string;
  destination: string;
  satStatus: string | null;
  matchStatus: string;
  paymentStatus: string;
  branchId: string | null;
  branchName: string | null;
  originType: "OC" | "OS" | "GO" | "CFDI";
  originFolio: string | null;
}

const ORIGIN_LABELS: Record<FiscalCfdiItem["originType"], string> = {
  OC: "Orden de Compra",
  OS: "Orden de Servicio",
  GO: "Gasto Operativo",
  CFDI: "Factura CFDI",
};

export function FiscalCfdiBuzonPanel() {
  const { selectedBranchId } = useBranch();
  const [items, setItems] = useState<FiscalCfdiItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [originFilter, setOriginFilter] = useState<"ALL" | FiscalCfdiItem["originType"]>("ALL");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = selectedBranchId ? `?branchId=${encodeURIComponent(selectedBranchId)}` : "";
      const res = await fetch(`/api/finance/fiscal/cfdis${qs}`);
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) {
        setItems(Array.isArray(json.data?.items) ? json.data.items : []);
      } else {
        setError(apiErrorMessage(json, "No se pudo cargar el buzón de CFDIs."));
      }
    } catch {
      setError("Error de conexión al consultar los CFDIs.");
    } finally {
      setLoading(false);
    }
  }, [selectedBranchId]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      if (originFilter !== "ALL" && it.originType !== originFilter) return false;
      if (!q) return true;
      return (
        it.uuid.toLowerCase().includes(q) ||
        (it.folio?.toLowerCase().includes(q) ?? false) ||
        (it.originFolio?.toLowerCase().includes(q) ?? false) ||
        it.rfcEmisor.toLowerCase().includes(q) ||
        (it.nombreEmisor?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [items, search, originFilter]);

  return (
    <Card>
      <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3">
        <div>
          <CardTitle className="text-base font-semibold flex items-center gap-2">
            <FileText className="h-4 w-4 text-primary" />
            Buzón CFDI y Facturas Vinculadas
          </CardTitle>
          <CardDescription className="text-xs">
            Comprobantes fiscales 4.0 timbrados o recibidos, ligados a su Orden de Compra (OC), Orden de Servicio (OS) o Gasto Operativo (GO).
          </CardDescription>
        </div>
        <Button variant="outline" size="sm" onClick={load} disabled={loading} className="h-8 text-xs shrink-0">
          <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} />
          Actualizar
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              type="search"
              placeholder="Buscar por UUID, folio OC/OS/GO, RFC o emisor..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 h-9 text-xs"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(["ALL", "OC", "OS", "GO"] as const).map((type) => (
              <Button
                key={type}
                size="sm"
                variant={originFilter === type ? "default" : "outline"}
                className="h-8 text-xs"
                onClick={() => setOriginFilter(type)}
              >
                {type === "ALL" ? `Todos (${items.length})` : `${type} (${items.filter((i) => i.originType === type).length})`}
              </Button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="py-10 flex items-center justify-center text-muted-foreground text-sm">
            <Loader2 className="h-5 w-5 animate-spin mr-2" /> Cargando comprobantes fiscales...
          </div>
        ) : error ? (
          <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={FileText}
            title="Sin comprobantes en este filtro"
            description="No hay facturas CFDI registradas para los criterios seleccionados."
          />
        ) : (
          <div className="border rounded-md overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/50">
                  <TableHead>Origen / Folio</TableHead>
                  <TableHead>Emisor (RFC y Razón Social)</TableHead>
                  <TableHead>UUID SAT</TableHead>
                  <TableHead>Sucursal</TableHead>
                  <TableHead>Vencimiento</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead className="text-center">SAT / Pago</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((item) => (
                  <TableRow key={item.id} className="hover:bg-muted/40">
                    <TableCell className="align-top py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <Badge variant="outline" className="text-xs font-medium">
                          {ORIGIN_LABELS[item.originType]}
                        </Badge>
                      </div>
                      <div className="font-mono text-xs text-foreground mt-1">
                        {item.originFolio ?? [item.serie, item.folio].filter(Boolean).join("-") ?? "—"}
                      </div>
                    </TableCell>
                    <TableCell className="align-top py-2.5 max-w-[240px]">
                      <div className="font-medium text-xs leading-snug break-words">
                        {item.nombreEmisor || "Sin razón social"}
                      </div>
                      <div className="font-mono text-xs text-muted-foreground mt-0.5">
                        {item.rfcEmisor}
                      </div>
                    </TableCell>
                    <TableCell className="align-top py-2.5 font-mono text-xs text-muted-foreground whitespace-nowrap">
                      {item.uuid}
                    </TableCell>
                    <TableCell className="align-top py-2.5 text-xs text-muted-foreground whitespace-nowrap">
                      {item.branchName || "Corporativo"}
                    </TableCell>
                    <TableCell className="align-top py-2.5 text-xs font-mono whitespace-nowrap">
                      {item.dueDate ? (
                        <span
                          className={
                            item.paymentStatus === "PENDING" &&
                            item.dueDate.slice(0, 10) < new Date().toISOString().slice(0, 10)
                              ? "text-destructive font-semibold"
                              : "text-foreground"
                          }
                        >
                          {new Date(`${item.dueDate.slice(0, 10)}T12:00:00Z`).toLocaleDateString("es-MX", {
                            day: "2-digit",
                            month: "short",
                            year: "numeric",
                          })}
                        </span>
                      ) : (
                        <span className="text-warning-text font-sans">Sin fecha</span>
                      )}
                    </TableCell>
                    <TableCell className="align-top py-2.5 text-right font-semibold text-xs tabular-nums whitespace-nowrap">
                      {formatCents(item.totalCents)}
                    </TableCell>
                    <TableCell className="align-top py-2.5 text-center whitespace-nowrap">
                      <div className="inline-flex flex-col items-center gap-1">
                        <Badge
                          variant="outline"
                          className={`text-xs py-0 ${statusBadgeClasses(
                            item.satStatus === "VIGENTE"
                              ? "success"
                              : item.satStatus === "CANCELADO"
                                ? "destructive"
                                : "neutral"
                          )}`}
                        >
                          {item.satStatus || "Sin verificar"}
                        </Badge>
                        <Badge
                          variant="outline"
                          className={`text-xs py-0 ${statusBadgeClasses(
                            item.paymentStatus === "PAID" ? "success" : "warning"
                          )}`}
                        >
                          {item.paymentStatus === "PAID" ? "Pagada" : "Pendiente"}
                        </Badge>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
