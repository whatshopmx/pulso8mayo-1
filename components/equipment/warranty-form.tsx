"use client";

import { useRef, useState } from "react";
import { v4 as uuidv4 } from "uuid";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DateInput } from "@/components/ui/date-input";
import { apiErrorMessage } from "@/lib/api/error";
import { warrantyInputSchema } from "@/lib/equipment/warranty";

export function WarrantyForm({ equipmentId, onSuccess }: { equipmentId: string; onSuccess: () => void }) {
  const [requestKey] = useState(() => uuidv4());
  const submitting = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [values, setValues] = useState({ provider: "", warrantyNumber: "", providerContact: "", warrantyType: "MANUFACTURER",
    startDate: "", endDate: "", coverageDescription: "", warrantyDocumentUrl: "", purchaseReceiptUrl: "", alertDaysBefore: "30", maxClaims: "" });
  const update = (key: keyof typeof values, value: string) => setValues(current => ({ ...current, [key]: value }));

  return <form className="space-y-4" onSubmit={async event => {
    event.preventDefault(); if (submitting.current) return;
    const result = warrantyInputSchema.safeParse({ ...values, alertDaysBefore: Number(values.alertDaysBefore), maxClaims: values.maxClaims ? Number(values.maxClaims) : undefined });
    if (!result.success) { setError(result.error.issues[0]?.message || "Revisa los datos de la garantía."); return; }
    submitting.current = true; setSaving(true); setError(null);
    try {
      const response = await fetch(`/api/equipment/${encodeURIComponent(equipmentId)}/warranty`, {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": requestKey }, body: JSON.stringify(result.data),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(apiErrorMessage(body, "No se pudo registrar la garantía."));
      if (typeof body?.data?.id !== "string") throw new Error("No se pudo confirmar el registro. Vuelve a intentarlo o recarga el expediente.");
      onSuccess();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo registrar la garantía."); }
    finally { submitting.current = false; setSaving(false); }
  }}>
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      {([
        ["provider", "Proveedor de la garantía"], ["warrantyNumber", "Número de garantía"], ["providerContact", "Contacto de la garantía"],
      ] as const).map(([key, label]) => <div key={key} className="space-y-2"><Label htmlFor={`warranty-${key}`}>{label}</Label>
        <Input id={`warranty-${key}`} required={key === "provider"} value={values[key]} onChange={event => update(key, event.target.value)} /></div>)}
      <div className="space-y-2"><Label htmlFor="warranty-type">Tipo de garantía</Label><select id="warranty-type" className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={values.warrantyType} onChange={event => update("warrantyType", event.target.value)}>
        <option value="MANUFACTURER">Fabricante</option><option value="EXTENDED">Extendida</option><option value="THIRD_PARTY">Tercero</option>
      </select></div>
      <div className="space-y-2"><Label htmlFor="warranty-start">Inicio de la garantía</Label><DateInput id="warranty-start" required value={values.startDate} onValueChange={value => update("startDate", value)} /></div>
      <div className="space-y-2"><Label htmlFor="warranty-end">Vencimiento de la garantía</Label><DateInput id="warranty-end" required value={values.endDate} onValueChange={value => update("endDate", value)} /></div>
      <div className="space-y-2"><Label htmlFor="warranty-days">Avisar días antes</Label><Input id="warranty-days" type="number" min="0" max="3650" step="1" required value={values.alertDaysBefore} onChange={event => update("alertDaysBefore", event.target.value)} /></div>
      <div className="space-y-2"><Label htmlFor="warranty-claims">Máximo de reclamaciones (opcional)</Label><Input id="warranty-claims" type="number" min="1" max="2147483647" step="1" value={values.maxClaims} onChange={event => update("maxClaims", event.target.value)} /></div>
    </div>
    <div className="space-y-2"><Label htmlFor="warranty-coverage">Cobertura</Label><Textarea id="warranty-coverage" value={values.coverageDescription} onChange={event => update("coverageDescription", event.target.value)} /></div>
    {([["warrantyDocumentUrl", "Documento de garantía (URL o ruta)"], ["purchaseReceiptUrl", "Comprobante de compra (URL o ruta)"]] as const).map(([key, label]) => <div key={key} className="space-y-2">
      <Label htmlFor={`warranty-${key}`}>{label}</Label><Input id={`warranty-${key}`} value={values[key]} onChange={event => update(key, event.target.value)} />
    </div>)}
    <p className="text-sm text-muted-foreground">La garantía es válida hasta el día de vencimiento. Cero días solicita el aviso ese mismo día.</p>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <Button type="submit" disabled={saving}>{saving ? "Guardando…" : "Guardar garantía"}</Button>
  </form>;
}
