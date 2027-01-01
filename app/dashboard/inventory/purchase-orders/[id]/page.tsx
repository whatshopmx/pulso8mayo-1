"use client";

import { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Separator } from "@/components/ui/separator";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { PageHeader, PageContainer } from "@/components/shared";
import { usePurchaseOrder, useUpdatePurchaseOrder, useCostCenters } from "@/hooks/queries";
import { ChevronLeft, FileText, Loader2, PackageCheck, Receipt } from "lucide-react";
import { toast } from "sonner";
import { toDisplayDate } from "@/lib/business-date";
import {
  formatPurchaseEquivalent,
  formatPurchasePackLabel,
  formatUnitLabel,
} from "@/lib/inventory/purchase-unit";

const STATUS_CONFIG: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline" | "warning" }> = {
  DRAFT: { label: "Borrador", variant: "secondary" },
  PENDING_APPROVAL: { label: "Por Aprobar", variant: "warning" },
  APPROVED: { label: "Aprobada", variant: "default" },
  REJECTED: { label: "Rechazada", variant: "destructive" },
  SENT: { label: "Enviada", variant: "default" },
  PARTIALLY_RECEIVED: { label: "Recibida Parcial", variant: "warning" },
  CLOSED: { label: "Cerrada", variant: "outline" },
  CANCELLED: { label: "Cancelada", variant: "destructive" },
};

function formatCurrency(cents: number | null | undefined) {
  if (cents === null || cents === undefined) return "$0.00";
  return `$${(cents / 100).toLocaleString('es-MX', { minimumFractionDigits: 2 })}`;
}

function formatDate(date: string | Date | null | undefined) {
  if (!date) return "-";
  return toDisplayDate(date).toLocaleDateString('es-MX', { year: 'numeric', month: 'long', day: 'numeric' });
}

const PURCHASE_TYPE_LABELS: Record<string, string> = {
  PROGRAMADA: "Programada",
  STOCK: "Stock / Reposición",
  EMERGENCIA: "Emergencia",
};

const ACTIONS_BY_STATUS: Record<string, Array<{ action: string; label: string; variant: "default" | "destructive" | "outline"; requiresReason?: boolean }>> = {
  DRAFT: [
    { action: "submit", label: "Enviar a Aprobación", variant: "default" },
    { action: "cancel", label: "Cancelar", variant: "destructive", requiresReason: true },
  ],
  PENDING_APPROVAL: [
    { action: "approve", label: "Aprobar", variant: "default" },
    { action: "reject", label: "Rechazar", variant: "destructive", requiresReason: true },
  ],
  APPROVED: [
    { action: "send", label: "Marcar como Enviada", variant: "default" },
  ],
  SENT: [
    { action: "close", label: "Cerrar", variant: "default" },
    { action: "cancel", label: "Cancelar", variant: "destructive", requiresReason: true },
  ],
  PARTIALLY_RECEIVED: [
    { action: "close", label: "Cerrar", variant: "default" },
  ],
};

