"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";
import { toast } from "sonner";

interface ApproveAdjustmentsProps {
  instanceId: string;
  adjustmentsStatus: "PENDING" | "APPLIED" | "NONE";
  totalAdjustments: number;
  canApprove?: boolean;
  /** INV-03: versión y huella revisadas que la persona aprueba. */
  countVersion?: number;
  reviewFingerprint?: string | null;
  /** INV-03: quien contó no puede aprobar su propio conteo. */
  isCounter?: boolean;
}

export function ApproveAdjustments({
  instanceId,
  adjustmentsStatus,
  totalAdjustments,
  canApprove = true,
  countVersion,
  reviewFingerprint,
  isCounter = false,
}: ApproveAdjustmentsProps) {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [reason, setReason] = useState("");

  if (adjustmentsStatus === "NONE" || totalAdjustments === 0) {
    return (
      <Card className="border-success/30 bg-success/10">
        <CardContent className="py-4 flex items-center gap-3">
          <CheckCircle2 className="h-5 w-5 text-success shrink-0" />
          <p className="text-sm font-medium text-foreground">
            El conteo no generó diferencias. No hay ajustes por aplicar.
          </p>
        </CardContent>
      </Card>
    );
  }

  if (adjustmentsStatus === "APPLIED") {
    return (
      <Card className="border-success/30 bg-success/10">
        <CardContent className="py-4 flex items-center gap-3">
          <CheckCircle2 className="h-5 w-5 text-success shrink-0" />
          <p className="text-sm font-medium text-foreground">
            Los {totalAdjustments} ajustes de este conteo ya fueron aplicados al inventario.
          </p>
        </CardContent>
      </Card>
    );
  }

  async function handleApprove() {
    try {
      setSubmitting(true);
      const res = await fetch(`/api/inventory/stock-count/${instanceId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "applyAdjustments",
          ...(countVersion ? { expectedVersion: countVersion } : {}),
          ...(reviewFingerprint ? { expectedFingerprint: reviewFingerprint } : {}),
          ...(reason.trim() ? { reason: reason.trim() } : {}),
        }),
      });

      if (!res.ok) {
        const error = await res.json().catch(() => ({}));
        if (res.status === 409) {
          // El conteo cambió o quedó obsoleto: recargar para revisar la versión vigente.
          router.refresh();
        }
        throw new Error(error.error || "Error al aplicar ajustes");
      }

      toast.success("Ajustes aplicados", {
        description: `Se aplicaron ${totalAdjustments} ajustes al inventario.`,
        action: {
          label: "Ver movimientos",
          onClick: () => router.push("/dashboard/inventory/movements"),
        },
      });
      router.refresh();
    } catch (error) {
      console.error("Error applying adjustments:", error);
      toast.error("No se aplicaron los ajustes", {
        description:
          error instanceof Error ? error.message : "No se aplicaron los ajustes. Intenta de nuevo.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Card className="border-warning/30 bg-warning/10">
      <CardContent className="py-4 flex flex-col sm:flex-row sm:items-center gap-4">
        <div className="flex items-start gap-3 flex-1">
          <AlertTriangle className="h-5 w-5 text-warning shrink-0 mt-0.5" />
          <div className="text-sm text-foreground">
            <p className="font-semibold">
              {totalAdjustments} {totalAdjustments === 1 ? "ajuste pendiente" : "ajustes pendientes"} de aprobación
            </p>
            <p className="mt-1 text-muted-foreground">
              El inventario todavía no se modifica. Revisa las varianzas abajo y aprueba
              para actualizar el stock del sistema.
            </p>
            {countVersion ? (
              <p className="mt-1 text-xs text-muted-foreground">Versión revisada: v{countVersion}</p>
            ) : null}
            {canApprove && !isCounter ? (
              <div className="mt-3 space-y-1">
                <Label htmlFor={`approve-reason-${instanceId}`} className="text-xs">
                  Motivo de aprobación (opcional)
                </Label>
                <Textarea
                  id={`approve-reason-${instanceId}`}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={500}
                  rows={2}
                  placeholder="Ej. Diferencias verificadas en piso con el encargado de almacén"
                  disabled={submitting}
                />
              </div>
            ) : null}
          </div>
        </div>
        {canApprove && !isCounter ? <Button
          onClick={handleApprove}
          disabled={submitting}
          className="shrink-0 min-h-[44px]"
        >
          {submitting ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Aplicando...
            </>
          ) : (
            `Aprobar y aplicar ${totalAdjustments} ${totalAdjustments === 1 ? "ajuste" : "ajustes"}`
          )}
        </Button> : <p className="text-sm text-muted-foreground">{isCounter && canApprove
          ? "Realizaste este conteo: otra persona supervisora debe revisarlo y aprobarlo."
          : "Pendiente de revisión por una persona supervisora."}</p>}
      </CardContent>
    </Card>
  );
}
