"use client";

import { useCallback, useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ledgerMoney, ledgerRequest, ledgerToday } from "./accounting-types";

interface EmployerTaxItem {
  id: string;
  branchId: string;
  branchName: string;
  imssRegistroPatronal: string | null;
  year: number;
  month: number;
  accountingDate: string;
  sourceDocumentRef: string;
  imssEmployerCents: number;
  rcvCents: number;
  infonavitEmployerCents: number;
  isnCents: number;
  totalCents: number;
  status: "PROVISIONED" | "PAID";
  provisionJournalId: string | null;
  paymentJournalId: string | null;
  paidAt: string | null;
  paymentReference: string | null;
}

export function AccountingEmployerTaxes({
  branches,
}: {
  branches: { id: string; name: string; code: string }[];
}) {
  const today = ledgerToday();
  const [items, setItems] = useState<EmployerTaxItem[]>([]);
  const [branchId, setBranchId] = useState(branches[0]?.id ?? "");
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const [month, setMonth] = useState(Number(today.slice(5, 7)));
  const [sourceDocumentRef, setSourceDocumentRef] = useState("");
  const [imssMxn, setImssMxn] = useState("");
  const [rcvMxn, setRcvMxn] = useState("");
  const [infonavitMxn, setInfonavitMxn] = useState("");
  const [isnMxn, setIsnMxn] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await ledgerRequest<{ items: EmployerTaxItem[] }>(
        `/api/finance/accounting/employer-taxes?year=${year}`,
      );
      setItems(res.items);
    } catch {
      // Non-blocking on initial render
    }
  }, [year]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!branchId && branches[0]?.id) setBranchId(branches[0].id);
  }, [branchId, branches]);

  const toCents = (val: string) => {
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
  };

  async function submitProvision(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await ledgerRequest<{ reason: string | null }>("/api/finance/accounting/employer-taxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId,
          year,
          month,
          sourceDocumentRef: sourceDocumentRef.trim(),
          imssEmployerCents: toCents(imssMxn),
          rcvCents: toCents(rcvMxn),
          infonavitEmployerCents: toCents(infonavitMxn),
          isnCents: toCents(isnMxn),
        }),
      });
      setSourceDocumentRef("");
      setImssMxn("");
      setRcvMxn("");
      setInfonavitMxn("");
      setIsnMxn("");
      setNotice(
        res.reason
          ? `Provisión guardada pendiente de contabilización: ${res.reason}`
          : "Provisión de carga patronal contabilizada.",
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo registrar la provisión.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-lg border bg-card p-4 space-y-4">
      <div className="flex items-center gap-2">
        <ShieldCheck className="h-4 w-4 text-primary" />
        <div>
          <h3 className="text-sm font-semibold">Carga social patronal documentada (SUA / IDSE / ISN)</h3>
          <p className="text-xs text-muted-foreground">
            Registra únicamente importes documentados de liquidación SUA e ISN estatal por sucursal (sin estimaciones).
          </p>
        </div>
      </div>

      <form onSubmit={submitProvision} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
        <label className="grid gap-1">
          Sucursal
          <select
            value={branchId}
            onChange={e => setBranchId(e.target.value)}
            required
            className="h-9 rounded-md border border-input bg-background px-2.5 text-sm"
          >
            {branches.map(b => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          Año / Mes
          <div className="flex gap-1.5">
            <Input type="number" min={2000} max={2100} value={year} onChange={e => setYear(Number(e.target.value))} className="h-9 w-24" />
            <Input type="number" min={1} max={12} value={month} onChange={e => setMonth(Number(e.target.value))} className="h-9 w-20" />
          </div>
        </label>
        <label className="grid gap-1 sm:col-span-2">
          Referencia SUA / IDSE / Declaración ISN
          <Input
            value={sourceDocumentRef}
            onChange={e => setSourceDocumentRef(e.target.value)}
            placeholder="Ej. SUA-2026-03-REG123"
            minLength={3}
            maxLength={160}
            required
            className="h-9"
          />
        </label>
        <label className="grid gap-1">
          IMSS patronal (MXN)
          <Input type="number" step="0.01" min="0" value={imssMxn} onChange={e => setImssMxn(e.target.value)} placeholder="0.00" className="h-9" />
        </label>
        <label className="grid gap-1">
          RCV (MXN)
          <Input type="number" step="0.01" min="0" value={rcvMxn} onChange={e => setRcvMxn(e.target.value)} placeholder="0.00" className="h-9" />
        </label>
        <label className="grid gap-1">
          INFONAVIT 5% (MXN)
          <Input type="number" step="0.01" min="0" value={infonavitMxn} onChange={e => setInfonavitMxn(e.target.value)} placeholder="0.00" className="h-9" />
        </label>
        <label className="grid gap-1">
          ISN estatal (MXN)
          <Input type="number" step="0.01" min="0" value={isnMxn} onChange={e => setIsnMxn(e.target.value)} placeholder="0.00" className="h-9" />
        </label>
        <div className="sm:col-span-2 lg:col-span-4 flex items-center justify-between gap-3">
          {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : notice ? <p role="status" className="text-xs text-muted-foreground">{notice}</p> : <span />}
          <Button type="submit" size="sm" disabled={busy || !branchId || sourceDocumentRef.trim().length < 3}>
            {busy ? "Registrando…" : "Registrar provisión patronal"}
          </Button>
        </div>
      </form>

      {items.length > 0 && (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-xs">
            <thead className="bg-muted/40 text-left text-muted-foreground">
              <tr>
                <th className="p-2">Periodo</th>
                <th className="p-2">Sucursal / Reg. Patronal</th>
                <th className="p-2">Documento</th>
                <th className="p-2 text-right">IMSS+RCV</th>
                <th className="p-2 text-right">INFONAVIT</th>
                <th className="p-2 text-right">ISN</th>
                <th className="p-2 text-right">Total</th>
                <th className="p-2">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {items.map(item => (
                <tr key={item.id}>
                  <td className="p-2 font-mono">{item.year}-{String(item.month).padStart(2, "0")}</td>
                  <td className="p-2">
                    {item.branchName}
                    {item.imssRegistroPatronal ? ` · ${item.imssRegistroPatronal}` : ""}
                  </td>
                  <td className="p-2 font-mono">{item.sourceDocumentRef}</td>
                  <td className="p-2 text-right tabular-nums">{ledgerMoney(item.imssEmployerCents + item.rcvCents)}</td>
                  <td className="p-2 text-right tabular-nums">{ledgerMoney(item.infonavitEmployerCents)}</td>
                  <td className="p-2 text-right tabular-nums">{ledgerMoney(item.isnCents)}</td>
                  <td className="p-2 text-right font-medium tabular-nums">{ledgerMoney(item.totalCents)}</td>
                  <td className="p-2">{item.status === "PAID" ? "Pagado" : item.provisionJournalId ? "Provisionado" : "Pendiente"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