export default function PODetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const id = params.id;
  const [confirmDialog, setConfirmDialog] = useState<{ action: string; label: string; reason?: string } | null>(null);
  const [reasonInput, setReasonInput] = useState("");
  const [isStartingReceiving, setIsStartingReceiving] = useState(false);

  const { data: po, isLoading } = usePurchaseOrder(id);
  const { data: ccData } = useCostCenters();
  const updatePO = useUpdatePurchaseOrder();

  if (isLoading) {
    return (
      <div className="flex justify-center p-12"><Loader2 className="animate-spin h-8 w-8" /></div>
    );
  }

  if (!po) {
    return (
      <PageContainer>
        <Card><CardContent className="py-12 text-center text-muted-foreground">Orden de compra no encontrada</CardContent></Card>
      </PageContainer>
    );
  }

  const statusConfig = STATUS_CONFIG[po.status as string] || { label: po.status as string, variant: "outline" as const };
  const availableActions = ACTIONS_BY_STATUS[po.status as string] || [];

  const handleAction = (action: string, label: string, requiresReason?: boolean) => {
    if (requiresReason) {
      setConfirmDialog({ action, label });
      setReasonInput("");
    } else {
      executeAction(action, label);
    }
  };

  const executeAction = (action: string, label: string, reason?: string) => {
    const body: Record<string, unknown> = { action };
    if (action === 'reject' && reason) body.rejectionReason = reason;
    if (action === 'cancel' && reason) body.cancellationReason = reason;

    updatePO.mutate({ id, ...body }, {
      onSuccess: () => {
        toast.success(`Orden ${label.toLowerCase()}`);
        setConfirmDialog(null);
      },
      onError: (error) => {
        toast.error(error instanceof Error ? error.message : "Error al actualizar");
      },
    });
  };

  const handleShareWhatsApp = () => {
    const poLink = window.location.href;
    const text = `Hola, te comparto la Orden de Compra *${po.poNumber}* de *${po.branchName || 'Pulso Horeca'}*.\n\n*Detalles:*\n• Proveedor: ${po.supplierName || '—'}\n• Total: ${formatCurrency(po.totalAmount)}\n• Fecha Requerida: ${formatDate(po.dateRequired)}\n\nLink de visualización: ${poLink}`;
    const whatsappUrl = `https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`;
    window.open(whatsappUrl, "_blank");
  };

  const handleStartReceivingWorkflow = async () => {
    setIsStartingReceiving(true);
    try {
      const response = await fetch("/api/workflows/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          templateId: "tpl-recepcion-mercancia-v3",
          branchId: po.branchId,
          purchaseId: po.id,
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "No se pudo iniciar la recepción");
      }
      toast.success("Recepción iniciada");
      router.push(`/dashboard/workflows/${result.id}/execute`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Error al iniciar la recepción");
      setIsStartingReceiving(false);
    }
  };

  const items = po.items || [];
  const relatedInvoices = po.invoices || [];

  const INVOICE_PAYMENT_LABEL: Record<string, string> = {
    PENDING: "Pendiente de pago",
    PAID: "Pagada",
    CANCELLED: "Cancelada",
  };

  return (
    <PageContainer>
      <style>{`
        @media print {
          @page {
            size: letter portrait;
            margin: 12mm;
          }

          html, body, [data-slot="sidebar-inset"], main, div, .flex-1 {
            display: block !important;
            height: auto !important;
            min-height: 0 !important;
            max-height: none !important;
            flex: none !important;
            padding: 0 !important;
            margin: 0 !important;
            box-shadow: none !important;
            background: transparent !important;
          }

          aside, nav, header, footer, button, .print\\:hidden, [data-sidebar], [data-slot="sidebar-trigger"] {
            display: none !important;
          }

          .grid {
            display: block !important;
          }

          .card, [class*="card"] {
            box-shadow: none !important;
            border: 1px solid oklch(0.91 0.01 85) !important;
            break-inside: avoid !important;
            page-break-inside: avoid !important;
            margin-bottom: 1.25rem !important;
          }

          table {
            width: 100% !important;
          }

          tr {
            break-inside: avoid !important;
            page-break-inside: avoid !important;
          }
        }
      `}</style>
      <PageHeader
        title={po.poNumber}
        description={`Orden de compra • ${formatDate(po.createdAt)}`}
        icon={FileText}
        actions={
          <div className="flex items-center gap-2 print:hidden">
            <Button variant="outline" size="sm" onClick={() => window.print()} className="gap-2">
              <FileText className="h-4 w-4" /> Imprimir / PDF
            </Button>
            <Button variant="outline" size="sm" onClick={handleShareWhatsApp} className="gap-2 text-emerald-700 border-emerald-200 bg-emerald-50/30 hover:bg-emerald-50">
              <svg className="h-4 w-4 fill-emerald-600" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                <path d="M.057 24l1.687-6.163c-1.041-1.804-1.588-3.849-1.587-5.946C.06 5.348 5.397.01 12.008.01c3.202.001 6.212 1.246 8.477 3.514 2.266 2.268 3.507 5.28 3.505 8.484-.004 6.657-5.34 11.997-11.953 11.997-2.005-.001-3.973-.502-5.713-1.458L0 24zM6.59 19.842c1.617.959 3.01 1.458 4.887 1.458 5.48 0 9.943-4.444 9.947-9.913.002-2.65-1.02-5.14-2.88-7.006C16.68 2.516 14.19 1.49 11.54 1.49 6.06 1.49 1.597 5.936 1.594 11.405c-.001 1.83.483 3.197 1.42 4.793L2.012 21.8l5.885-1.543a9.88 9.88 0 0 0-1.307-.415z"/>
              </svg>
              Compartir WhatsApp
            </Button>
            <Link href="/dashboard/inventory/purchase-orders">
              <Button variant="ghost" size="icon" aria-label="Volver a órdenes de compra"><ChevronLeft className="h-5 w-5" /></Button>
            </Link>
          </div>
        }
      />

      <div className="grid gap-6 md:grid-cols-3">
        <Card className="md:col-span-2">
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="text-lg">Productos</CardTitle>
              <Badge variant={statusConfig.variant} className="gap-1.5 text-sm px-3 py-1">
                {statusConfig.label}
              </Badge>
            </div>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Producto</TableHead>
                  <TableHead>Unidad</TableHead>
                  <TableHead className="text-right">Cantidad</TableHead>
                  <TableHead className="text-right">Recibido</TableHead>
                  <TableHead className="text-right">Costo Unit.</TableHead>
                  <TableHead className="text-right">IVA</TableHead>
                  <TableHead className="text-right">IEPS</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item: Record<string, unknown>) => {
                  const unitLabel = formatUnitLabel(item.unit as string | null | undefined);
                  const packLabel = formatPurchasePackLabel({
                    unit: item.unit as string | null | undefined,
                    purchaseUnit: item.purchaseUnit as string | null | undefined,
                    purchaseUnitFactor: item.purchaseUnitFactor as string | number | null | undefined,
                  });
                  const presentation = typeof item.presentation === "string" && item.presentation.trim()
                    ? item.presentation.trim()
                    : null;
                  const orderedQtyNum = Number(item.orderedQuantity ?? 0);
                  const purchaseEq = formatPurchaseEquivalent(orderedQtyNum, {
                    unit: item.unit as string | null | undefined,
                    purchaseUnit: item.purchaseUnit as string | null | undefined,
                    purchaseUnitFactor: item.purchaseUnitFactor as string | number | null | undefined,
                  });
                  return (
                    <TableRow key={item.id as string}>
                      <TableCell>
                        <div className="font-medium">{item.itemName as string || item.itemId as string}</div>
                        {(packLabel || presentation) && (
                          <div className="text-xs text-muted-foreground">
                            {packLabel ? `Compra: ${packLabel}` : null}
                            {packLabel && presentation ? " · " : null}
                            {presentation}
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="text-xs font-mono">
                          {unitLabel}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        <div>{item.orderedQuantity as number} <span className="text-xs text-muted-foreground">{unitLabel}</span></div>
                        {purchaseEq && (
                          <div className="text-xs text-muted-foreground">≈ {purchaseEq}</div>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {(item.receivedQuantity as number) || 0}{" "}
                        <span className="text-xs text-muted-foreground">{unitLabel}</span>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatCurrency(item.unitCost as number)}
                        <span className="text-xs text-muted-foreground">/{unitLabel}</span>
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground text-xs">{item.taxRate !== undefined && item.taxRate !== null ? `${item.taxRate}%` : "16%"}</TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground text-xs">{item.iepsRate !== undefined && item.iepsRate !== null ? `${item.iepsRate}%` : "0%"}</TableCell>
                      <TableCell className="text-right tabular-nums font-medium">{formatCurrency(item.lineTotal as number)}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>

            <Separator className="my-4" />

            <div className="flex flex-col gap-1.5 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Subtotal</span>
                <span className="tabular-nums">{formatCurrency(po.subtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">IVA Detallado</span>
                <span className="tabular-nums">{formatCurrency(po.taxAmount)}</span>
              </div>
              {(po.iepsAmount !== undefined && po.iepsAmount !== null && (po.iepsAmount as number) > 0) && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">IEPS Detallado</span>
                  <span className="tabular-nums">{formatCurrency(po.iepsAmount as number)}</span>
                </div>
              )}
              <div className="flex justify-between font-semibold text-base pt-1.5 border-t">
                <span>Total</span>
                <span className="tabular-nums text-emerald-700">{formatCurrency(po.totalAmount)}</span>
              </div>
            </div>
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Detalles</CardTitle>
            </CardHeader>
            <CardContent className="text-sm space-y-3">
              <div>
                <span className="text-muted-foreground">Proveedor</span>
                <p className="font-medium">{po.supplierName || po.supplierId || "—"}</p>
              </div>
              <div>
                <span className="text-muted-foreground">Sucursal</span>
                <p className="font-medium">{po.branchName || po.branchId || "—"}</p>
              </div>
              <div>
                <span className="text-muted-foreground">Solicitada por</span>
                <p className="font-medium">{po.requestedBy || "—"}</p>
              </div>
              <div>
                <span className="text-muted-foreground">Tipo de Compra</span>
                {['DRAFT', 'REJECTED'].includes(po.status as string) ? (
                  <Select
                    value={(po.purchaseType as string) || "PROGRAMADA"}
                    onValueChange={(value) => {
                      updatePO.mutate(
                        { id, purchaseType: value },
                        {
                          onSuccess: () => toast.success("Tipo de compra actualizado"),
                          onError: (err) => toast.error(err instanceof Error ? err.message : "Error al actualizar"),
                        },
                      );
                    }}
                    disabled={updatePO.isPending}
                  >
                    <SelectTrigger className="mt-1 h-8 text-sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="PROGRAMADA">Programada</SelectItem>
                      <SelectItem value="STOCK">Stock / Reposición</SelectItem>
                      <SelectItem value="EMERGENCIA">Emergencia</SelectItem>
                    </SelectContent>
                  </Select>
                ) : (
                  <p className="font-medium">{PURCHASE_TYPE_LABELS[po.purchaseType as string] || (po.purchaseType as string) || "—"}</p>
                )}
              </div>
              <div>
                <span className="text-muted-foreground">Centro de Costo</span>
                {['DRAFT', 'REJECTED'].includes(po.status as string) ? (
                  <Select
                    value={(po.costCenterId as string) || undefined}
                    onValueChange={(value) => {
                      updatePO.mutate(
                        { id, costCenterId: value },
                        {
                          onSuccess: () => toast.success("Centro de costo asignado"),
                          onError: (err) => toast.error(err instanceof Error ? err.message : "Error al asignar"),
                        },
                      );
                    }}
                    disabled={updatePO.isPending}
                  >
                    <SelectTrigger className="mt-1 h-8 text-sm">
                      <SelectValue placeholder="Seleccionar partida..." />
                    </SelectTrigger>
                    <SelectContent>
                      {(ccData?.costCenters ?? []).map((cc) => (
                        <SelectItem key={cc.id} value={cc.id}>
                          {cc.code} · {cc.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <p className="font-medium">
                    {po.costCenterCode ? `${po.costCenterCode} · ${po.costCenterName}` : "—"}
                  </p>
                )}
              </div>
              {po.dateRequired && (
                <div>
                  <span className="text-muted-foreground">Fecha Requerida</span>
                  <p className="font-medium">{formatDate(po.dateRequired)}</p>
                </div>
              )}
              {po.expectedDeliveryDate && (
                <div>
                  <span className="text-muted-foreground">Entrega Esperada</span>
                  <p className="font-medium">{formatDate(po.expectedDeliveryDate)}</p>
                </div>
              )}
              {po.sentAt && (
                <div>
                  <span className="text-muted-foreground">Enviada</span>
                  <p className="font-medium">{formatDate(po.sentAt)}</p>
                </div>
              )}
              {po.notes && (
                <div>
                  <span className="text-muted-foreground">Notas</span>
                  <p className="text-sm">{po.notes}</p>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Facturas recibidas</CardTitle>
            </CardHeader>
            <CardContent className="text-sm">
              {relatedInvoices.length === 0 ? (
                <p className="text-muted-foreground">Aún no llega ningún CFDI contra esta orden.</p>
              ) : (
                <ul className="divide-y">
                  {relatedInvoices.map((inv: Record<string, unknown>) => (
                    <li key={inv.id as string} className="py-2 first:pt-0 last:pb-0 flex items-start gap-2">
                      <Receipt className="h-4 w-4 text-muted-foreground shrink-0 mt-0.5" />
                      <div className="min-w-0 flex-1">
                        <p className="font-medium truncate">
                          {inv.folio ? `Folio ${inv.serie ? `${inv.serie}-${inv.folio}` : inv.folio}` : `CFDI ${(inv.uuid as string).slice(0, 8)}`}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {formatCurrency(inv.total as number)} · Emisión: {formatDate(inv.fecha as string)}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          Vence:{" "}
                          {inv.dueDate ? (
                            <span
                              className={
                                inv.paymentStatus === "PENDING" &&
                                String(inv.dueDate) < new Date().toISOString().slice(0, 10)
                                  ? "text-destructive font-medium"
                                  : "text-foreground font-medium"
                              }
                            >
                              {formatDate(`${String(inv.dueDate)}T12:00:00Z`)}
                            </span>
                          ) : (
                            <span className="text-warning-text font-medium">Sin vencimiento</span>
                          )}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {(inv.matchStatus as string) || "Sin conciliar"} ·{" "}
                          <span className={inv.paymentStatus === "PENDING" ? "text-warning-text" : ""}>
                            {INVOICE_PAYMENT_LABEL[inv.paymentStatus as string] ?? (inv.paymentStatus as string)}
                          </span>
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          {(availableActions.length > 0 || ['SENT', 'PARTIALLY_RECEIVED'].includes(po.status as string)) && (
            <Card className="print:hidden">
              <CardHeader>
                <CardTitle className="text-sm">Acciones</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
                {['SENT', 'PARTIALLY_RECEIVED'].includes(po.status as string) && (
                  <>
                    <Button
                      variant="default"
                      size="sm"
                      className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-medium"
                      onClick={handleStartReceivingWorkflow}
                      disabled={isStartingReceiving}
                    >
                      {isStartingReceiving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <PackageCheck className="h-4 w-4 mr-2" />}
                      Recibir con Workflow
                    </Button>
                    <Link href={`/dashboard/inventory/receiving?poId=${po.id}`} className="w-full mb-1">
                      <Button variant="outline" size="sm" className="w-full">
                        Registrar Recepción manual
                      </Button>
                    </Link>
                  </>
                )}
                {availableActions.map((action) => (
                  <Button
                    key={action.action}
                    variant={action.variant}
                    size="sm"
                    className="w-full"
                    onClick={() => handleAction(action.action, action.label, action.requiresReason)}
                    disabled={updatePO.isPending}
                  >
                    {action.label}
                  </Button>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      <Dialog open={!!confirmDialog} onOpenChange={(v) => !v && setConfirmDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{confirmDialog?.label}</DialogTitle>
            <DialogDescription>
              {confirmDialog?.action === 'cancel' ? 'Se cancelará la orden de compra.' : 'Se requiere un motivo para esta acción.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label>Motivo</Label>
              <Textarea
                value={reasonInput}
                onChange={(e) => setReasonInput(e.target.value)}
                placeholder="Describe el motivo..."
                className="min-h-[100px]"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDialog(null)}>Cancelar</Button>
            <Button
              variant={confirmDialog?.action === 'approve' ? 'default' : 'destructive'}
              onClick={() => confirmDialog && executeAction(confirmDialog.action, confirmDialog.label, reasonInput)}
              disabled={updatePO.isPending || !reasonInput.trim()}
            >
              {updatePO.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Confirmar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}
