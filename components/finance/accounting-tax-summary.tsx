"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { TaxDeterminationReport } from "@/lib/services/accounting/tax-determination-service";

function formatMxn(cents: number): string {
  return new Intl.NumberFormat("es-MX", {
    style: "currency",
    currency: "MXN",
    minimumFractionDigits: 2,
  }).format(cents / 100);
}

const BUCKET_LABELS: Record<string, string> = {
  IVA_TRASLADADO_COBRADO: "IVA trasladado cobrado",
  IVA_TRASLADADO_NO_COBRADO: "IVA trasladado no cobrado (puente)",
  IVA_ACREDITABLE_PAGADO: "IVA acreditable pagado",
  IVA_POR_ACREDITAR: "IVA por acreditar (puente)",
  ISR_RETENIDO_SUELDOS: "ISR retenido por sueldos",
  ISR_RETENIDO_ARRENDAMIENTO: "ISR retenido por arrendamiento",
  ISR_RETENIDO_HONORARIOS_RESICO: "ISR retenido por honorarios / RESICO",
  IVA_RETENIDO: "IVA retenido por pagar",
  IEPS_POR_PAGAR: "IEPS trasladado por pagar",
};

export function AccountingTaxSummary({
  fromDate,
  toDate,
  branchId,
  legalEntityId,
}: {
  fromDate: string;
  toDate: string;
  branchId?: string | null;
  legalEntityId?: string | null;
}) {
  const [data, setData] = useState<TaxDeterminationReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ fromDate, toDate });
      if (branchId && branchId !== "ALL") qs.set("branchId", branchId);
      if (legalEntityId) qs.set("legalEntityId", legalEntityId);
      const res = await fetch(`/api/finance/accounting/tax-summary?${qs.toString()}`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json?.error?.message ?? "No se pudo consultar la determinación de impuestos.");
        setData(null);
        return;
      }
      setData(json.data as TaxDeterminationReport);
    } catch {
      setError("Error de red al consultar la determinación de IVA y retenciones.");
    } finally {
      setLoading(false);
    }
  }, [fromDate, toDate, branchId, legalEntityId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !data) {
    return (
      <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
        Calculando determinación de IVA y retenciones desde pólizas publicadas…
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
        <span>{error}</span>
      </div>
    );
  }

  if (!data) return null;

  const ivaStatusLabel =
    data.iva.status === "A_CARGO"
      ? "IVA a cargo del periodo"
      : data.iva.status === "A_FAVOR"
        ? "IVA a favor del periodo"
        : "IVA neto en cero";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          Cálculo basado exclusivamente en pólizas <span className="font-mono">POSTED</span> ({data.period.fromDate} a {data.period.toDate}).
        </p>
        <Button type="button" variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Actualizar impuestos
        </Button>
      </div>

      {/* Determinación mensual de IVA por flujo */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border bg-card p-4">
          <p className="text-xs text-muted-foreground">IVA trasladado cobrado</p>
          <p className="mt-1 text-xl font-semibold tabular-nums">{formatMxn(data.iva.trasladadoCobradoCents)}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">Efectivo + liquidaciones TPV/Apps</p>
        </div>
        <div className="rounded-lg border bg-card p-4">
          <p className="text-xs text-muted-foreground">IVA acreditable pagado</p>
          <p className="mt-1 text-xl font-semibold tabular-nums">{formatMxn(data.iva.acreditablePagadoCents)}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">Compras/gastos pagados + caja chica + comisiones</p>
        </div>
        <div className="rounded-lg border bg-card p-4">
          <p className="text-xs text-muted-foreground">{ivaStatusLabel}</p>
          <p
            className={`mt-1 text-xl font-semibold tabular-nums ${
              data.iva.status === "A_CARGO"
                ? "text-destructive"
                : data.iva.status === "A_FAVOR"
                  ? "text-success-text"
                  : ""
            }`}
          >
            {formatMxn(Math.abs(data.iva.netoCents))}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">Base para declaración mensual SAT</p>
        </div>
      </div>

      {/* Saldos puente pendientes al corte */}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-lg border bg-card p-4 space-y-3">
          <h3 className="text-sm font-semibold">Saldos puente pendientes al {data.period.toDate}</h3>
          <div className="space-y-2 text-sm">
            <div className="flex items-center justify-between border-b pb-2">
              <span className="text-muted-foreground">IVA trasladado no cobrado (TPV/Apps pendientes)</span>
              <span className="font-medium tabular-nums">{formatMxn(data.puentes.ivaTrasladadoNoCobradoCents)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">IVA por acreditar (facturas/gastos pendientes de pago)</span>
              <span className="font-medium tabular-nums">{formatMxn(data.puentes.ivaPorAcreditarCents)}</span>
            </div>
          </div>
        </div>

        {/* Retenciones por enterar */}
        <div className="rounded-lg border bg-card p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Retenciones e IEPS por enterar (periodo)</h3>
            <span className="text-sm font-semibold tabular-nums">
              {formatMxn(data.retenciones.totalPorEnterarCents)}
            </span>
          </div>
          <div className="space-y-1.5 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">ISR retenido por sueldos y salarios</span>
              <span className="tabular-nums">{formatMxn(data.retenciones.isrSueldosCents)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">ISR retenido por arrendamiento</span>
              <span className="tabular-nums">{formatMxn(data.retenciones.isrArrendamientoCents)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">ISR retenido por honorarios / RESICO</span>
              <span className="tabular-nums">{formatMxn(data.retenciones.isrHonorariosResicoCents)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">IVA retenido por pagar</span>
              <span className="tabular-nums">{formatMxn(data.retenciones.ivaRetenidoCents)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">IEPS trasladado por pagar</span>
              <span className="tabular-nums">{formatMxn(data.retenciones.iepsPorPagarCents)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Desglose por cuenta fiscal */}
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b bg-muted/40 text-xs uppercase text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left">Cuenta</th>
              <th className="px-3 py-2 text-left">SAT</th>
              <th className="px-3 py-2 text-left">Concepto fiscal</th>
              <th className="px-3 py-2 text-right">Movimiento periodo</th>
              <th className="px-3 py-2 text-right">Saldo al corte</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {data.accounts.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                  Aún no hay cuentas fiscales con código SAT o roles fiscales configurados.
                </td>
              </tr>
            ) : (
              data.accounts.map(acc => (
                <tr key={acc.accountId} className="hover:bg-muted/30">
                  <td className="px-3 py-2">
                    <span className="font-mono text-xs">{acc.code}</span> · {acc.name}
                  </td>
                  <td className="px-3 py-2 font-mono text-xs text-muted-foreground">{acc.satGroupCode ?? "—"}</td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">{BUCKET_LABELS[acc.bucket] ?? acc.bucket}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatMxn(acc.periodNetCents)}</td>
                  <td className="px-3 py-2 text-right font-medium tabular-nums">{formatMxn(acc.closingBalanceCents)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
