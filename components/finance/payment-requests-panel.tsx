"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCents } from "@/lib/utils";
import { AlertCircle, ArrowUpRight, CheckCircle2, FileCheck2, Loader2, Plus, RefreshCw } from "lucide-react";
import {
  CreatePaymentRunModal,
  type CreatePaymentRunInitialItem,
} from "@/components/finance/create-payment-run-modal";

function toPaymentRunItemType(
  obligationType: PaymentRequestItem["obligationType"],
): CreatePaymentRunInitialItem["itemType"] | null {
  if (obligationType === "INVOICE") return "INVOICE";
  if (obligationType === "EXPENSE") return "OPERATING_EXPENSE";
  if (obligationType === "SERVICE_ORDER") return "SERVICE_ORDER";
  return null;
}

interface PaymentRequestItem {
  id: string;
  folio?: string | null;
  paymentRunId?: string | null;
  obligationType: "INVOICE" | "EXPENSE" | "PAYROLL" | "SERVICE_ORDER" | "OTHER";
  obligationId: string;
  description: string;
  currency: string;
  totalAmountCents: number;
  paidAmountCents: number;
  remainingBalanceCents: number;
  approvalStatus: string;
  executionStatus: string;
  requestedBy: string;
  approvedBy: string | null;
  createdAt: string;
}

interface Props {
  branchId?: string;
}

