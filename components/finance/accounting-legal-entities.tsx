"use client";

import { useCallback, useEffect, useState } from "react";
import { Building2, Check, Plus, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ledgerRequest } from "./accounting-types";

interface LegalEntityItem {
  id: string;
  rfc: string | null;
  razonSocial: string;
  regimenFiscal: string | null;
  postalCode: string | null;
  isDefault: boolean;
  active: boolean;
}

interface BranchAssignment {
  id: string;
  name: string;
  code: string | null;
  branchType: string;
  legalEntityId: string | null;
}

interface BankAssignment {
  id: string;
  label: string;
  bankName: string;
  accountLastFour: string;
  legalEntityId: string | null;
}

interface LegalEntitiesPayload {
  items: LegalEntityItem[];
  branches: BranchAssignment[];
  bankAccounts: BankAssignment[];
}

export function AccountingLegalEntities({
  onChanged,
}: {
  onChanged?: (message: string) => void;
} = {}) {
  const [data, setData] = useState<LegalEntitiesPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Create form state
  const [newRfc, setNewRfc] = useState("");
  const [newRazonSocial, setNewRazonSocial] = useState("");
  const [newRegimen, setNewRegimen] = useState("601");
  const [newPostalCode, setNewPostalCode] = useState("");

  // Edit form state
  const [editRfc, setEditRfc] = useState("");
  const [editRazonSocial, setEditRazonSocial] = useState("");
  const [editRegimen, setEditRegimen] = useState("");
  const [editPostalCode, setEditPostalCode] = useState("");
  const [editBranchIds, setEditBranchIds] = useState<string[]>([]);
  const [editBankIds, setEditBankIds] = useState<string[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const payload = await ledgerRequest<LegalEntitiesPayload>("/api/finance/accounting/legal-entities");
      setData(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron cargar las razones sociales.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const startEdit = (entity: LegalEntityItem) => {
    setEditingId(entity.id);
    setEditRfc(entity.rfc ?? "");
    setEditRazonSocial(entity.razonSocial);
    setEditRegimen(entity.regimenFiscal ?? "");
    setEditPostalCode(entity.postalCode ?? "");
    setEditBranchIds(
      (data?.branches ?? []).filter((b) => b.legalEntityId === entity.id).map((b) => b.id),
    );
    setEditBankIds(
      (data?.bankAccounts ?? []).filter((ba) => ba.legalEntityId === entity.id).map((ba) => ba.id),
    );
    setError(null);
    setNotice(null);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await ledgerRequest("/api/finance/accounting/legal-entities", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rfc: newRfc.trim() || null,
          razonSocial: newRazonSocial.trim(),
          regimenFiscal: newRegimen.trim() || null,
          postalCode: newPostalCode.trim() || null,
        }),
      });
      setNewRfc("");
      setNewRazonSocial("");
      setNewRegimen("601");
      setNewPostalCode("");
      setShowCreate(false);
      const msg = "Razón social agregada correctamente.";
      setNotice(msg);
      onChanged?.(msg);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo crear la razón social.");
    } finally {
      setBusy(false);
    }
  };

  const handleUpdate = async (e: React.FormEvent, entityId: string) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await ledgerRequest(`/api/finance/accounting/legal-entities/${entityId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rfc: editRfc.trim() || null,
          razonSocial: editRazonSocial.trim(),
          regimenFiscal: editRegimen.trim() || null,
          postalCode: editPostalCode.trim() || null,
          branchIds: editBranchIds,
          bankAccountIds: editBankIds,
        }),
      });
      setEditingId(null);
      const msg = "Razón social y asignaciones actualizadas.";
      setNotice(msg);
      onChanged?.(msg);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo actualizar la razón social.");
    } finally {
      setBusy(false);
    }
  };

  const handleSetDefault = async (entityId: string) => {
    setBusy(true);
    setError(null);
    try {
      await ledgerRequest(`/api/finance/accounting/legal-entities/${entityId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isDefault: true }),
      });
      const msg = "Razón social principal actualizada.";
      setNotice(msg);
      onChanged?.(msg);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo cambiar la razón social principal.");
    } finally {
      setBusy(false);
    }
  };

  const toggleId = (list: string[], id: string) =>
    list.includes(id) ? list.filter((x) => x !== id) : [...list, id];

  const activeItems = (data?.items ?? []).filter((item) => item.active);
  const isMultiRfc = activeItems.length > 1;

  return (
    <section
      id="preparation-legal-entities"
      aria-labelledby="legal-entities-heading"
      className="scroll-mt-24 space-y-4 rounded-lg border bg-card p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-primary" />
            <h2 id="legal-entities-heading" className="text-lg font-semibold">
              Razones sociales (Multi-RFC)
            </h2>
          </div>
          <p className="mt-1 max-w-prose text-sm text-muted-foreground">
            {isMultiRfc
              ? `Operando con ${activeItems.length} razones sociales. Cada RFC mantiene su propia contabilidad fiscal, XML SAT y cierres, con vista consolidada de grupo.`
              : "Configura el RFC fiscal de la empresa o agrega razones sociales adicionales (por ejemplo, un CEDIS o distintas S.A. bajo la misma marca)."}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={() => void load()} disabled={loading || busy}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => {
              setShowCreate((v) => !v);
              setError(null);
            }}
          >
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            {showCreate ? "Cancelar" : "Agregar razón social"}
          </Button>
        </div>
      </div>

      {notice && <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">{notice}</p>}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}

      {showCreate && (
        <form onSubmit={handleCreate} className="space-y-3 rounded-md border bg-muted/30 p-3">
          <p className="text-xs font-medium">Nueva razón social del grupo</p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="grid gap-1 text-xs font-medium">
              RFC {activeItems.length >= 1 ? "(obligatorio)" : "(opcional)"}
              <Input
                value={newRfc}
                onChange={(e) => setNewRfc(e.target.value.toUpperCase())}
                placeholder="GHR210315AB1"
                maxLength={13}
                required={activeItems.length >= 1}
              />
            </label>
            <label className="grid gap-1 text-xs font-medium sm:col-span-2 lg:col-span-1">
              Razón social
              <Input
                value={newRazonSocial}
                onChange={(e) => setNewRazonSocial(e.target.value)}
                placeholder="CEDIS Alimentos S.A. de C.V."
                maxLength={200}
                required
              />
            </label>
            <label className="grid gap-1 text-xs font-medium">
              Régimen fiscal SAT (3 dígitos)
              <Input
                value={newRegimen}
                onChange={(e) => setNewRegimen(e.target.value)}
                placeholder="601"
                maxLength={3}
              />
            </label>
            <label className="grid gap-1 text-xs font-medium">
              Código postal (5 dígitos)
              <Input
                value={newPostalCode}
                onChange={(e) => setNewPostalCode(e.target.value)}
                placeholder="06600"
                maxLength={5}
              />
            </label>
          </div>
          <Button type="submit" size="sm" disabled={busy}>
            {busy ? "Guardando…" : "Guardar razón social"}
          </Button>
        </form>
      )}

      {data && (
        <div className="divide-y rounded-md border">
          {data.items.map((entity) => {
            const assignedBranches = data.branches.filter((b) => b.legalEntityId === entity.id);
            const assignedBanks = data.bankAccounts.filter((b) => b.legalEntityId === entity.id);
            const isEditing = editingId === entity.id;

            return (
              <div key={entity.id} className="p-3 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium">{entity.razonSocial}</span>
                      <span className="rounded bg-muted px-2 py-0.5 font-mono text-xs">
                        {entity.rfc ?? "Sin RFC capturado"}
                      </span>
                      {entity.isDefault && (
                        <span className="rounded bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                          Principal
                        </span>
                      )}
                      {entity.regimenFiscal && (
                        <span className="text-xs text-muted-foreground">Régimen {entity.regimenFiscal}</span>
                      )}
                      {entity.postalCode && (
                        <span className="text-xs text-muted-foreground">CP {entity.postalCode}</span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Sucursales asignadas: {assignedBranches.length > 0 ? assignedBranches.map((b) => b.name).join(", ") : "Ninguna"} ·{" "}
                      Bancos: {assignedBanks.length > 0 ? assignedBanks.map((b) => b.label).join(", ") : "Ninguno"}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {!entity.isDefault && entity.active && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() => void handleSetDefault(entity.id)}
                      >
                        Hacer principal
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => (isEditing ? setEditingId(null) : startEdit(entity))}
                    >
                      {isEditing ? "Cerrar" : "Editar / asignar"}
                    </Button>
                  </div>
                </div>

                {isEditing && (
                  <form
                    onSubmit={(e) => void handleUpdate(e, entity.id)}
                    className="space-y-3 rounded-md border bg-muted/20 p-3"
                  >
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <label className="grid gap-1 text-xs font-medium">
                        RFC
                        <Input
                          value={editRfc}
                          onChange={(e) => setEditRfc(e.target.value.toUpperCase())}
                          placeholder="GHR210315AB1"
                          maxLength={13}
                          required={isMultiRfc}
                        />
                      </label>
                      <label className="grid gap-1 text-xs font-medium">
                        Razón social
                        <Input
                          value={editRazonSocial}
                          onChange={(e) => setEditRazonSocial(e.target.value)}
                          maxLength={200}
                          required
                        />
                      </label>
                      <label className="grid gap-1 text-xs font-medium">
                        Régimen fiscal SAT
                        <Input
                          value={editRegimen}
                          onChange={(e) => setEditRegimen(e.target.value)}
                          placeholder="601"
                          maxLength={3}
                        />
                      </label>
                      <label className="grid gap-1 text-xs font-medium">
                        Código postal
                        <Input
                          value={editPostalCode}
                          onChange={(e) => setEditPostalCode(e.target.value)}
                          placeholder="06600"
                          maxLength={5}
                        />
                      </label>
                    </div>

                    {data.branches.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-xs font-medium text-muted-foreground">
                          Sucursales / CEDIS operados bajo esta razón social
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {data.branches.map((b) => {
                            const checked = editBranchIds.includes(b.id);
                            return (
                              <label
                                key={b.id}
                                className={`flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs ${
                                  checked ? "border-primary bg-primary/5 font-medium" : "bg-background"
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => setEditBranchIds((prev) => toggleId(prev, b.id))}
                                />
                                <span>
                                  {b.name}
                                  {b.branchType === "CEDIS" ? " (CEDIS)" : ""}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {data.bankAccounts.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-xs font-medium text-muted-foreground">
                          Cuentas bancarias titulares de esta razón social
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {data.bankAccounts.map((ba) => {
                            const checked = editBankIds.includes(ba.id);
                            return (
                              <label
                                key={ba.id}
                                className={`flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs ${
                                  checked ? "border-primary bg-primary/5 font-medium" : "bg-background"
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => setEditBankIds((prev) => toggleId(prev, ba.id))}
                                />
                                <span>
                                  {ba.label} · ••••{ba.accountLastFour}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="flex items-center gap-2">
                      <Button type="submit" size="sm" disabled={busy}>
                        <Check className="mr-1.5 h-3.5 w-3.5" />
                        {busy ? "Guardando…" : "Guardar cambios"}
                      </Button>
                      <Button type="button" variant="ghost" size="sm" onClick={() => setEditingId(null)}>
                        Cancelar
                      </Button>
                    </div>
                  </form>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
