"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { EmptyState } from "@/components/ui/empty-state";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useBranch } from "@/lib/branch-context";
import { useFocusedRow } from "@/hooks/use-focused-row";
import { formatCents, statusBadgeClasses } from "@/lib/utils";
import { apiErrorMessage } from "@/lib/api/error";
import {
  AGING_BUCKET_LABELS,
  type AccountsPayableResult,
  type AgingBucket,
  type PayableItem,
} from "@/lib/services/accounts-payable-types";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  FileText,
  Filter,
  Loader2,
  Plus,
  Receipt,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Wallet,
  ArrowLeft,
} from "lucide-react";
import {
  CreatePaymentRunModal,
  type CreatePaymentRunInitialItem,
} from "@/components/finance/create-payment-run-modal";
import { PaymentRequestsPanel } from "@/components/finance/payment-requests-panel";
import { RescheduleDueDatePopover } from "@/components/finance/reschedule-due-date-popover";

/**
 * Cuentas por Pagar.
 *
 * El diseño (M15) define la CxP como consecuencia de conciliar una factura:
 * "entra al calendario de pagos con fecha de vencimiento". Antes de la
 * migración 0040 eso no podía existir — `invoices` no tenía vencimiento ni
 * estatus de pago — así que el módulo de finanzas podía decir cuánto se gastó
 * pero no cuánto se debe.
 *
 * La pregunta que contesta esta pantalla es la del lunes: qué pago esta semana,
 * a quién le debo más, y qué ya se me pasó.
 */

const BUCKET_TONE: Record<AgingBucket, Parameters<typeof statusBadgeClasses>[0]> = {
  OVERDUE: "destructive",
  DUE_7: "warning",
  DUE_15: "info",
  DUE_30: "neutral",
  DUE_LATER: "neutral",
  NO_DUE_DATE: "neutral",
};

const SOURCE_LABEL: Record<PayableItem["source"], string> = {
  INVOICE: "Compra (CFDI)",
  OPERATING_EXPENSE: "Gasto operativo",
  SERVICE_ORDER: "Orden de servicio",
  RECURRING_ESTIMATE: "Recurrente estimado",
};

export default function PayablesPage() {
  // `useFocusedRow` usa `useSearchParams`, que exige límite de Suspense.
  return (
    <Suspense>
      <PayablesContent />
    </Suspense>
  );
}

