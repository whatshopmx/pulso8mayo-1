"use client";

import { useCallback, useEffect, useState } from "react";
import { Building2, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DateInput } from "@/components/ui/date-input";
import { ledgerMoney, ledgerRequest, ledgerToday } from "./accounting-types";

interface FixedAssetRow {
  id: string;
  branchId: string;
  branchName: string;
  name: string;
  category: "KITCHEN_EQUIPMENT" | "FURNITURE" | "LEASEHOLD_IMPROVEMENTS" | "POS_IT";
  acquisitionDate: string;
  acquisitionCostCents: number;
  usefulLifeMonths: number;
  monthlyDepreciationCents: number;
  accumulatedDepreciationCents: number;
  netBookValueCents: number;
  active: boolean;
}

const CATEGORY_LABELS: Record<FixedAssetRow["category"], string> = {
  KITCHEN_EQUIPMENT: "Equipo de cocina",
  FURNITURE: "Mobiliario",
  LEASEHOLD_IMPROVEMENTS: "Mejoras a locales",
  POS_IT: "Cómputo y POS",
};

export function AccountingFixedAssets({
  branches,
  accounts,
}: {
  branches: { id: string; name: string; code: string }[];
  accounts: { id: string; code: string; name: string; kind: string; active: boolean; postable: boolean }[];
}) {
  const today = ledgerToday();
  const [items, setItems] = useState<FixedAssetRow[]>([]);
  const [branchId, setBranchId] = useState(branches[0]?.id ?? "");
  const [name, setName] = useState("");
  const [category, setCategory] = useState<FixedAssetRow["category"]>("KITCHEN_EQUIPMENT");
  const [acquisitionDate, setAcquisitionDate] = useState(today);
  const [costMxn, setCostMxn] = useState("");
  const [usefulLifeMonths, setUsefulLifeMonths] = useState("120");
  const [assetAccountId, setAssetAccountId] = useState("");
  const [accumulatedDepAccountId, setAccumulatedDepAccountId] = useState("");
  const [expenseAccountId, setExpenseAccountId] = useState("");
  const [depYear, setDepYear] = useState(Number(today.slice(0, 4)));
  const [depMonth, setDepMonth] = useState(Number(today.slice(5, 7)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const assetAccounts = accounts.filter(a => a.active && a.postable && a.kind === "ASSET");
  const expenseAccounts = accounts.filter(a => a.active && a.postable && a.kind === "EXPENSE");

  const load = useCallback(async () => {
    try {
      const res = await ledgerRequest<{ items: FixedAssetRow[] }>("/api/finance/accounting/fixed-assets");
      setItems(res.items);
    } catch {
      // Non-blocking
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!branchId && branches[0]?.id) setBranchId(branches[0].id);
  }, [branchId, branches]);

  async function createAsset(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const costCents = Math.round(Number(costMxn) * 100);
      await ledgerRequest("/api/finance/accounting/fixed-assets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId,
          name: name.trim(),
          category,
          acquisitionDate,
          acquisitionCostCents: costCents,
          usefulLifeMonths: Number(usefulLifeMonths),
          assetAccountId,
          accumulatedDepAccountId,
          expenseAccountId,
        }),
      });
      setName("");
      setCostMxn("");
      setNotice("Activo fijo registrado para depreciación mensual.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo registrar el activo fijo.");
    } finally {
      setBusy(false);
    }
  }

  async function runMonthlyDepreciation(mode: "DRAFT" | "POSTED") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await ledgerRequest<{
        period: string;
        journals: { journalId: string; assetCount: number; totalCents: number }[];
        skippedAlreadyGenerated: number;
      }>("/api/finance/accounting/fixed-assets/depreciate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ year: depYear, month: depMonth, mode }),
      });
      setNotice(
        res.journals.length > 0
          ? `Depreciación ${res.period}: ${res.journals.length} póliza(s) generada(s) en estado ${mode}.`
          : `Sin activos pendientes de depreciar para ${res.period} (${res.skippedAlreadyGenerated} ya generados).`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo generar la depreciación mensual.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-lg border bg-card p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Building2 className="h-4 w-4 text-primary" />
          <div>
            <h3 className="text-sm font-semibold">Activos fijos y depreciación mensual</h3>
            <p className="text-xs text-muted-foreground">
              Genera pólizas sin duplicados por sucursal y mes sin exceder el costo de adquisición.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Input type="number" min={2000} max={2100} value={depYear} onChange={e => setDepYear(Number(e.target.value))} className="h-8 w-20" />
          <Input type="number" min={1} max={12} value={depMonth} onChange={e => setDepMonth(Number(e.target.value))} className="h-8 w-16" />
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void runMonthlyDepreciation("DRAFT")}>
            <Play className="mr-1 h-3.5 w-3.5" />
            Generar borrador
          </Button>
          <Button type="button" size="sm" disabled={busy} onClick={() => void runMonthlyDepreciation("POSTED")}>
            Publicar mes
          </Button>
        </div>
      </div>

      <form onSubmit={createAsset} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
        <label className="grid gap-1">
          Sucursal
          <select value={branchId} onChange={e => setBranchId(e.target.value)} required className="h-9 rounded-md border border-input bg-background px-2 text-sm">
            {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
        <label className="grid gap-1">
          Nombre del activo
          <Input value={name} onChange={e => setName(e.target.value)} required minLength={2} maxLength={160} placeholder="Ej. Horno Rational 10 charolas" className="h-9" />
        </label>
        <label className="grid gap-1">
          Categoría
          <select value={category} onChange={e => setCategory(e.target.value as FixedAssetRow["category"])} className="h-9 rounded-md border border-input bg-background px-2 text-sm">
            {Object.entries(CATEGORY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="grid gap-1">
          Fecha de adquisición
          <DateInput value={acquisitionDate} onChange={e => setAcquisitionDate(e.target.value)} required className="h-9 rounded-md border border-input bg-background px-2 text-sm" />
        </label>
        <label className="grid gap-1">
          Costo adquisición (MXN)
          <Input type="number" step="0.01" min="0.01" value={costMxn} onChange={e => setCostMxn(e.target.value)} required className="h-9" />
        </label>
        <label className="grid gap-1">
          Vida útil (meses)
          <Input type="number" min={1} max={600} value={usefulLifeMonths} onChange={e => setUsefulLifeMonths(e.target.value)} required className="h-9" />
        </label>
        <label className="grid gap-1">
          Cuenta de activo fijo
          <select value={assetAccountId} onChange={e => setAssetAccountId(e.target.value)} required className="h-9 rounded-md border border-input bg-background px-2 text-xs">
            <option value="">Selecciona cuenta</option>
            {assetAccounts.map(a => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
          </select>
        </label>
        <label className="grid gap-1">
          Cuenta depreciación acumulada
          <select value={accumulatedDepAccountId} onChange={e => setAccumulatedDepAccountId(e.target.value)} required className="h-9 rounded-md border border-input bg-background px-2 text-xs">
            <option value="">Selecciona cuenta</option>
            {assetAccounts.map(a => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
          </select>
        </label>
        <label className="grid gap-1 sm:col-span-2">
          Cuenta gasto de depreciación
          <select value={expenseAccountId} onChange={e => setExpenseAccountId(e.target.value)} required className="h-9 rounded-md border border-input bg-background px-2 text-xs">
            <option value="">Selecciona cuenta</option>
            {expenseAccounts.map(a => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
          </select>
        </label>
        <div className="sm:col-span-2 flex items-end justify-end">
          <Button type="submit" variant="outline" size="sm" disabled={busy}>
            {busy ? "Guardando…" : "Registrar activo fijo"}
          </Button>
        </div>
      </form>

      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {notice && <p role="status" className="text-xs text-muted-foreground">{notice}</p>}

      {items.length > 0 && (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-xs">
            <thead className="bg-muted/40 text-left text-muted-foreground">
              <tr>
                <th className="p-2">Sucursal</th>
                <th className="p-2">Activo</th>
                <th className="p-2">Categoría</th>
                <th className="p-2 text-right">Costo</th>
                <th className="p-2 text-right">Dep. mensual</th>
                <th className="p-2 text-right">Acumulada</th>
                <th className="p-2 text-right">Valor neto</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {items.map(a => (
                <tr key={a.id}>
                  <td className="p-2">{a.branchName}</td>
                  <td className="p-2 font-medium">{a.name}</td>
                  <td className="p-2 text-muted-foreground">{CATEGORY_LABELS[a.category]}</td>
                  <td className="p-2 text-right tabular-nums">{ledgerMoney(a.acquisitionCostCents)}</td>
                  <td className="p-2 text-right tabular-nums">{ledgerMoney(a.monthlyDepreciationCents)}</td>
                  <td className="p-2 text-right tabular-nums">{ledgerMoney(a.accumulatedDepreciationCents)}</td>
                  <td className="p-2 text-right font-medium tabular-nums">{ledgerMoney(a.netBookValueCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
