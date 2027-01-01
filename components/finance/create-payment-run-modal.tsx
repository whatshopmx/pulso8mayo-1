"use client";

import { useState, useEffect, useMemo } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Loader2, Plus, Building2, AlertCircle, ShieldCheck, Landmark } from "lucide-react";
import { toast } from "sonner";
import { formatCents } from "@/lib/utils";
import { apiErrorMessage } from "@/lib/api/error";
import { DateInput } from "@/components/ui/date-input";

export interface CompanyBankAccountOption {
  id: string;
  label: string;
  accountLastFour: string;
  bankName: string;
  /** Saldo computado cuando la cuenta tiene ancla; null = sin ancla. */
  computedBalanceCents?: number | null;
}

export interface CreatePaymentRunInitialItem {
  itemType: "INVOICE" | "OPERATING_EXPENSE" | "SERVICE_ORDER";
  referenceId: string;
  amountCents: number;
  reference: string;
  counterparty: string;
}

interface CreatePaymentRunModalProps {
  onSuccess?: () => void;
  trigger?: React.ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  initialItems?: CreatePaymentRunInitialItem[];
  defaultBranchId?: string;
}

export function CreatePaymentRunModal({
  onSuccess,
  trigger,
  open: controlledOpen,
  onOpenChange: controlledOnOpenChange,
  initialItems,
  defaultBranchId,
}: CreatePaymentRunModalProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : internalOpen;
  const setOpen = (val: boolean) => {
    if (isControlled) {
      controlledOnOpenChange?.(val);
    } else {
      setInternalOpen(val);
    }
  };

  const [loading, setLoading] = useState(false);
  const [title, setTitle] = useState("");
  const [runDate, setRunDate] = useState("");
  const [branchId, setBranchId] = useState(defaultBranchId || "ALL");
  const [branches, setBranches] = useState<Array<{ id: string; name: string }>>([]);
  /** Cuenta de origen del catálogo propio: de dónde saldrá el dinero. */
  const [bankAccounts, setBankAccounts] = useState<CompanyBankAccountOption[]>([]);
  const [sourceBankAccountId, setSourceBankAccountId] = useState("");
  const [cash,setCash] = useState<{branch:string;id:string;label:string;balance:number}>();
  const [selectedCash,setSelectedCash] = useState("");
  const cashOption = cash?.branch === branchId ? cash : undefined;
  const cashSelected = Boolean(selectedCash && selectedCash === cashOption?.id);
  useEffect(()=>{
    if(!open || branchId==="ALL" || process.env.NEXT_PUBLIC_TREASURY_CASH_CONFIG!=="1") return;
    const controller=new AbortController();
    fetch("/api/finance/treasury/cash-sources?branchId="+encodeURIComponent(branchId),
      {signal:controller.signal,cache:"no-store"}).then(r=>r.json()).then(({data})=>{
        if(controller.signal.aborted) return;
        const a=data?.active;
        setCash(data?.posting && data.drafts && a?.eligible && a.available!=null ?
          {branch:branchId,id:a.id,label:a.code+" · "+a.name,balance:Number(a.available)}:undefined);
      }).catch(()=>{if(!controller.signal.aborted) setCash(undefined)});
    return ()=>controller.abort();
  },[open,branchId]);

  const initialTotalCents = useMemo(
    () => initialItems?.reduce((sum, it) => sum + it.amountCents, 0) ?? 0,
    [initialItems]
  );

  useEffect(() => {
    if (open) {
      setBranchId(defaultBranchId || "ALL");
    }
  }, [open, defaultBranchId]);

  useEffect(() => {
    if (open && initialItems && initialItems.length > 0 && !title) {
      const todayStr = new Date().toLocaleDateString("es-MX", { day: "2-digit", month: "short" });
      setTitle(`Lote ${todayStr} (${initialItems.length} partidas)`);
    }
    if (open && !runDate) {
      setRunDate(new Date().toISOString().slice(0, 10));
    }
  }, [open, initialItems, title, runDate]);

  const isPastDate = useMemo(() => {
    if (!runDate) return false;
    const selected = new Date(runDate + "T00:00:00");
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return selected < today;
  }, [runDate]);

  useEffect(() => {
    if (open) {
      fetch("/api/branches")
        .then((res) => res.json())
        .then((json) => {
          if (json.success && Array.isArray(json.data)) {
            setBranches(json.data);
          }
        })
        .catch(() => {});
      // Catálogo de cuentas de origen: sólo las activas, con propósito para
      // preseleccionar la de dispersión y saldo computado si está anclada.
      // El número completo no viaja — el servidor descifra al momento de
      // crear la corrida.
      fetch("/api/finance/bank-accounts?activeOnly=true&withBalances=true")
        .then((res) => res.json())
        .then((json) => {
          if (json.success && Array.isArray(json.data)) {
            setBankAccounts(json.data);
            // Preselección por propósito: primera DISPERSION, sino MIXTO.
            // Con catálogo vacío no se preselecciona nada — la UI pide, no
            // adivina. El default no es jaula: el usuario cambia a mano.
            const data: Array<CompanyBankAccountOption & { purpose?: string }> = json.data;
            const current = data.find((a) => a.purpose === "DISPERSION") ?? data.find((a) => a.purpose === "MIXTO");
            if (current) setSourceBankAccountId(current.id);
          }
        })
        .catch(() => {});
    }
  }, [open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedCash && (!cashSelected || !cashOption || initialTotalCents>cashOption.balance ||
      initialItems?.some(it=>it.itemType!=="OPERATING_EXPENSE"))) {
      toast.error("Revisa la caja, el saldo disponible y los gastos seleccionados.");
      return;
    }
    if (!title || !runDate) {
      toast.error("Campos incompletos", { description: "Por favor proporciona un título y fecha de ejecución." });
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/finance/treasury", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CREATE_PAYMENT_RUN",
          payload: {
            title,
            runDate,
            branchId: branchId === "ALL" ? null : branchId,
            cashSourceId: cashSelected ? selectedCash : undefined,
            sourceBankAccountId:
              !cashSelected && sourceBankAccountId && sourceBankAccountId !== "none"
                ? sourceBankAccountId
                : undefined,
            items:
              initialItems && initialItems.length > 0
                ? initialItems.map((it) => ({
                    itemType: it.itemType,
                    referenceId: it.referenceId,
                    amountCents: it.amountCents,
                  }))
                : undefined,
          },
        }),
      });

      const json = await res.json();
      if (res.ok && json.success) {
        toast.success(
          initialItems && initialItems.length > 0
            ? "Lote de pago programado"
            : "Corrida de pago creada",
          {
            description:
              initialItems && initialItems.length > 0
                ? `Se agregaron ${initialItems.length} partidas con cuentas congeladas.`
                : "La corrida se ha creado en estatus borrador. Ya puedes agregar ítems.",
          }
        );
        setOpen(false);
        setTitle("");
        setRunDate("");
        setBranchId(defaultBranchId || "ALL");
        setSourceBankAccountId("");
        setSelectedCash("");
        if (onSuccess) onSuccess();
      } else {
        toast.error("Error al crear", { description: apiErrorMessage(json, "Ocurrió un error inesperado.") });
      }
    } catch (err) {
      toast.error("Error de red", { description: "No se pudo conectar al servidor." });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      {!trigger && !isControlled && (
        <DialogTrigger asChild>
          <Button size="sm">
            <Plus className="mr-2 h-4 w-4" /> Crear Corrida
          </Button>
        </DialogTrigger>
      )}
      <DialogContent className="sm:max-w-[460px]">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>
              {initialItems && initialItems.length > 0 ? "Programar Lote de Pago" : "Nueva Corrida de Pago"}
            </DialogTitle>
            <DialogDescription>
              {initialItems && initialItems.length > 0
                ? "Crea una corrida con las partidas seleccionadas y congela las cuentas destino."
                : "Programa una nueva corrida para agrupar facturas conciliadas, nómina y servicios operativos."}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            {initialItems && initialItems.length > 0 && (
              <div className="rounded-md border border-primary/20 bg-primary/5 p-3 text-xs space-y-1.5">
                <div className="flex items-center gap-1.5 font-semibold text-primary">
                  <ShieldCheck className="w-4 h-4" />
                  <span>
                    Lote con {initialItems.length} partida{initialItems.length === 1 ? "" : "s"} ({formatCents(initialTotalCents)})
                  </span>
                </div>
                <p className="text-muted-foreground">
                  Se congelará la cuenta bancaria verificada activa de cada contraparte en la partida para garantizar el destino de pago sin alteraciones posteriores.
                </p>
              </div>
            )}
            <div className="grid gap-2">
              <Label htmlFor="branchId" className="flex items-center gap-1.5">
                <Building2 className="h-3.5 w-3.5 text-muted-foreground" /> Sucursal Destino
              </Label>
              <div className="min-w-0">
                <Select value={branchId} onValueChange={id=>{setBranchId(id);setSelectedCash("");setCash(undefined)}}>
                  <SelectTrigger id="branchId" className="w-full min-w-0">
                    <SelectValue placeholder="Selecciona sucursal" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">Todas las sucursales (Consolidado)</SelectItem>
                    {branches.map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="sourceBankAccountId" className="flex items-center gap-1.5">
                <Landmark className="h-3.5 w-3.5 text-muted-foreground" /> Cuenta de origen
              </Label>
              <div className="min-w-0">
                <Select value={cashSelected ? "cash" : sourceBankAccountId} onValueChange={value=>{
                  setSelectedCash(value==="cash" ? cashOption?.id ?? "" : "");
                  if (value!=="cash") setSourceBankAccountId(value);
                }}>
                  <SelectTrigger id="sourceBankAccountId" className="w-full min-w-0">
                    <SelectValue placeholder="De qué cuenta saldrá el pago" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Sin definir</SelectItem>
                    {cashOption && !initialItems?.some(it=>it.itemType!=="OPERATING_EXPENSE") &&
                      <SelectItem value="cash">Efectivo · {cashOption.label}</SelectItem>}
                    {bankAccounts.map((a) => (
                      <SelectItem key={a.id} value={a.id}>
                        {a.label} ····· {a.accountLastFour}
                        {a.computedBalanceCents != null
                          ? ` · disp. ${formatCents(a.computedBalanceCents)}`
                          : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {cashSelected && cashOption && <div className="space-y-1 rounded-md bg-muted p-3 text-sm tabular-nums">
                <p>Disponible {formatCents(cashOption.balance)}</p>
                <p>Partidas {formatCents(initialTotalCents)}</p>
                <p>Saldo posterior {formatCents(cashOption.balance-initialTotalCents)}</p>
                <p className="text-xs">Solo gastos aprobados. El borrador no reserva efectivo.</p>
              </div>}
              {!cashSelected && bankAccounts.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  No hay cuentas en el catálogo. Regístralas en Configuración → Cuentas bancarias:
                  sin catálogo el layout de dispersión dejará CUENTA_ORIGEN vacía.
                </p>
              )}
            </div>
            <div className="grid gap-2">
              <Label htmlFor="title">Título de la Corrida</Label>
              <Input
                id="title"
                placeholder="Ej. Nómina Q1 Septiembre ó Proveedores Cárnicos"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
              <div className="flex flex-wrap gap-1.5 pt-1">
                <button
                  type="button"
                  className="text-xs bg-muted hover:bg-muted/80 text-muted-foreground px-2 py-0.5 rounded border border-border/40 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  aria-label="Autocompletar título con Nómina Quincenal"
                  onClick={() => setTitle("Nómina Quincenal")}
                >
                  + Nómina
                </button>
                <button
                  type="button"
                  className="text-xs bg-muted hover:bg-muted/80 text-muted-foreground px-2 py-0.5 rounded border border-border/40 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  aria-label="Autocompletar título con Proveedores Alimentos & Bebidas"
                  onClick={() => setTitle("Proveedores Alimentos & Bebidas")}
                >
                  + Proveedores A&B
                </button>
                <button
                  type="button"
                  className="text-xs bg-muted hover:bg-muted/80 text-muted-foreground px-2 py-0.5 rounded border border-border/40 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  aria-label="Autocompletar título con Servicios & Renta"
                  onClick={() => setTitle("Servicios & Renta")}
                >
                  + Servicios & Renta
                </button>
              </div>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="runDate">Fecha Programada de Dispersión</Label>
              <DateInput
                id="runDate"
                value={runDate}
                onChange={(e) => setRunDate(e.target.value)}
                required
              />
              {isPastDate && (
                <div className="flex items-center gap-1.5 text-xs text-warning-text bg-warning/10 border border-warning/25 px-2.5 py-1 rounded-md">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  <span>Fecha en el pasado. Se registrará como dispersión extemporánea.</span>
                </div>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={loading}>
              Cancelar
            </Button>
            <Button type="submit" disabled={loading}>
              {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Guardar Corrida
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