function PayablesContent() {
  const { selectedBranchId } = useBranch();
  const selectedBranch = selectedBranchId ?? "ALL";
  // `?focus=<id>` llega desde la bandeja Hoy o el panel de flujo de efectivo.
  const { focusId, focusProps } = useFocusedRow();
  // `?payeeId=<id>` llega desde "Ver facturas" en el catálogo de Payees.
  const searchParams = useSearchParams();
  const payeeId = searchParams.get("payeeId") || undefined;

  const [data, setData] = useState<AccountsPayableResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openPayrollSummary, setOpenPayrollSummary] = useState<{
    count: number;
    remainingCents: number;
  } | null>(null);

  // Filtros interactivos y autorización de excepción 3-way match (Módulo 5.2)
  const [filterMode, setFilterMode] = useState<"ALL" | "DISCREPANCIES" | "OVERDUE">("ALL");
  const [selectedInvoiceForException, setSelectedInvoiceForException] = useState<PayableItem | null>(null);
  const [exceptionReason, setExceptionReason] = useState("");
  const [isApproving, setIsApproving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Selección de partidas para lote de pago y congelamiento de cuentas (Módulo 6.1)
  const [selectedItemIds, setSelectedItemIds] = useState<Set<string>>(new Set());
  const [isCreateRunOpen, setIsCreateRunOpen] = useState(false);

  const filteredItems = useMemo(() => {
    if (!data?.items) return [];
    return data.items.filter((item) => {
      if (filterMode === "DISCREPANCIES") return item.hasDiscrepancy || item.matchStatus === "DISCREPANCY";
      if (filterMode === "OVERDUE") return item.bucket === "OVERDUE";
      return true;
    });
  }, [data?.items, filterMode]);

  const eligibleItems = useMemo(
    () => filteredItems.filter((item) => item.canPay),
    [filteredItems]
  );

  const allEligibleSelected =
    eligibleItems.length > 0 && eligibleItems.every((item) => selectedItemIds.has(item.id));

  const toggleSelectAll = () => {
    if (allEligibleSelected) {
      setSelectedItemIds(new Set());
    } else {
      const next = new Set(selectedItemIds);
      eligibleItems.forEach((item) => next.add(item.id));
      setSelectedItemIds(next);
    }
  };

  const toggleSelectItem = (id: string) => {
    const next = new Set(selectedItemIds);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    setSelectedItemIds(next);
  };

  const selectedItemsList: CreatePaymentRunInitialItem[] = useMemo(() => {
    if (!data?.items) return [];
    return data.items
      .filter((item) => selectedItemIds.has(item.id))
      .map((item) => ({
        // La estimación recurrente tiene canPay=false y jamás llega aquí:
        // el checkbox ni se ofrece. El cast documenta el invariante de fuente.
        itemType: item.source as "INVOICE" | "OPERATING_EXPENSE" | "SERVICE_ORDER",
        referenceId: item.id,
        amountCents: item.amountCents,
        reference: item.reference,
        counterparty: item.counterparty,
      }));
  }, [data?.items, selectedItemIds]);

  const selectedTotalCents = useMemo(
    () => selectedItemsList.reduce((sum, it) => sum + it.amountCents, 0),
    [selectedItemsList]
  );

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setError(null);
      try {
        const url = new URL("/api/finance/payables", window.location.origin);
        if (selectedBranch !== "ALL") url.searchParams.set("branchId", selectedBranch);
        if (payeeId) url.searchParams.set("payeeId", payeeId);

        const [res, payrollRes] = await Promise.all([
          fetch(url.toString()),
          fetch("/api/finance/treasury/payroll/obligations").catch(() => null),
        ]);
        const json = await res.json();
        if (res.ok && json.success) {
          setData(json.data);
        } else {
          // Una lista de deuda que no cargó no es una lista vacía. Presentarlas
          // igual haría creer que no se debe nada.
          setError(
            apiErrorMessage(json, "El servidor no devolvió las cuentas por pagar.")
          );
          setData(null);
        }
        if (payrollRes?.ok) {
          const pJson = await payrollRes.json().catch(() => null);
          const obs: Array<{ paymentStatus?: string; remainingAmountCents?: number }> =
            pJson?.data?.obligations ?? [];
          const openObs = obs.filter(
            (o) =>
              (o.paymentStatus === "OPEN" || o.paymentStatus === "PARTIALLY_PAID") &&
              (o.remainingAmountCents ?? 0) > 0,
          );
          setOpenPayrollSummary(
            openObs.length > 0
              ? {
                  count: openObs.length,
                  remainingCents: openObs.reduce((s, o) => s + (o.remainingAmountCents ?? 0), 0),
                }
              : null,
          );
        } else {
          setOpenPayrollSummary(null);
        }
      } catch (err) {
        console.error("Failed to load payables:", err);
        setError("Error de conexión al cargar las cuentas por pagar.");
        setData(null);
      } finally {
        setLoading(false);
      }
    },
    [selectedBranch, payeeId],
  );

  useEffect(() => {
    load();
  }, [load]);

  const handleApproveException = async () => {
    if (!selectedInvoiceForException || !exceptionReason.trim()) return;
    setIsApproving(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/inventory/invoices/${selectedInvoiceForException.id}/approve-exception`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: exceptionReason.trim() }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "No se pudo autorizar la excepción.");
      }
      setSelectedInvoiceForException(null);
      setExceptionReason("");
      await load(true);
    } catch (err: any) {
      console.error("Error approving match exception:", err);
      setActionError(err.message || "Error al procesar la autorización.");
    } finally {
      setIsApproving(false);
    }
  };

  return (
    <div className="container mx-auto py-6 space-y-6 min-w-0 max-w-full">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <Wallet className="h-7 w-7 text-primary" /> Cuentas por Pagar
          </h1>
          <p className="text-sm text-muted-foreground">
            Facturas de proveedores y gastos autorizados que aún no salen de la cuenta, ordenados por
            urgencia.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {focusId && (
            <Button variant="outline" size="sm" asChild>
              <Link href="/dashboard/finance">
                <ArrowLeft className="w-4 h-4 mr-2" /> Volver a Hoy
              </Link>
            </Button>
          )}
          <Button variant="outline" size="sm" asChild>
            <Link href="/dashboard/finance/treasury">
              <Calendar className="w-4 h-4 mr-2" /> Ver Corridas de Pago
            </Link>
          </Button>
          <CreatePaymentRunModal
            trigger={
              <Button size="sm">
                <Plus className="w-4 h-4 mr-2" /> Nueva Corrida
              </Button>
            }
            onSuccess={() => load(true)}
          />
          <Button variant="outline" size="sm" onClick={() => load()} disabled={loading} title="Actualizar">
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="py-12 flex justify-center text-muted-foreground">
          <Loader2 className="w-6 h-6 animate-spin mr-2" /> Calculando lo que se debe...
        </div>
      ) : error ? (
        <EmptyState
          icon={AlertCircle}
          title="No se pudieron cargar las cuentas por pagar"
          description={error}
          action={
            <Button variant="outline" size="sm" onClick={() => load()}>
              <RefreshCw className="w-4 h-4 mr-2" /> Reintentar
            </Button>
          }
        />
      ) : !data || data.items.length === 0 ? (
        <EmptyState
          icon={CheckCircle2}
          title="No hay nada por pagar"
          description="Sin facturas de proveedores pendientes ni gastos autorizados sin liquidar en el alcance seleccionado."
        />
      ) : (
        <>
          {/* Los tres números del lunes. */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">Total por pagar</p>
                <p className="text-2xl font-bold tabular-nums">{formatCents(data.totalCents)}</p>
                {/* A19 — `itemsTotal`, no `items.length`: desde que el detalle
                    se acota, `items` describe la página y no la deuda. Los tres
                    números de aquí arriba se calculan sobre todas las partidas,
                    antes del corte. */}
                <p className="text-xs text-muted-foreground">{data.itemsTotal} partidas</p>
              </CardContent>
            </Card>
            <Card className={data.overdueCents > 0 ? "border-destructive/40" : undefined}>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">Ya vencido</p>
                <p
                  className={`text-2xl font-bold tabular-nums ${
                    data.overdueCents > 0 ? "text-destructive" : ""
                  }`}
                >
                  {formatCents(data.overdueCents)}
                </p>
                <p className="text-xs text-muted-foreground">{data.overdueCount} partidas</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">Vence esta semana</p>
                <p className="text-2xl font-bold tabular-nums">
                  {formatCents(data.dueThisWeekCents)}
                </p>
                <p className="text-xs text-muted-foreground">Próximos 7 días, sin lo vencido</p>
              </CardContent>
            </Card>
          </div>

          {openPayrollSummary && openPayrollSummary.remainingCents > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-md border border-border bg-card p-3.5 text-xs">
              <div className="space-y-0.5">
                <p className="font-semibold text-foreground">
                  Nómina aprobada pendiente de dispersión (aparte de proveedores)
                </p>
                <p className="text-muted-foreground">
                  {openPayrollSummary.count}{" "}
                  {openPayrollSummary.count === 1 ? "obligación laboral abierta" : "obligaciones laborales abiertas"}{" "}
                  por{" "}
                  <span className="font-semibold text-foreground tabular-nums">
                    {formatCents(openPayrollSummary.remainingCents)}
                  </span>
                  . No se suma al aging de proveedores; se dispersa desde Tesorería.
                </p>
              </div>
              <Button variant="outline" size="sm" asChild className="shrink-0">
                <Link href="/dashboard/finance/treasury">
                  Ir a Tesorería <ArrowRight className="w-3.5 h-3.5 ml-1.5" />
                </Link>
              </Button>
            </div>
          )}

          {/* Se dice explícitamente que esta pantalla no registra pagos. Sin
              esto, una vista de deuda sin acción se lee como una función a
              medias en vez de como una decisión de control. */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-md border border-border bg-muted/40 p-3 text-xs">
            <div className="flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-primary shrink-0 mt-0.5" />
              <span>
                <span className="font-semibold">Flujo de Pagos:</span> Las facturas y gastos autorizados aquí listados se agrupan en{" "}
                <span className="font-medium">Corridas de Pago</span> para su revisión, doble firma, descarga de layout bancario SPEI y liquidación con comprobante.
              </span>
            </div>
            <Button variant="ghost" size="sm" className="text-xs shrink-0 self-end sm:self-auto text-primary hover:text-primary" asChild>
              <Link href="/dashboard/finance/treasury">
                Gestionar Corridas
                <ArrowRight className="w-3.5 h-3.5 ml-1" />
              </Link>
            </Button>
          </div>

          {data.missingDueDateCount > 0 && (
            <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/5 p-3 text-xs">
              <Clock className="w-4 h-4 text-warning-text shrink-0 mt-px" />
              <span>
                <span className="font-semibold">{data.missingDueDateCount}</span> partida
                {data.missingDueDateCount === 1 ? "" : "s"} sin fecha de vencimiento. Están
                bloqueadas para corridas de pago hasta que captures su vencimiento con el botón{" "}
                <span className="font-medium">Capturar fecha</span> en la tabla.
              </span>
            </div>
          )}

          {/* Resumen compacto: Antigüedad + Exposición por contraparte en paralelo */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* Antigüedad */}
            <Card className="lg:col-span-5 min-w-0">
              <CardHeader className="pb-3">
                <CardTitle className="text-base font-bold">Antigüedad</CardTitle>
                <CardDescription className="text-xs">
                  Cómo se reparte la deuda en el tiempo.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-2.5">
                  {data.buckets.map((bucket) => {
                    const pct =
                      data.totalCents > 0 ? (bucket.cents / data.totalCents) * 100 : 0;
                    return (
                      <div key={bucket.bucket} className="space-y-1">
                        <div className="flex items-baseline justify-between gap-2 text-xs">
                          <span className="font-medium truncate">{AGING_BUCKET_LABELS[bucket.bucket]}</span>
                          <span className="tabular-nums text-muted-foreground shrink-0">
                            {formatCents(bucket.cents)} · {bucket.count}
                          </span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-muted overflow-hidden">
                          <div
                            className={`h-full ${
                              bucket.bucket === "OVERDUE"
                                ? "bg-destructive"
                                : bucket.bucket === "DUE_7"
                                  ? "bg-warning"
                                  : "bg-primary"
                            }`}
                            style={{ width: `${Math.max(pct, 1)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>

            {/* A quién le debes */}
            <Card className="lg:col-span-7 min-w-0">
              <CardHeader className="pb-3">
                <CardTitle className="text-base font-bold">Por contraparte</CardTitle>
                <CardDescription className="text-xs">
                  Ordenado por lo vencido primero (proveedores, arrendadores o categoría).
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="border rounded-md overflow-x-auto">
                  <Table>
                    <TableCaption className="sr-only">
                      Deuda agrupada por contraparte (proveedor de mercancía, arrendador o servicio,
                      o categoría del gasto casual): total, monto vencido y número de partidas.
                    </TableCaption>
                    <TableHeader>
                      <TableRow className="bg-muted/50">
                        <TableHead>Contraparte</TableHead>
                        <TableHead className="text-center w-20">Partidas</TableHead>
                        <TableHead className="text-right">Vencido</TableHead>
                        <TableHead className="text-right">Total</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.byCounterparty.slice(0, 6).map((row) => (
                        <TableRow key={row.supplierId ?? row.name} className="hover:bg-muted/40">
                          <TableCell className="font-medium whitespace-normal break-words max-w-[220px]">
                            {row.name}
                          </TableCell>
                          <TableCell className="text-center text-sm tabular-nums">{row.count}</TableCell>
                          <TableCell
                            className={`text-right tabular-nums ${
                              row.overdueCents > 0 ? "text-destructive font-semibold" : "text-muted-foreground"
                            }`}
                          >
                            {row.overdueCents > 0 ? formatCents(row.overdueCents) : "—"}
                          </TableCell>
                          <TableCell className="text-right font-semibold tabular-nums">
                            {formatCents(row.totalCents)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                {data.byCounterparty.length > 6 && (
                  <p className="text-xs text-muted-foreground mt-2">
                    Mostrando los 6 con mayor exposición de {data.byCounterparty.length}.
                  </p>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Barra de acción para programar lote de pago con partidas seleccionadas */}
          {selectedItemIds.size > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 bg-primary/10 border border-primary/25 rounded-lg text-sm animate-in fade-in duration-200">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-primary">
                  {selectedItemIds.size} partida{selectedItemIds.size === 1 ? "" : "s"} seleccionada{selectedItemIds.size === 1 ? "" : "s"}
                </span>
                <span className="text-muted-foreground">· Total a programar: {formatCents(selectedTotalCents)}</span>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" onClick={() => setSelectedItemIds(new Set())}>
                  Limpiar selección
                </Button>
                <Button size="sm" onClick={() => setIsCreateRunOpen(true)}>
                  <Calendar className="w-4 h-4 mr-1.5" /> Programar lote de pago ({selectedItemIds.size})
                </Button>
              </div>
            </div>
          )}

          {/* Detalle */}
          <Card className="min-w-0">
            <CardHeader className="pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <CardTitle className="text-base font-bold">Detalle de partidas</CardTitle>
                <CardDescription className="text-xs">
                  {filterMode === "DISCREPANCIES"
                    ? "Facturas bloqueadas para pago por discrepancia 3-Way (precio o cantidad). Requieren autorización de excepción."
                    : filterMode === "OVERDUE"
                      ? "Partidas cuyo plazo de crédito ya expiró."
                      : "Lo vencido primero. Selecciona partidas elegibles con cuenta verificada para programar un lote de pago."}
                </CardDescription>
              </div>
              <div
                role="group"
                aria-label="Filtrar cuentas por pagar"
                className="flex items-center gap-2 flex-wrap"
              >
                <Button
                  variant={filterMode === "ALL" ? "default" : "outline"}
                  size="sm"
                  aria-pressed={filterMode === "ALL"}
                  className="text-xs h-9 sm:h-8"
                  onClick={() => setFilterMode("ALL")}
                >
                  Todas ({data.items.length})
                </Button>
                <Button
                  variant={filterMode === "DISCREPANCIES" ? "default" : "outline"}
                  size="sm"
                  aria-pressed={filterMode === "DISCREPANCIES"}
                  className={`text-xs h-9 sm:h-8 ${data.items.some(i => i.hasDiscrepancy || i.matchStatus === "DISCREPANCY") ? "border-warning/50 text-warning-text" : ""}`}
                  onClick={() => setFilterMode("DISCREPANCIES")}
                >
                  <AlertTriangle className="w-3.5 h-3.5 mr-1" /> Discrepancias ({data.items.filter(i => i.hasDiscrepancy || i.matchStatus === "DISCREPANCY").length})
                </Button>
                <Button
                  variant={filterMode === "OVERDUE" ? "default" : "outline"}
                  size="sm"
                  aria-pressed={filterMode === "OVERDUE"}
                  className="text-xs h-9 sm:h-8"
                  onClick={() => setFilterMode("OVERDUE")}
                >
                  Vencidas ({data.overdueCount})
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              <div className="border rounded-md overflow-x-auto">
                <Table>
                  <TableCaption className="sr-only">
                    Partidas por pagar: selección, referencia, contraparte, cuenta destino, sucursal, origen, fecha de vencimiento, monto y estado de conciliación.
                  </TableCaption>
                  <TableHeader>
                    <TableRow className="bg-muted/50">
                      <TableHead className="w-10 text-center">
                        <Checkbox
                          checked={allEligibleSelected ? true : selectedItemIds.size > 0 ? "indeterminate" : false}
                          onCheckedChange={toggleSelectAll}
                          disabled={eligibleItems.length === 0}
                          aria-label="Seleccionar todas las partidas elegibles"
                        />
                      </TableHead>
                      <TableHead>Referencia y Origen</TableHead>
                      <TableHead>Contraparte y Cuenta</TableHead>
                      <TableHead>Vence</TableHead>
                      <TableHead className="text-right">Monto</TableHead>
                      <TableHead className="text-right">Conciliación / Acción</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredItems.map((item) => (
                      <TableRow
                        key={`${item.source}-${item.id}`}
                        {...focusProps(item.id, "hover:bg-muted/40")}
                      >
                        <TableCell className="w-10 text-center align-top pt-3">
                          <Checkbox
                            checked={selectedItemIds.has(item.id)}
                            onCheckedChange={() => toggleSelectItem(item.id)}
                            disabled={!item.canPay}
                            title={item.blockedReason || "Partida elegible para pago"}
                            aria-label={`Seleccionar partida ${item.reference}`}
                          />
                        </TableCell>
                        <TableCell className="font-medium whitespace-normal min-w-[200px] max-w-[280px] align-top py-2.5">
                          <div className="flex items-start gap-1.5">
                            {item.source === "INVOICE" ? (
                              <FileText className="w-3.5 h-3.5 text-muted-foreground shrink-0 mt-0.5" />
                            ) : (
                              <Receipt className="w-3.5 h-3.5 text-muted-foreground shrink-0 mt-0.5" />
                            )}
                            <span className="text-sm font-medium leading-snug break-words">
                              {item.reference}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 mt-1 pl-5">
                            {(item.source === "OPERATING_EXPENSE" || item.source === "SERVICE_ORDER") && item.folio && (
                              <Badge variant="outline" className="font-mono text-xs py-0 px-1.5 bg-muted/60 text-foreground border-border">
                                {item.folio}
                              </Badge>
                            )}
                            <Badge variant="outline" className="text-xs font-normal py-0">
                              {SOURCE_LABEL[item.source]}
                            </Badge>
                            {item.branchName && (
                              <span className="text-xs text-muted-foreground">
                                · {item.branchName}
                              </span>
                            )}
                          </div>
                          {item.hasDiscrepancy && (
                            <span className="text-xs text-warning-text block mt-1 pl-5 font-medium leading-snug">
                              Discrepancia en conciliación
                            </span>
                          )}
                          {item.blockedReason && !item.hasDiscrepancy && (
                            <span className="text-xs text-warning-text block mt-1 pl-5 leading-snug">
                              {item.blockedReason}
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="whitespace-normal min-w-[180px] max-w-[240px] align-top py-2.5">
                          <div className="font-medium text-sm leading-snug break-words">
                            {item.counterparty}
                          </div>
                          <div className="mt-1">
                            {item.bankAccountStatus === "VERIFIED" ? (
                              <Badge
                                variant="outline"
                                className={`${statusBadgeClasses("success")} text-xs inline-flex items-center gap-1 py-0`}
                              >
                                <ShieldCheck className="w-3 h-3" />
                                CLABE Verificada
                              </Badge>
                            ) : item.bankAccountStatus === "UNVERIFIED" ? (
                              <Link
                                href={
                                  item.source === "INVOICE"
                                    ? `/dashboard/finance/supplier-bank-accounts${item.supplierId ? `?supplierId=${item.supplierId}` : ""}`
                                    : `/dashboard/finance/payee-bank-accounts${item.payeeId ? `?payeeId=${item.payeeId}` : ""}`
                                }
                                className="inline-flex items-center gap-1 text-xs text-info hover:underline font-medium"
                                title="Cuenta registrada pendiente de validación CEP"
                              >
                                <Clock className="w-3.5 h-3.5" />
                                CLABE por verificar
                              </Link>
                            ) : (
                              <Link
                                href={
                                  item.source === "INVOICE"
                                    ? `/dashboard/finance/supplier-bank-accounts${item.supplierId ? `?supplierId=${item.supplierId}` : ""}`
                                    : `/dashboard/finance/payee-bank-accounts${item.payeeId ? `?payeeId=${item.payeeId}` : ""}`
                                }
                                className="inline-flex items-center gap-1 text-xs text-warning-text hover:underline font-medium"
                                title="Registrar cuenta bancaria CLABE para poder pagar"
                              >
                                <AlertTriangle className="w-3.5 h-3.5" />
                                Sin CLABE (Registrar)
                              </Link>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="align-top py-2.5">
                          <div className="flex flex-col gap-1">
                            <span className="text-sm tabular-nums">{item.dueDate ?? "Sin fecha"}</span>
                            <span
                              className={`text-xs px-1.5 py-0.5 rounded-full border w-fit ${statusBadgeClasses(
                                BUCKET_TONE[item.bucket],
                              )}`}
                            >
                              {item.daysUntilDue === null
                                ? "Sin vencimiento"
                                : item.daysUntilDue < 0
                                  ? `${Math.abs(item.daysUntilDue)} días vencida`
                                  : item.daysUntilDue === 0
                                    ? "Vence hoy"
                                    : `en ${item.daysUntilDue} días`}
                            </span>
                            {(item.source === "INVOICE" || item.source === "SERVICE_ORDER") && (item.invoiceId || item.source === "INVOICE") && (
                              <RescheduleDueDatePopover
                                kind="INVOICE"
                                entityId={item.invoiceId ?? item.id}
                                currentDueDate={item.dueDate}
                                minDate={item.emissionDate ?? null}
                                onUpdated={() => void load(true)}
                              />
                            )}
                            {item.source === "OPERATING_EXPENSE" && (
                              <RescheduleDueDatePopover
                                kind="OPERATING_EXPENSE"
                                entityId={item.id}
                                currentDueDate={item.dueDate}
                                onUpdated={() => void load(true)}
                              />
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-right font-semibold tabular-nums align-top py-2.5">
                          {formatCents(item.amountCents)}
                        </TableCell>
                        <TableCell className="text-right align-top py-2.5">
                          {item.source === "INVOICE" ? (
                            item.matchStatus === "EXCEPTION_APPROVED" ? (
                              <Badge variant="outline" className={`${statusBadgeClasses("success")} text-xs`}>
                                Excepción Autorizada
                              </Badge>
                            ) : item.hasDiscrepancy || item.matchStatus === "DISCREPANCY" ? (
                              <div className="flex flex-col items-end gap-1.5">
                                <Badge variant="outline" className={`${statusBadgeClasses("warning")} text-xs`}>
                                  Bloqueada
                                </Badge>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-9 sm:h-8 text-xs border-primary/30 hover:bg-primary/10"
                                  onClick={() => {
                                    setSelectedInvoiceForException(item);
                                    setExceptionReason("");
                                    setActionError(null);
                                  }}
                                >
                                  Autorizar Excepción
                                </Button>
                              </div>
                            ) : (
                              <Badge variant="outline" className="bg-muted text-muted-foreground text-xs">
                                {item.matchStatus || "Conciliada"}
                              </Badge>
                            )
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              {data.itemsTotal > data.items.length && (
                <p className="text-xs text-muted-foreground mt-2">
                  Mostrando las {data.items.length} partidas más urgentes de {data.itemsTotal}.
                </p>
              )}
            </CardContent>
          </Card>

          {/* Modal de Autorización de Excepción (Módulo 5.2) */}
          <Dialog
            open={!!selectedInvoiceForException}
            onOpenChange={(open) => {
              if (!open) {
                setSelectedInvoiceForException(null);
                setExceptionReason("");
                setActionError(null);
              }
            }}
          >
            <DialogContent className="sm:max-w-lg">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <ShieldAlert className="h-5 w-5 text-warning-text" />
                  Autorizar Excepción en 3-Way Match
                </DialogTitle>
                <DialogDescription>
                  Esta factura presenta discrepancias de precio o cantidad respecto a la Orden de Compra o Recepción física. Autorizar la excepción desbloqueará la factura para su pago en Tesorería.
                </DialogDescription>
              </DialogHeader>

              {selectedInvoiceForException && (
                <div className="space-y-4 py-2 text-sm">
                  <div className="rounded-md bg-muted/50 p-3 space-y-1">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Factura:</span>
                      <span className="font-semibold">{selectedInvoiceForException.reference}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Proveedor:</span>
                      <span className="font-medium">{selectedInvoiceForException.counterparty}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Monto:</span>
                      <span className="font-semibold">{formatCents(selectedInvoiceForException.amountCents)}</span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="exception-reason"
                      className="text-xs font-medium text-muted-foreground"
                    >
                      Justificación / Motivo de Auditoría <span className="text-destructive">*</span>
                    </label>
                    <Textarea
                      id="exception-reason"
                      placeholder="Ej. Se acordó incremento de precio con proveedor por flete urgente autorizado por Dirección General..."
                      value={exceptionReason}
                      onChange={(e) => setExceptionReason(e.target.value)}
                      rows={3}
                      className="text-sm"
                    />
                  </div>

                  {actionError && (
                    <div className="rounded-md bg-destructive/10 border border-destructive/20 p-2.5 text-xs text-destructive flex items-center gap-2">
                      <AlertCircle className="h-4 w-4 shrink-0" />
                      <span>{actionError}</span>
                    </div>
                  )}
                </div>
              )}

              <DialogFooter>
                <Button
                  variant="outline"
                  onClick={() => setSelectedInvoiceForException(null)}
                  disabled={isApproving}
                >
                  Cancelar
                </Button>
                <Button
                  onClick={handleApproveException}
                  disabled={isApproving || exceptionReason.trim().length < 5}
                  className="bg-primary text-primary-foreground"
                >
                  {isApproving ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" /> Autorizando...
                    </>
                  ) : (
                    "Autorizar y Desbloquear"
                  )}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* Modal de Creación de Corrida / Lote de Pago (Módulo 6.1) */}
          <CreatePaymentRunModal
            open={isCreateRunOpen}
            onOpenChange={setIsCreateRunOpen}
            initialItems={selectedItemsList}
            defaultBranchId={selectedBranch !== "ALL" ? selectedBranch : undefined}
            onSuccess={() => {
              setSelectedItemIds(new Set());
              load(true);
            }}
          />
        </>
      )}

      <PaymentRequestsPanel branchId={selectedBranch} />

      <div>
        <Button variant="ghost" size="sm" asChild>
          <Link href="/dashboard/finance">
            Volver a Finanzas <ArrowRight className="w-4 h-4 ml-1.5" />
          </Link>
        </Button>
      </div>

    </div>
  );
}
