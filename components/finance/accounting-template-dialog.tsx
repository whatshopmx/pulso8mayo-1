"use client";

import { useState } from "react";
import { BookTemplate, CheckCircle2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DateInput } from "@/components/ui/date-input";
import { ledgerRequest, ledgerToday } from "./accounting-types";
import type { ApplyTemplateResponse } from "@/lib/services/accounting/template-service";

interface OverrideDraft {
  name: string;
  satGroupCode: string;
}

export function AccountingTemplateDialog({
  existingCount,
  onApplied,
}: {
  existingCount: number;
  onApplied: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<ApplyTemplateResponse | null>(null);
  const [applyRules, setApplyRules] = useState(true);
  const [effectiveFrom, setEffectiveFrom] = useState(ledgerToday());
  const [excludedCodes, setExcludedCodes] = useState<Set<string>>(new Set());
  const [overrides, setOverrides] = useState<Record<string, OverrideDraft>>({});

  async function loadPreview(nextApplyRules = applyRules, nextEffectiveFrom = effectiveFrom) {
    setLoading(true);
    setError("");
    try {
      const res = await ledgerRequest<ApplyTemplateResponse>("/api/finance/accounting/templates/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dryRun: true,
          mode: existingCount === 0 ? "EMPTY_ONLY" : "MERGE",
          applyRules: nextApplyRules,
          effectiveFrom: nextEffectiveFrom,
          validFrom: nextEffectiveFrom,
          excludedAccountCodes: [...excludedCodes],
          accountOverrides: Object.entries(overrides).map(([code, ov]) => ({
            code,
            name: ov.name.trim() || undefined,
            satGroupCode: ov.satGroupCode.trim() || null,
          })),
        }),
      });
      setPreview(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo cargar la vista previa de la plantilla.");
    } finally {
      setLoading(false);
    }
  }

  function handleOpen() {
    setOpen(true);
    setExcludedCodes(new Set());
    setOverrides({});
    void loadPreview(applyRules, effectiveFrom);
  }

  function toggleAccount(code: string) {
    setExcludedCodes(prev => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  }

  async function confirmApply() {
    setApplying(true);
    setError("");
    try {
      const res = await ledgerRequest<ApplyTemplateResponse>("/api/finance/accounting/templates/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dryRun: false,
          mode: existingCount === 0 ? "EMPTY_ONLY" : "MERGE",
          applyRules,
          effectiveFrom,
          validFrom: effectiveFrom,
          excludedAccountCodes: [...excludedCodes],
          accountOverrides: Object.entries(overrides)
            .filter(([, ov]) => ov.name.trim().length > 0 || ov.satGroupCode.trim().length > 0)
            .map(([code, ov]) => ({
              code,
              ...(ov.name.trim() ? { name: ov.name.trim() } : {}),
              ...(ov.satGroupCode.trim() ? { satGroupCode: ov.satGroupCode.trim() } : {}),
            })),
        }),
      });
      setOpen(false);
      onApplied(
        `Plantilla HORECA México aplicada: ${res.applied.accountsCreated} cuenta(s) y ${res.applied.rulesCreated} regla(s) creadas.`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo aplicar la plantilla contable.");
    } finally {
      setApplying(false);
    }
  }

  const plannedCreateCount = preview
    ? preview.accounts.filter(a => a.status !== "SKIP_EXISTING" && !excludedCodes.has(a.code)).length
    : 0;

  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={handleOpen}>
        <BookTemplate className="mr-1.5 h-4 w-4" />
        Cargar plantilla HORECA México (NIF + SAT)
      </Button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="template-dialog-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-lg border bg-background">
            <div className="flex items-start justify-between gap-3 border-b px-5 py-4">
              <div>
                <h2 id="template-dialog-title" className="text-lg font-semibold">
                  Plantilla HORECA México (NIF + SAT Anexo 24)
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  Previsualiza y ajusta cuentas antes de confirmar.{" "}
                  {existingCount > 0
                    ? `Modo combinar: tus ${existingCount} cuenta(s) existentes nunca se sobrescriben.`
                    : "Se creará el catálogo base completo con códigos agrupadores SAT y roles de flujo."}
                </p>
              </div>
              <Button type="button" variant="ghost" size="icon" onClick={() => setOpen(false)} aria-label="Cerrar">
                <X className="h-4 w-4" />
              </Button>
            </div>

            <div className="flex flex-wrap items-end gap-4 border-b bg-muted/30 px-5 py-3 text-sm">
              <label className="grid gap-1 text-xs text-muted-foreground">
                Vigente desde
                <DateInput
                  value={effectiveFrom}
                  disabled={applying}
                  onChange={e => setEffectiveFrom(e.target.value)}
                  className="h-9 rounded-md border border-input bg-background px-2.5 text-sm text-foreground"
                />
              </label>
              <label className="flex items-center gap-2 pb-1.5 text-sm">
                <input
                  type="checkbox"
                  checked={applyRules}
                  disabled={applying}
                  onChange={e => {
                    const checked = e.target.checked;
                    setApplyRules(checked);
                    void loadPreview(checked, effectiveFrom);
                  }}
                />
                Crear también las 17 reglas contables sugeridas (solo las faltantes)
              </label>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {error && (
                <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
                  {error}
                </p>
              )}

              {loading && <p className="text-sm text-muted-foreground">Generando vista previa del catálogo…</p>}

              {preview && !loading && (
                <>
                  <div className="grid gap-2 sm:grid-cols-4 text-xs">
                    <div className="rounded-md border bg-card p-2.5">
                      <p className="text-muted-foreground">Cuentas a crear</p>
                      <p className="text-base font-semibold tabular-nums">{plannedCreateCount}</p>
                    </div>
                    <div className="rounded-md border bg-card p-2.5">
                      <p className="text-muted-foreground">Cuentas ya existentes</p>
                      <p className="text-base font-semibold tabular-nums">{preview.summary.accountsSkippedExisting}</p>
                    </div>
                    <div className="rounded-md border bg-card p-2.5">
                      <p className="text-muted-foreground">Reglas a crear</p>
                      <p className="text-base font-semibold tabular-nums">{applyRules ? preview.summary.rulesToCreate : 0}</p>
                    </div>
                    <div className="rounded-md border bg-card p-2.5">
                      <p className="text-muted-foreground">Reglas ya configuradas</p>
                      <p className="text-base font-semibold tabular-nums">{preview.summary.rulesSkippedExisting}</p>
                    </div>
                  </div>

                  <div className="overflow-x-auto rounded-md border">
                    <table className="w-full text-xs">
                      <thead className="bg-muted/50 text-left">
                        <tr>
                          <th className="p-2">Incluir</th>
                          <th className="p-2">Código</th>
                          <th className="p-2">Nombre (editable)</th>
                          <th className="p-2">SAT</th>
                          <th className="p-2">Flujo</th>
                          <th className="p-2">Estado</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {preview.accounts.map(acc => {
                          const existing = acc.status === "SKIP_EXISTING";
                          const excluded = excludedCodes.has(acc.code);
                          const draft = overrides[acc.code];
                          return (
                            <tr key={acc.code} className={existing || excluded ? "opacity-55" : ""}>
                              <td className="p-2">
                                <input
                                  type="checkbox"
                                  disabled={existing || applying}
                                  checked={!existing && !excluded}
                                  onChange={() => toggleAccount(acc.code)}
                                  aria-label={`Incluir cuenta ${acc.code}`}
                                />
                              </td>
                              <td className="p-2 font-mono">{acc.code}</td>
                              <td className="p-2">
                                {existing ? (
                                  <span>{acc.name}</span>
                                ) : (
                                  <Input
                                    value={draft?.name ?? acc.name}
                                    disabled={excluded || applying}
                                    maxLength={160}
                                    onChange={e =>
                                      setOverrides(prev => ({
                                        ...prev,
                                        [acc.code]: {
                                          name: e.target.value,
                                          satGroupCode: prev[acc.code]?.satGroupCode ?? acc.satGroupCode,
                                        },
                                      }))
                                    }
                                    className="h-7 text-xs"
                                  />
                                )}
                              </td>
                              <td className="p-2">
                                {existing ? (
                                  <span className="font-mono">{acc.satGroupCode}</span>
                                ) : (
                                  <Input
                                    value={draft?.satGroupCode ?? acc.satGroupCode}
                                    disabled={excluded || applying}
                                    maxLength={6}
                                    onChange={e =>
                                      setOverrides(prev => ({
                                        ...prev,
                                        [acc.code]: {
                                          name: prev[acc.code]?.name ?? acc.name,
                                          satGroupCode: e.target.value,
                                        },
                                      }))
                                    }
                                    className="h-7 w-20 font-mono text-xs"
                                  />
                                )}
                              </td>
                              <td className="p-2 text-muted-foreground">{acc.cashFlowRole}</td>
                              <td className="p-2">
                                {existing ? "Ya existe" : excluded ? "Omitida" : acc.postable ? "Nueva (movimiento)" : "Nueva (agrupadora)"}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t px-5 py-3">
              <p className="text-xs text-muted-foreground">
                Ningún cambio se guarda hasta confirmar. Las pólizas ya publicadas no se alteran.
              </p>
              <div className="flex items-center gap-2">
                <Button type="button" variant="outline" size="sm" disabled={applying} onClick={() => setOpen(false)}>
                  Cancelar
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={loading || applying || (!plannedCreateCount && (!applyRules || !preview?.summary.rulesToCreate))}
                  onClick={() => void confirmApply()}
                >
                  <CheckCircle2 className="mr-1.5 h-4 w-4" />
                  {applying ? "Aplicando plantilla…" : "Confirmar e importar"}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