export function PaymentRequestsPanel({ branchId }: Props) {
  const [requests, setRequests] = useState<PaymentRequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [obligationType, setObligationType] = useState<PaymentRequestItem["obligationType"]>("INVOICE");
  const [obligationId, setObligationId] = useState("");
  const [description, setDescription] = useState("");
  const [amountMxn, setAmountMxn] = useState("");
  const [creating, setCreating] = useState(false);
  const [runModalItems, setRunModalItems] = useState<CreatePaymentRunInitialItem[] | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = branchId && branchId !== "ALL" ? `?branchId=${encodeURIComponent(branchId)}` : "";
      const res = await fetch(`/api/finance/payment-requests${qs}`);
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudieron cargar las solicitudes de pago.");
        return;
      }
      const data = json?.data ?? json;
      setRequests(Array.isArray(data?.requests) ? data.requests : []);
    } catch {
      setError("Error de red al consultar solicitudes de pago.");
    } finally {
      setLoading(false);
    }
  }, [branchId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const totalAmountCents = Math.round(Number(amountMxn) * 100);
    if (!obligationId.trim() || !description.trim() || !Number.isInteger(totalAmountCents) || totalAmountCents <= 0) {
      setError("Completa identificador de obligación, descripción y monto mayor a cero.");
      return;
    }
    setCreating(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch("/api/finance/payment-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CREATE",
          branchId: branchId && branchId !== "ALL" ? branchId : null,
          obligationType,
          obligationId: obligationId.trim(),
          description: description.trim(),
          totalAmountCents,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudo crear la solicitud.");
        return;
      }
      const data = json?.data ?? json;
      setFeedback(data?.created ? "Solicitud creada." : "Solicitud ya existente recuperada sin duplicar deuda.");
      setObligationId("");
      setDescription("");
      setAmountMxn("");
      setShowForm(false);
      await load();
    } catch {
      setError("Error de red al crear solicitud de pago.");
    } finally {
      setCreating(false);
    }
  };

  const handleApprove = async (requestId: string) => {
    setBusyId(requestId);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch("/api/finance/payment-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "APPROVE", requestId }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudo aprobar la solicitud.");
        return;
      }
      setFeedback("Solicitud aprobada.");
      await load();
    } catch {
      setError("Error de red al aprobar solicitud.");
    } finally {
      setBusyId(null);
    }
  };

  const handleExecute = async (item: PaymentRequestItem) => {
    setBusyId(item.id);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch("/api/finance/payment-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "EXECUTE",
          requestId: item.id,
          amountCents: item.remainingBalanceCents,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudo ejecutar el pago.");
        return;
      }
      setFeedback("Ejecución de pago registrada.");
      await load();
    } catch {
      setError("Error de red al registrar ejecución de pago.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card className="border-border bg-card shadow-none">
      <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3">
        <div>
          <CardTitle className="text-base font-semibold flex items-center gap-2">
            <FileCheck2 className="h-4 w-4 text-muted-foreground" />
            Solicitudes de Pago Trazables
          </CardTitle>
          <CardDescription>
            Obligación única sin duplicados con aprobación segregada y ejecución independiente.
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={load} disabled={loading} className="min-h-11 sm:min-h-8 text-xs">
            <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} />
            Recargar
          </Button>
          <Button size="sm" onClick={() => setShowForm((v) => !v)} className="min-h-11 sm:min-h-8 text-xs">
            <Plus className="h-3.5 w-3.5 mr-1.5" />
            Nueva solicitud
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {error && (
          <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {feedback && (
          <div className="rounded-md border border-success/30 bg-success/10 px-3 py-2 text-xs text-success-text flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{feedback}</span>
          </div>
        )}

        {showForm && (
          <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-5 gap-3 rounded-md border border-border bg-muted/20 p-3 items-end">
            <div className="space-y-1">
              <Label htmlFor="pr-type" className="text-xs">Tipo</Label>
              <select
                id="pr-type"
                value={obligationType}
                onChange={(e) => setObligationType(e.target.value as PaymentRequestItem["obligationType"])}
                className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="INVOICE">Factura</option>
                <option value="EXPENSE">Gasto</option>
                <option value="PAYROLL">Nómina</option>
                <option value="SERVICE_ORDER">Orden de servicio</option>
                <option value="OTHER">Otro</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="pr-id" className="text-xs">ID Obligación</Label>
              <Input id="pr-id" placeholder="FAC-2026-001" value={obligationId} onChange={(e) => setObligationId(e.target.value)} className="h-8 text-xs" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="pr-desc" className="text-xs">Descripción</Label>
              <Input id="pr-desc" placeholder="Pago proveedor lácteos" value={description} onChange={(e) => setDescription(e.target.value)} className="h-8 text-xs" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="pr-amount" className="text-xs">Monto (MXN)</Label>
              <Input id="pr-amount" type="number" step="0.01" min="0.01" placeholder="12500.00" value={amountMxn} onChange={(e) => setAmountMxn(e.target.value)} className="h-8 text-xs tabular-nums" />
            </div>
            <Button type="submit" size="sm" disabled={creating} className="min-h-11 sm:min-h-8 text-xs">
              {creating && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
              Registrar
            </Button>
          </form>
        )}

        {!loading && requests.length === 0 ? (
          <div className="rounded-md border border-dashed border-border bg-muted/30 px-4 py-6 text-center text-xs text-muted-foreground">
            Sin solicitudes de pago registradas para el alcance actual.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-md border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Folio</TableHead>
                  <TableHead>Obligación</TableHead>
                  <TableHead>Descripción</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead className="text-right">Saldo</TableHead>
                  <TableHead>Aprobación</TableHead>
                  <TableHead>Ejecución</TableHead>
                  <TableHead className="text-right">Acción</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {requests.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="text-xs font-mono whitespace-nowrap">
                      {item.folio ? (
                        <Badge variant="outline" className="font-mono text-xs py-0 px-1.5 bg-muted/60 text-foreground border-border">
                          {item.folio}
                        </Badge>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="text-xs font-mono">
                      <Badge variant="outline" className="mr-1.5 text-xs">{item.obligationType}</Badge>
                      {item.obligationId}
                    </TableCell>
                    <TableCell className="text-xs">{item.description}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{formatCents(item.totalAmountCents)}</TableCell>
                    <TableCell className="text-right text-xs font-medium tabular-nums">
                      {formatCents(item.remainingBalanceCents)}
                    </TableCell>
                    <TableCell>
                      <Badge variant={item.approvalStatus === "APPROVED" ? "secondary" : "outline"} className="text-xs">
                        {item.approvalStatus}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge variant={item.executionStatus === "PAID" ? "secondary" : "outline"} className="text-xs">
                        {item.executionStatus}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5 justify-end">
                        {item.paymentRunId && (
                          <Button variant="ghost" size="sm" asChild className="min-h-11 sm:min-h-8 text-xs px-2">
                            <Link href={`/dashboard/finance/treasury/runs/${item.paymentRunId}`}>
                              Corrida <ArrowUpRight className="h-3 w-3 ml-0.5" />
                            </Link>
                          </Button>
                        )}
                        {item.approvalStatus === "PENDING" && (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={busyId === item.id}
                            onClick={() => handleApprove(item.id)}
                            className="min-h-11 sm:min-h-8 text-xs"
                          >
                            Aprobar
                          </Button>
                        )}
                        {item.approvalStatus === "APPROVED" && item.remainingBalanceCents > 0 && (
                          <>
                            {!item.paymentRunId && (() => {
                              const runItemType = toPaymentRunItemType(item.obligationType);
                              if (!runItemType) {
                                return (
                                  <Button variant="outline" size="sm" asChild className="min-h-11 sm:min-h-8 text-xs">
                                    <Link href="/dashboard/finance/treasury">
                                      Tesorería <ArrowUpRight className="h-3 w-3 ml-0.5" />
                                    </Link>
                                  </Button>
                                );
                              }
                              return (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() =>
                                    setRunModalItems([
                                      {
                                        itemType: runItemType,
                                        referenceId: item.obligationId,
                                        amountCents: item.remainingBalanceCents,
                                        reference: item.folio ?? item.description,
                                        counterparty: item.description,
                                      },
                                    ])
                                  }
                                  className="min-h-11 sm:min-h-8 text-xs"
                                >
                                  Programar en corrida
                                </Button>
                              );
                            })()}
                            <Button
                              size="sm"
                              disabled={busyId === item.id}
                              onClick={() => handleExecute(item)}
                              className="h-7 text-xs"
                            >
                              Registrar pago
                            </Button>
                          </>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
      {runModalItems && (
        <CreatePaymentRunModal
          open={true}
          onOpenChange={(open) => {
            if (!open) setRunModalItems(null);
          }}
          initialItems={runModalItems}
          defaultBranchId={branchId && branchId !== "ALL" ? branchId : null}
          onSuccess={() => {
            setRunModalItems(null);
            setFeedback("Corrida de pago creada y vinculada a la solicitud.");
            void load();
          }}
        />
      )}
    </Card>
  );
}
