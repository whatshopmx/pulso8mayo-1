"use client";

import { useState, useEffect } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { Plus, Receipt, Loader2, ImagePlus, X, Check, UserPlus, Building2 } from "lucide-react";
import { ExpenseCfdiForm } from "@/components/finance/expense-cfdi-form";
import { DateInput } from "@/components/ui/date-input";

interface ExpenseFormProps {
  branches: Array<{ id: string; name: string }>;
  onSuccess?: () => void;
  defaultPayeeId?: string;
  defaultBranchId?: string;
}

interface Payee {
  id: string;
  name: string;
  taxId: string | null;
}

/** Valor centinela del Select para "sin contraparte" (el gasto casual). */
const NO_PAYEE = "__none__";

/**
 * Centinela para "sin centro de costo". Radix no admite un `SelectItem` con
 * valor vacío, y dejar el campo sin elegir tiene que ser una opción explícita:
 * un gasto casual no tiene partida y forzarla haría que se escoja cualquiera.
 */
const NO_COST_CENTER = "__none__";

interface CostCenter {
  id: string;
  code: string;
  name: string;
}

export function ExpenseForm({ branches, onSuccess, defaultPayeeId, defaultBranchId }: ExpenseFormProps) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [cfdiMode, setCfdiMode] = useState(false);
  const [cfdiBusy, setCfdiBusy] = useState(false);
  const [cfdiCommitted, setCfdiCommitted] = useState(false);
  const [branchId, setBranchId] = useState<string>(defaultBranchId || branches[0]?.id || "");
  const [category, setCategory] = useState<string>("RENTA");
  const [amount, setAmount] = useState<string>("");
  const [description, setDescription] = useState<string>("");
  const [dueDate, setDueDate] = useState<string>("");
  const [businessDate, setBusinessDate] = useState<string>("");
  const [evidenceUrl, setEvidenceUrl] = useState<string>("");
  const [uploading, setUploading] = useState(false);
  const [loading, setLoading] = useState(false);

  // Contrapartes (Fase 1 — tasks/plan-payees-contrapartes.md). El campo es
  // OPCIONAL: un gasto casual (taxi, hielo) no debe forzar el catálogo.
  const [payees, setPayees] = useState<Payee[]>([]);
  const [payeeId, setPayeeId] = useState<string>(defaultPayeeId || NO_PAYEE);
  const [payeesLoading, setPayeesLoading] = useState(false);

  // Centro de costo (F3.1). Opcional: es lo que conecta el gasto con el
  // presupuesto de la sucursal, pero un gasto sin partida sigue siendo válido.
  const [costCenters, setCostCenters] = useState<CostCenter[]>([]);
  const [costCenterId, setCostCenterId] = useState<string>(NO_COST_CENTER);
  // Creación al vuelo: un mini-form dentro del mismo diálogo, no otra página.
  const [showQuickCreate, setShowQuickCreate] = useState(false);
  const [newPayeeName, setNewPayeeName] = useState("");
  const [newPayeeTaxId, setNewPayeeTaxId] = useState("");
  const [creatingPayee, setCreatingPayee] = useState(false);

  const loadPayees = async () => {
    setPayeesLoading(true);
    try {
      const res = await fetch("/api/finance/payees");
      const data = await res.json();
      if (res.ok && data.success) {
        setPayees(data.data || []);
      }
      // Sin toast: el catálogo es apoyo, no debe romper la captura si cae.
    } catch (err) {
      console.error("Error fetching payees:", err);
    } finally {
      setPayeesLoading(false);
    }
  };

  const loadCostCenters = async () => {
    try {
      const res = await fetch("/api/cost-centers");
      const data = await res.json();
      if (res.ok) setCostCenters(data.costCenters || []);
      // Sin toast, igual que el catálogo de contrapartes: es apoyo a la captura.
    } catch (err) {
      console.error("Error fetching cost centers:", err);
    }
  };

  useEffect(() => {
    loadPayees();
    loadCostCenters();
  }, []);

  const handleCreatePayee = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newPayeeName.trim();
    if (!name) {
      toast({ title: "Error", description: "El nombre de la contraparte es obligatorio.", variant: "destructive" });
      return;
    }
    setCreatingPayee(true);
    try {
      const res = await fetch("/api/finance/payees", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, taxId: newPayeeTaxId.trim() || undefined }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error?.message || data.error || "No se pudo crear la contraparte.");
      }
      const created = data.data;
      setPayees((prev) => [...prev, created]);
      setPayeeId(created.id);
      setShowQuickCreate(false);
      setNewPayeeName("");
      setNewPayeeTaxId("");
      toast({ title: "Contraparte creada", description: `"${created.name}" quedó seleccionada en este gasto.` });
    } catch (err: any) {
      toast({
        title: "No se pudo crear la contraparte",
        description: err.message || "Revisa e inténtalo de nuevo.",
        variant: "destructive",
      });
    } finally {
      setCreatingPayee(false);
    }
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/expenses/evidence", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error?.message || data.error || "Error al subir la evidencia.");
      }
      setEvidenceUrl(data.data.url);
      toast({ title: "Evidencia adjunta", description: "Foto del ticket subida correctamente." });
    } catch (err: any) {
      toast({
        title: "No se pudo subir la evidencia",
        description: err.message || "Revisa tu conexión e inténtalo de nuevo.",
        variant: "destructive",
      });
    } finally {
      setUploading(false);
      if (e.target) e.target.value = "";
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!branchId) {
      toast({ title: "Error", description: "Selecciona una sucursal.", variant: "destructive" });
      return;
    }
    const parsed = parseFloat(amount);
    if (isNaN(parsed) || parsed <= 0) {
      toast({ title: "Error", description: "Ingresa un monto válido.", variant: "destructive" });
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId,
          category,
          amountCents: Math.round(parsed * 100),
          description,
          dueDate: dueDate || undefined,
          businessDate: businessDate || undefined,
          evidenceUrl: evidenceUrl || undefined,
          payeeId: payeeId !== NO_PAYEE ? payeeId : undefined,
          costCenterId: costCenterId !== NO_COST_CENTER ? costCenterId : undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error?.message || data.error || "Error al registrar gasto.");
      }

      // A16 — la rama "auto-aprobado" era código muerto desde que el servicio
      // dejó de aprobar al crear: todo gasto entra a la cola y lo resuelve
      // alguien distinto de quien lo registró.
      toast({
        title: "Gasto Registrado",
        description: "El gasto se ha registrado y requiere aprobación de gerencia.",
      });

      setAmount("");
      setDescription("");
      setDueDate("");
      setBusinessDate("");
      setEvidenceUrl("");
      setOpen(false);
      if (onSuccess) onSuccess();
    } catch (err: any) {
      toast({
        title: "Error",
        description: err.message || "No se pudo guardar el gasto.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const resetPayeeState = () => {
    setPayeeId(defaultPayeeId || NO_PAYEE);
    setCostCenterId(NO_COST_CENTER);
    setShowQuickCreate(false);
    setNewPayeeName("");
    setNewPayeeTaxId("");
  };

  const changeOpen = (next: boolean) => {
    if (cfdiBusy) return;
    setOpen(next);
    if (!next) {
      setAmount(""); setDescription(""); setDueDate(""); setBusinessDate(""); setEvidenceUrl("");
      resetPayeeState(); setCfdiMode(false); setCfdiCommitted(false);
      if (cfdiCommitted) onSuccess?.();
    }
  };

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        {/* Ancho completo en móvil: al envolverse a su propia línea, un botón
            que ocupa media pantalla se lee como un control a medio maquetar. */}
        <Button className="w-full sm:w-auto">
          <Plus className="w-4 h-4 mr-2" /> Nuevo Gasto Operativo
        </Button>
      </DialogTrigger>
      <DialogContent className="w-[calc(100vw_-_2rem)] sm:max-w-md shadow-none" showCloseButton={!cfdiBusy}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg font-bold">
            <Receipt className="w-5 h-5 text-primary" /> Registrar Gasto Operativo
          </DialogTitle>
          <DialogDescription className="text-xs">
            Registra gastos recurrentes (renta, luz, gas, mantenimientos) sujetando el flujo a reglas de autorización.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap gap-2" role="group" aria-label="Forma de registrar el gasto">
          <Button type="button" variant={!cfdiMode ? "secondary" : "outline"} aria-pressed={!cfdiMode} disabled={loading || uploading || cfdiBusy || cfdiCommitted} onClick={() => setCfdiMode(false)}>Captura manual</Button>
          <Button type="button" variant={cfdiMode ? "secondary" : "outline"} aria-pressed={cfdiMode} disabled={loading || uploading || cfdiBusy || cfdiCommitted} onClick={() => setCfdiMode(true)}>Cargar CFDI</Button>
        </div>
        {cfdiMode ? <ExpenseCfdiForm branches={branches} payees={payees} costCenters={costCenters}
          defaultBranchId={defaultBranchId} defaultPayeeId={defaultPayeeId} onBusyChange={setCfdiBusy}
          onCommitted={() => setCfdiCommitted(true)} onClose={() => changeOpen(false)} /> :
        <form onSubmit={handleSubmit} className="space-y-4 pt-2">
          <div className="space-y-2">
            <Label htmlFor="expense-branch">Sucursal</Label>
            <Select value={branchId} onValueChange={setBranchId}>
              <SelectTrigger id="expense-branch">
                <SelectValue placeholder="Selecciona sucursal" />
              </SelectTrigger>
              <SelectContent>
                {branches.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="expense-cat">Categoría</Label>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger id="expense-cat">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="RENTA">Renta de Inmueble</SelectItem>
                <SelectItem value="SERVICIOS">Servicios (Luz, Agua, Gas, Internet)</SelectItem>
                <SelectItem value="MANTENIMIENTO">Mantenimiento de Equipos</SelectItem>
                <SelectItem value="PUBLICIDAD">Publicidad y Marketing</SelectItem>
                <SelectItem value="SERVICIOS_PROFESIONALES">Servicios Profesionales</SelectItem>
                <SelectItem value="OTROS">Otros Gastos</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="expense-cc">Centro de costo (opcional)</Label>
            <Select
              value={costCenterId}
              onValueChange={(v) => {
                // Mismo cuidado que en el select de contraparte: Radix sintetiza
                // un onChange("") que no corresponde a ninguna opción real.
                if (v === "") return;
                setCostCenterId(v);
              }}
            >
              <SelectTrigger id="expense-cc">
                <SelectValue placeholder="Sin centro de costo" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_COST_CENTER}>Sin centro de costo</SelectItem>
                {costCenters.map((cc) => (
                  <SelectItem key={cc.id} value={cc.id}>
                    {cc.code} · {cc.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              Es la partida contra la que corre el presupuesto de la sucursal. Un gasto sin
              centro de costo no consume presupuesto y aparece como &quot;sin clasificar&quot;.
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="expense-payee">A quién le pagas (opcional)</Label>
            <div className="flex items-center gap-2">
              <div className="flex-1">
                <Select
                  value={payeeId}
                  onValueChange={(v) => {
                    // Radix sintetiza onChange("") cuando el value apunta a un
                    // item recién agregado (la option nativa se registra un
                    // layout-effect después del commit; el navegador reencauza
                    // el select oculto a "" y React lo reporta). No existe item
                    // con valor vacío, así que "" nunca es una selección real:
                    // se ignora para no pisar la contraparte elegida.
                    if (v === "") return;
                    setPayeeId(v);
                  }}
                  disabled={payeesLoading || Boolean(defaultPayeeId)}
                >
                  <SelectTrigger id="expense-payee">
                    <SelectValue placeholder="Sin contraparte" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_PAYEE}>Sin contraparte (gasto casual)</SelectItem>
                    {payees.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 shrink-0 gap-1"
                onClick={() => setShowQuickCreate((v) => !v)}
              >
                <UserPlus className="w-3.5 h-3.5" /> Nueva
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              La renta, la luz y el contador tienen contraparte fija; el taxi o el hielo de hoy, no.
            </p>
          </div>

          {showQuickCreate && (
            <div className="rounded-md border border-border bg-muted/40 p-3 space-y-3">
              <div className="flex items-center gap-2 text-xs font-medium">
                <Building2 className="w-3.5 h-3.5 text-primary" /> Nueva contraparte
              </div>
              <div className="space-y-2">
                <Label htmlFor="quick-payee-name" className="text-xs">Nombre</Label>
                <Input
                  id="quick-payee-name"
                  placeholder="ej. Inmobiliaria Condesa, CFE, Contador Alanís"
                  value={newPayeeName}
                  onChange={(e) => setNewPayeeName(e.target.value)}
                  disabled={creatingPayee}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="quick-payee-taxid" className="text-xs">RFC (opcional)</Label>
                <Input
                  id="quick-payee-taxid"
                  placeholder="ej. XXXX000000XXX — solo si emite CFDI"
                  value={newPayeeTaxId}
                  onChange={(e) => setNewPayeeTaxId(e.target.value)}
                  disabled={creatingPayee}
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={creatingPayee}
                  onClick={() => {
                    setShowQuickCreate(false);
                    setNewPayeeName("");
                    setNewPayeeTaxId("");
                  }}
                >
                  Cancelar
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={handleCreatePayee}
                  disabled={creatingPayee}
                >
                  {creatingPayee && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
                  Crear y seleccionar
                </Button>
              </div>
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="expense-amount">Monto ($ MXN)</Label>
            <Input
              id="expense-amount"
              type="number"
              step="0.01"
              placeholder="0.00"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="expense-desc">Descripción / Concepto</Label>
            <Input
              id="expense-desc"
              placeholder="ej. Pago de energía eléctrica bimestre Julio-Agosto"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              required
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="expense-business">Fecha de Operación (opcional)</Label>
            <DateInput
              id="expense-business"
              value={businessDate}
              onChange={(e) => setBusinessDate(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Periodo contable al que pertenece el gasto. Si no se indica, toma hoy.
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="expense-due">Fecha de Vencimiento (opcional)</Label>
            <DateInput
              id="expense-due"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <Label>Evidencia / Ticket (opcional)</Label>
            <div className="flex items-center gap-2">
              <label
                htmlFor="expense-evidence"
                className="inline-flex items-center gap-2 px-3 py-2 rounded-md border border-dashed text-xs cursor-pointer hover:bg-muted/60 transition"
              >
                {uploading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : evidenceUrl ? (
                  <Check className="w-4 h-4 text-success" />
                ) : (
                  <ImagePlus className="w-4 h-4" />
                )}
                {uploading ? "Subiendo…" : evidenceUrl ? "Foto adjunta" : "Subir foto del ticket"}
              </label>
              <input
                id="expense-evidence"
                type="file"
                accept="image/*,.pdf"
                className="sr-only"
                onChange={handleFileSelect}
                disabled={uploading || loading}
              />
              {evidenceUrl && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 w-7 p-0"
                  onClick={() => setEvidenceUrl("")}
                >
                  <X className="w-3.5 h-3.5" />
                </Button>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Foto del comprobante (hielo, ferretería, taxi, plomero) que sustituye la libreta.
            </p>
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t">
            <Button type="button" variant="outline" onClick={() => changeOpen(false)} disabled={loading}>
              Cancelar
            </Button>
            <Button type="submit" disabled={loading}>
              {loading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />} Guardar Gasto
            </Button>
          </div>
        </form>}
      </DialogContent>
    </Dialog>
  );
}
