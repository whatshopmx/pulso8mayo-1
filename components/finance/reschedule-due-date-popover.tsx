"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { CalendarClock, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { apiErrorMessage } from "@/lib/api/error";
import { DateInput } from "@/components/ui/date-input";

interface RescheduleDueDatePopoverProps {
  kind: "INVOICE" | "OPERATING_EXPENSE";
  entityId: string;
  currentDueDate: string | null;
  /** Cota mínima YYYY-MM-DD (fecha de emisión para CFDI, o hoy para gastos ya fechados). */
  minDate?: string | null;
  onUpdated: (newDueDate: string) => void;
  size?: "xs" | "sm";
}

function todayLocalIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function RescheduleDueDatePopover({
  kind,
  entityId,
  currentDueDate,
  minDate,
  onUpdated,
  size = "xs",
}: RescheduleDueDatePopoverProps) {
  const [open, setOpen] = useState(false);
  const [dueDate, setDueDate] = useState(currentDueDate ?? todayLocalIso());
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  const needsReason = kind === "INVOICE" && Boolean(currentDueDate);
  const effectiveMin =
    minDate ?? (kind === "OPERATING_EXPENSE" && currentDueDate ? todayLocalIso() : undefined);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      setDueDate(currentDueDate ?? todayLocalIso());
      setReason("");
    }
  };

  const handleSave = async () => {
    if (!dueDate) {
      toast.error("Selecciona una fecha de vencimiento.");
      return;
    }
    if (needsReason && reason.trim().length < 5) {
      toast.error("Indica un motivo de al menos 5 caracteres para reprogramar.");
      return;
    }

    setSaving(true);
    try {
      const endpoint =
        kind === "INVOICE"
          ? `/api/finance/invoices/${entityId}/reschedule`
          : `/api/expenses/${entityId}/reschedule`;

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          kind === "INVOICE"
            ? { dueDate, reason: reason.trim() || undefined }
            : { dueDate },
        ),
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(apiErrorMessage(json, "No se pudo actualizar la fecha de vencimiento."));
      }

      toast.success(
        currentDueDate ? "Vencimiento reprogramado" : "Vencimiento capturado",
        { description: `Nueva fecha: ${dueDate}` },
      );
      setOpen(false);
      onUpdated(dueDate);
    } catch (err) {
      toast.error("Error al guardar vencimiento", {
        description: err instanceof Error ? err.message : "Error inesperado",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant={currentDueDate ? "ghost" : "outline"}
          size="sm"
          className={
            size === "xs"
              ? `h-6 px-1.5 text-xs gap-1 w-fit ${
                  currentDueDate
                    ? "text-muted-foreground hover:text-foreground"
                    : "border-warning/50 text-warning-text hover:bg-warning/10"
                }`
              : "h-8 px-2.5 text-xs gap-1.5"
          }
          title={currentDueDate ? "Reprogramar fecha de vencimiento" : "Capturar fecha de vencimiento"}
        >
          <CalendarClock className="h-3 w-3 shrink-0" />
          <span>{currentDueDate ? "Cambiar" : "Capturar fecha"}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 space-y-3 p-3" align="start">
        <div className="space-y-1">
          <p className="text-xs font-semibold text-foreground">
            {currentDueDate ? "Reprogramar vencimiento" : "Capturar fecha de vencimiento"}
          </p>
          <p className="text-xs text-muted-foreground">
            {currentDueDate
              ? `Actual: ${currentDueDate}`
              : "Requerida para incluir esta partida en corridas de pago."}
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`reschedule-date-${entityId}`} className="text-xs">
            Fecha de vencimiento
          </Label>
          <DateInput
            id={`reschedule-date-${entityId}`}
            min={effectiveMin}
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            className="h-8 text-xs"
          />
        </div>

        {needsReason && (
          <div className="space-y-1.5">
            <Label htmlFor={`reschedule-reason-${entityId}`} className="text-xs">
              Motivo del cambio *
            </Label>
            <Input
              id={`reschedule-reason-${entityId}`}
              type="text"
              placeholder="Ej. Extensión acordada con proveedor"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="h-8 text-xs"
            />
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 text-xs"
            onClick={() => setOpen(false)}
            disabled={saving}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-7 text-xs"
            onClick={handleSave}
            disabled={saving || !dueDate || (needsReason && reason.trim().length < 5)}
          >
            {saving && <Loader2 className="h-3 w-3 mr-1 animate-spin" />}
            Guardar
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
