"use client";

import { useState } from "react";
import { CalendarCheck2, CheckCircle2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ledgerMoney, ledgerRequest, ledgerToday } from "./accounting-types";

interface AnnualCloseResult {
  alreadyClosed: boolean;
  dryRun: boolean;
  year: number;
  closingDate: string;
  netIncomeCents: number;
  lineCount: number;
  journal?: { id: string; number: number | null } | null;
}

export function AnnualCloseDialog({
  equityAccounts,
  onClosed,
}: {
  equityAccounts: { id: string; code: string; name: string }[];
  onClosed?: () => void;
}) {
  const today = ledgerToday();
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(Number(today.slice(0, 4)) - 1);
  const [retainedEarningsAccountId, setRetainedEarningsAccountId] = useState(equityAccounts[0]?.id ?? "");
  const [preview, setPreview] = useState<AnnualCloseResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function runClose(dryRun: boolean) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await ledgerRequest<AnnualCloseResult>("/api/finance/accounting/annual-close", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ year, retainedEarningsAccountId, dryRun }),
      });
      if (dryRun) {
        setPreview(res);
      } else {
        setPreview(res);
        setNotice(
          res.alreadyClosed
            ? `El ejercicio ${year} ya tenía póliza de cierre anual publicada.`
            : `Cierre anual ${year} publicado (póliza #${res.journal?.number ?? "N/A"}).`,
        );
        onClosed?.();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo ejecutar el cierre anual.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
        <CalendarCheck2 className="mr-1.5 h-4 w-4" />
        Cierre anual
      </Button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="annual-close-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-lg rounded-lg border bg-background p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 id="annual-close-title" className="text-base font-semibold">
                  Asistente de Cierre Anual (NIF)
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  Requiere los 12 meses del ejercicio cerrados. Salda todas las cuentas de Ingresos y Gastos al 31 de diciembre contra Capital Contable.
                </p>
              </div>
              <Button type="button" variant="ghost" size="icon" onClick={() => setOpen(false)} aria-label="Cerrar">
                <X className="h-4 w-4" />
              </Button>
            </div>

            <div className="grid gap-3 text-sm">
              <label className="grid gap-1 text-xs text-muted-foreground">
                Ejercicio fiscal (año)
                <Input
                  type="number"
                  min={2000}
                  max={2100}
                  value={year}
                  disabled={busy}
                  onChange={e => {
                    setYear(Number(e.target.value));
                    setPreview(null);
                  }}
                />
              </label>
              <label className="grid gap-1 text-xs text-muted-foreground">
                Cuenta de Capital (Resultado del ejercicio / Utilidades acumuladas)
                <select
                  value={retainedEarningsAccountId}
                  disabled={busy}
                  onChange={e => {
                    setRetainedEarningsAccountId(e.target.value);
                    setPreview(null);
                  }}
                  className="h-9 rounded-md border border-input bg-background px-2.5 text-sm text-foreground"
                >
                  <option value="">Selecciona cuenta de Capital (EQUITY)</option>
                  {equityAccounts.map(acc => (
                    <option key={acc.id} value={acc.id}>
                      {acc.code} · {acc.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {error && (
              <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
                {error}
              </p>
            )}
            {notice && (
              <p role="status" className="rounded-md border bg-muted/40 p-3 text-xs text-foreground">
                {notice}
              </p>
            )}

            {preview && !preview.alreadyClosed && (
              <div className="rounded-md border bg-muted/30 p-3 text-xs space-y-1">
                <p className="font-medium">
                  Vista previa cierre {preview.year} ({preview.closingDate})
                </p>
                <p>Líneas de cancelación: <span className="font-semibold tabular-nums">{preview.lineCount}</span></p>
                <p>
                  Resultado neto a trasladar a Capital:{" "}
                  <span className="font-semibold tabular-nums">{ledgerMoney(preview.netIncomeCents)}</span>
                </p>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setOpen(false)}>
                Cerrar
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy || !retainedEarningsAccountId}
                onClick={() => void runClose(true)}
              >
                Previsualizar
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={busy || !retainedEarningsAccountId || !preview || preview.alreadyClosed}
                onClick={() => void runClose(false)}
              >
                <CheckCircle2 className="mr-1.5 h-4 w-4" />
                Publicar cierre anual
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
