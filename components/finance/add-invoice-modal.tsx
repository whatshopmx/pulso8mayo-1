"use client";

import { useState, useMemo } from "react";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Loader2, Plus, FileCheck, Users, Receipt, Wallet, Search, X, CheckSquare, Layers, Wrench } from "lucide-react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { formatCents } from "@/lib/utils";
import { toDisplayDate } from "@/lib/business-date";

function todayLocalIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function renderDueDateBadge(dueDate: string | null | undefined) {
  if (!dueDate) {
    return (
      <Badge variant="outline" className="bg-warning/10 text-warning-text border-warning/25 text-xs font-normal whitespace-nowrap">
        Sin vencimiento
      </Badge>
    );
  }
  const today = todayLocalIso();
  const formatted = new Date(`${dueDate.slice(0, 10)}T12:00:00Z`).toLocaleDateString("es-MX", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  const isOverdue = dueDate.slice(0, 10) < today;
  const isToday = dueDate.slice(0, 10) === today;
  return (
    <div className="flex flex-col">
      <span
        className={`text-xs font-mono whitespace-nowrap ${
          isOverdue
            ? "text-destructive font-semibold"
            : isToday
              ? "text-warning-text font-semibold"
              : "text-foreground"
        }`}
      >
        {formatted}
      </span>
      {isOverdue && <span className="text-[10px] text-destructive">Vencida</span>}
      {isToday && <span className="text-[10px] text-warning-text">Vence hoy</span>}
    </div>
  );
}

export function AddPaymentRunItemModal({
  runId,
  branchId,
  onInvoiceAdded
}: {
  runId: string;
  branchId?: string | null;
  onInvoiceAdded: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [payrollRuns, setPayrollRuns] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [serviceOrders, setServiceOrders] = useState<any[]>([]);
  const [isLoadingInvoices, setIsLoadingInvoices] = useState(false);
  const [isLoadingPayroll, setIsLoadingPayroll] = useState(false);
  const [isLoadingExpenses, setIsLoadingExpenses] = useState(false);
  const [isLoadingServiceOrders, setIsLoadingServiceOrders] = useState(false);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [isBatchAdding, setIsBatchAdding] = useState(false);
  const [activeTab, setActiveTab] = useState("invoices");
  const [searchQuery, setSearchQuery] = useState("");

  // Selection states per tab
  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<string[]>([]);
  const [selectedExpenseIds, setSelectedExpenseIds] = useState<string[]>([]);
  const [selectedServiceOrderIds, setSelectedServiceOrderIds] = useState<string[]>([]);
  const [selectedPayrollIds, setSelectedPayrollIds] = useState<string[]>([]);

  const fetchInvoices = async () => {
    setIsLoadingInvoices(true);
    try {
      const url = branchId ? `/api/finance/treasury/invoices/unpaid?branchId=${branchId}` : "/api/finance/treasury/invoices/unpaid";
      const res = await fetch(url);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "No se pudieron cargar las facturas");
      const available: { id: string }[] = json.data || [];
      setInvoices(available);
      setSelectedInvoiceIds((prev) => prev.filter((id) => available.some((item) => item.id === id)));
    } catch (error: any) {
      toast.error("Error", {
        description: error.message || "No se pudieron cargar las facturas pendientes.",
      });
    } finally {
      setIsLoadingInvoices(false);
    }
  };

  const fetchPayrollRuns = async () => {
    setIsLoadingPayroll(true);
    try {
      const url = branchId ? `/api/finance/treasury/payroll/unpaid?branchId=${branchId}` : "/api/finance/treasury/payroll/unpaid";
      const res = await fetch(url);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "No se pudieron cargar las nóminas");
      const available: { id: string }[] = json.data || [];
      setPayrollRuns(available);
      setSelectedPayrollIds((prev) => prev.filter((id) => available.some((item) => item.id === id)));
    } catch (error: any) {
      toast.error("Error", {
        description: error.message || "No se pudieron cargar las nóminas pendientes.",
      });
    } finally {
      setIsLoadingPayroll(false);
    }
  };

  const fetchExpenses = async () => {
    setIsLoadingExpenses(true);
    try {
      const url = branchId ? `/api/finance/treasury/expenses/unpaid?branchId=${branchId}` : "/api/finance/treasury/expenses/unpaid";
      const res = await fetch(url);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "No se pudieron cargar los gastos operativos");
      const available: { id: string }[] = json.data || [];
      setExpenses(available);
      setSelectedExpenseIds((prev) => prev.filter((id) => available.some((item) => item.id === id)));
    } catch (error: any) {
      toast.error("Error", {
        description: error.message || "No se pudieron cargar los gastos operativos pendientes.",
      });
    } finally {
      setIsLoadingExpenses(false);
    }
  };

  const fetchServiceOrders = async () => {
    setIsLoadingServiceOrders(true);
    try {
      const url = branchId ? `/api/finance/treasury/service-orders/unpaid?branchId=${branchId}` : "/api/finance/treasury/service-orders/unpaid";
      const res = await fetch(url);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "No se pudieron cargar las órdenes de servicio");
      const available: { id: string }[] = json.data || [];
      setServiceOrders(available);
      setSelectedServiceOrderIds((prev) => prev.filter((id) => available.some((item) => item.id === id)));
    } catch (error: any) {
      toast.error("Error", {
        description: error.message || "No se pudieron cargar las órdenes de servicio pendientes.",
      });
    } finally {
      setIsLoadingServiceOrders(false);
    }
  };

  const handleOpenChange = (newOpen: boolean) => {
    setOpen(newOpen);
    if (newOpen) {
      setSearchQuery("");
      setSelectedInvoiceIds([]);
      setSelectedExpenseIds([]);
      setSelectedServiceOrderIds([]);
      setSelectedPayrollIds([]);
      if (activeTab === "invoices") fetchInvoices();
      else if (activeTab === "expenses") fetchExpenses();
      else if (activeTab === "service-orders") fetchServiceOrders();
      else if (activeTab === "payroll") fetchPayrollRuns();
    }
  };

  const handleTabChange = (tab: string) => {
    setActiveTab(tab);
    setSearchQuery("");
    if (tab === "invoices") fetchInvoices();
    if (tab === "expenses") fetchExpenses();
    if (tab === "service-orders") fetchServiceOrders();
    if (tab === "payroll") fetchPayrollRuns();
  };

  // Filtered lists
  const filteredInvoices = useMemo(() => {
    if (!searchQuery.trim()) return invoices;
    const q = searchQuery.toLowerCase();
    return invoices.filter(
      (inv) =>
        (inv.folio && inv.folio.toLowerCase().includes(q)) ||
        (inv.nombreEmisor && inv.nombreEmisor.toLowerCase().includes(q)) ||
        (inv.rfcEmisor && inv.rfcEmisor.toLowerCase().includes(q)) ||
        (inv.uuid && inv.uuid.toLowerCase().includes(q))
    );
  }, [invoices, searchQuery]);

  const filteredExpenses = useMemo(() => {
    if (!searchQuery.trim()) return expenses;
    const q = searchQuery.toLowerCase();
    return expenses.filter(
      (exp) =>
        (exp.description && exp.description.toLowerCase().includes(q)) ||
        (exp.payeeName && exp.payeeName.toLowerCase().includes(q)) ||
        (exp.category && exp.category.toLowerCase().includes(q))
    );
  }, [expenses, searchQuery]);

  const filteredServiceOrders = useMemo(() => {
    if (!searchQuery.trim()) return serviceOrders;
    const q = searchQuery.toLowerCase();
    return serviceOrders.filter(
      (so) =>
        (so.folio && so.folio.toLowerCase().includes(q)) ||
        (so.scope && so.scope.toLowerCase().includes(q)) ||
        (so.payeeName && so.payeeName.toLowerCase().includes(q)) ||
        (so.invoiceFolio && so.invoiceFolio.toLowerCase().includes(q)) ||
        (so.rfcEmisor && so.rfcEmisor.toLowerCase().includes(q))
    );
  }, [serviceOrders, searchQuery]);

  const filteredPayrollRuns = useMemo(() => {
    if (!searchQuery.trim()) return payrollRuns;
    const q = searchQuery.toLowerCase();
    return payrollRuns.filter(
      (pr) =>
        (pr.branchName && pr.branchName.toLowerCase().includes(q)) ||
        (pr.periodStart && pr.periodStart.toLowerCase().includes(q)) ||
        (pr.periodEnd && pr.periodEnd.toLowerCase().includes(q))
    );
  }, [payrollRuns, searchQuery]);

  // Checkbox helpers (solo partidas con fecha de vencimiento son seleccionables)
  const selectableInvoices = useMemo(
    () => filteredInvoices.filter((i) => Boolean(i.dueDate)),
    [filteredInvoices],
  );
  const selectableExpenses = useMemo(
    () => filteredExpenses.filter((e) => Boolean(e.dueDate)),
    [filteredExpenses],
  );
  const selectableServiceOrders = useMemo(
    () => filteredServiceOrders.filter((s) => Boolean(s.dueDate)),
    [filteredServiceOrders],
  );

  const toggleSelectAllInvoices = () => {
    if (selectableInvoices.length > 0 && selectedInvoiceIds.length === selectableInvoices.length) {
      setSelectedInvoiceIds([]);
    } else {
      setSelectedInvoiceIds(selectableInvoices.map((i) => i.id));
    }
  };

  const toggleSelectInvoice = (id: string) => {
    setSelectedInvoiceIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAllExpenses = () => {
    if (selectableExpenses.length > 0 && selectedExpenseIds.length === selectableExpenses.length) {
      setSelectedExpenseIds([]);
    } else {
      setSelectedExpenseIds(selectableExpenses.map((e) => e.id));
    }
  };

  const toggleSelectExpense = (id: string) => {
    setSelectedExpenseIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAllPayroll = () => {
    if (selectedPayrollIds.length === filteredPayrollRuns.length) {
      setSelectedPayrollIds([]);
    } else {
      setSelectedPayrollIds(filteredPayrollRuns.map((p) => p.id));
    }
  };

  const toggleSelectPayroll = (id: string) => {
    setSelectedPayrollIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAllServiceOrders = () => {
    if (selectableServiceOrders.length > 0 && selectedServiceOrderIds.length === selectableServiceOrders.length) {
      setSelectedServiceOrderIds([]);
    } else {
      setSelectedServiceOrderIds(selectableServiceOrders.map((s) => s.id));
    }
  };

  const toggleSelectServiceOrder = (id: string) => {
    setSelectedServiceOrderIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  // Active selections & totals
  const currentSelectionCount = useMemo(() => {
    if (activeTab === "invoices") return selectedInvoiceIds.length;
    if (activeTab === "expenses") return selectedExpenseIds.length;
    if (activeTab === "service-orders") return selectedServiceOrderIds.length;
    if (activeTab === "payroll") return selectedPayrollIds.length;
    return 0;
  }, [activeTab, selectedInvoiceIds, selectedExpenseIds, selectedServiceOrderIds, selectedPayrollIds]);

  const currentSelectionTotalCents = useMemo(() => {
    if (activeTab === "invoices") {
      return invoices
        .filter((inv) => selectedInvoiceIds.includes(inv.id))
        .reduce((acc, inv) => acc + (inv.total || 0), 0);
    }
    if (activeTab === "expenses") {
      return expenses
        .filter((exp) => selectedExpenseIds.includes(exp.id))
        .reduce((acc, exp) => acc + (exp.amount || 0), 0);
    }
    if (activeTab === "service-orders") {
      return serviceOrders
        .filter((so) => selectedServiceOrderIds.includes(so.id))
        .reduce((acc, so) => acc + (so.totalCents || 0), 0);
    }
    if (activeTab === "payroll") {
      return payrollRuns
        .filter((pr) => selectedPayrollIds.includes(pr.id))
        .reduce((acc, pr) => acc + (pr.totalAmountCents || 0), 0);
    }
    return 0;
  }, [activeTab, invoices, expenses, serviceOrders, payrollRuns, selectedInvoiceIds, selectedExpenseIds, selectedServiceOrderIds, selectedPayrollIds]);

  // Single Adders
  const addInvoice = async (invoice: any) => {
    setAddingId(invoice.id);
    try {
      const res = await fetch(`/api/finance/treasury/runs/${runId}/items`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          itemType: "INVOICE",
          referenceId: invoice.id,
          notes: `Folio: ${invoice.folio || "S/F"} - ${invoice.nombreEmisor || invoice.rfcEmisor || "Proveedor"}`,
        }),
      });

      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Error al agregar factura a la corrida.");

      toast.success("Factura agregada", {
        description: `Folio ${invoice.folio || invoice.uuid?.slice(0, 8)} adjuntado exitosamente.`,
      });

      setInvoices((prev) => prev.filter((inv) => inv.id !== invoice.id));
      setSelectedInvoiceIds((prev) => prev.filter((id) => id !== invoice.id));
      onInvoiceAdded();
    } catch (error: any) {
      toast.error("Error al agregar", {
        description: error.message,
      });
    } finally {
      setAddingId(null);
    }
  };

  const addExpense = async (expense: any) => {
    setAddingId(expense.id);
    try {
      const res = await fetch(`/api/finance/treasury/runs/${runId}/items`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          itemType: "OPERATING_EXPENSE",
          referenceId: expense.id,
          notes: `${expense.description} — ${expense.payeeName || expense.category}`,
        }),
      });

      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Error al agregar el gasto a la corrida.");

      toast.success("Gasto agregado", {
        description: `"${expense.description}" adjuntado exitosamente.`,
      });

      setExpenses((prev) => prev.filter((e) => e.id !== expense.id));
      setSelectedExpenseIds((prev) => prev.filter((id) => id !== expense.id));
      onInvoiceAdded();
    } catch (error: any) {
      toast.error("Error al agregar", {
        description: error.message,
      });
    } finally {
      setAddingId(null);
    }
  };

  const addServiceOrder = async (so: any) => {
    setAddingId(so.id);
    try {
      const res = await fetch(`/api/finance/treasury/runs/${runId}/items`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          itemType: "SERVICE_ORDER",
          referenceId: so.id,
          notes: `${so.folio} — ${so.payeeName || so.nombreEmisor || so.rfcEmisor || "Proveedor"}`,
        }),
      });

      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Error al agregar la orden de servicio a la corrida.");

      toast.success("Orden de servicio agregada", {
        description: `${so.folio} adjuntada exitosamente.`,
      });

      setServiceOrders((prev) => prev.filter((item) => item.id !== so.id));
      setSelectedServiceOrderIds((prev) => prev.filter((id) => id !== so.id));
      onInvoiceAdded();
    } catch (error: any) {
      toast.error("Error al agregar", {
        description: error.message,
      });
    } finally {
      setAddingId(null);
    }
  };

  const addPayroll = async (payroll: any) => {
    setAddingId(payroll.id);
    try {
      const amountCents = payroll.totalAmountCents || 0;
      if (amountCents <= 0) {
        toast.error("Nómina sin monto", { description: "Esta corrida de nómina no tiene percepciones calculadas." });
        return;
      }

      const res = await fetch(`/api/finance/treasury/runs/${runId}/items`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          itemType: "PAYROLL",
          referenceId: payroll.id,
          notes: `Nómina (${payroll.branchName || "Sucursal"}) - Período ${payroll.periodStart} al ${payroll.periodEnd}`,
        }),
      });

      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Error al agregar nómina a la corrida.");

      toast.success("Nómina agregada", {
        description: `Nómina de ${payroll.branchName} adjuntada exitosamente.`,
      });

      setPayrollRuns((prev) => prev.filter((p) => p.id !== payroll.id));
      setSelectedPayrollIds((prev) => prev.filter((id) => id !== payroll.id));
      onInvoiceAdded();
    } catch (error: any) {
      toast.error("Error al agregar", {
        description: error.message,
      });
    } finally {
      setAddingId(null);
    }
  };

  // Batch Adder
  const handleBatchAdd = async () => {
    if (currentSelectionCount === 0) return;
    setIsBatchAdding(true);
    // El tab y sus partidas se capturan al iniciar: el operador puede cambiar
    // de pestaña mientras las peticiones del lote siguen en curso.
    const batchTab = activeTab;
    const batch = batchTab === "invoices" ? {
      items: invoices.filter((item) => selectedInvoiceIds.includes(item.id)),
      itemType: "INVOICE", noun: "facturas", title: "Facturas adjuntadas en lote",
      notes: (item: { folio?: string; nombreEmisor?: string; rfcEmisor?: string }) => `Folio: ${item.folio || "S/F"} - ${item.nombreEmisor || item.rfcEmisor || "Proveedor"}`,
      setItems: setInvoices, setSelection: setSelectedInvoiceIds,
    } : batchTab === "expenses" ? {
      items: expenses.filter((item) => selectedExpenseIds.includes(item.id)),
      itemType: "OPERATING_EXPENSE", noun: "gastos", title: "Gastos adjuntados en lote",
      notes: (item: { description: string; payeeName?: string; category?: string }) => `${item.description} — ${item.payeeName || item.category}`,
      setItems: setExpenses, setSelection: setSelectedExpenseIds,
    } : batchTab === "service-orders" ? {
      items: serviceOrders.filter((item) => selectedServiceOrderIds.includes(item.id)),
      itemType: "SERVICE_ORDER", noun: "órdenes de servicio", title: "Órdenes de servicio adjuntadas en lote",
      notes: (item: { folio: string; payeeName?: string; nombreEmisor?: string }) => `${item.folio} — ${item.payeeName || item.nombreEmisor || "Proveedor"}`,
      setItems: setServiceOrders, setSelection: setSelectedServiceOrderIds,
    } : {
      items: payrollRuns.filter((item) => selectedPayrollIds.includes(item.id)),
      itemType: "PAYROLL", noun: "nóminas", title: "Nóminas adjuntadas en lote",
      notes: (item: { branchName?: string; periodStart: string; periodEnd: string }) => `Nómina (${item.branchName || "Sucursal"}) - Período ${item.periodStart} al ${item.periodEnd}`,
      setItems: setPayrollRuns, setSelection: setSelectedPayrollIds,
    };
    const successfulIds = new Set<string>();
    const failures: string[] = [];
    try {
      const CONCURRENCY_LIMIT = 5;
      for (let i = 0; i < batch.items.length; i += CONCURRENCY_LIMIT) {
        const chunk = batch.items.slice(i, i + CONCURRENCY_LIMIT);
        await Promise.allSettled(
          chunk.map(async (item) => {
            try {
              const res = await fetch(`/api/finance/treasury/runs/${runId}/items`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  itemType: batch.itemType,
                  referenceId: item.id,
                  notes: batch.notes(item),
                }),
              });
              if (!res.ok) {
                const json = await res.json();
                throw new Error(json.error || json.message || "No se pudo adjuntar la partida.");
              }
              successfulIds.add(item.id);
            } catch (error) {
              const reason =
                error instanceof Error ? error.message : "No se pudo adjuntar la partida.";
              failures.push(`${batch.notes(item)}: ${reason}`);
            }
          })
        );
      }
      const summary = `Se agregaron ${successfulIds.size} ${batch.noun}; ${failures.length} no se pudieron agregar.`;
      if (successfulIds.size > 0) {
        batch.setItems((prev) => prev.filter((item) => !successfulIds.has(item.id)));
        batch.setSelection((prev) => prev.filter((id) => !successfulIds.has(id)));
        onInvoiceAdded();
      }
      if (failures.length > 0) {
        toast.error(summary, { description: failures.join("\n") });
      } else if (successfulIds.size > 0) {
        toast.success(batch.title, { description: `Se agregaron ${successfulIds.size} ${batch.noun} a la corrida.` });
      }
    } finally {
      setIsBatchAdding(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button size="sm" className="font-medium gap-1.5">
          <Plus className="h-4 w-4" /> Agregar Ítems a Corrida
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-5xl lg:max-w-6xl w-[94vw] max-h-[88vh] flex flex-col p-0 gap-0 overflow-hidden text-foreground bg-background rounded-xl border border-border">
        {/* Header */}
        <DialogHeader className="p-5 pb-4 border-b border-border/60 bg-muted/20 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 space-y-0">
          <div>
            <DialogTitle className="flex items-center gap-2 text-xl font-bold tracking-tight">
              <FileCheck className="h-5 w-5 text-primary shrink-0" />
              Agregar Ítems a Corrida de Pago
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground mt-0.5">
              Selecciona facturas de compras conciliadas (3-way match), gastos operativos autorizados, órdenes de servicio cerradas o nóminas procesadas.
            </DialogDescription>
          </div>
          {currentSelectionCount > 0 && (
            <Badge variant="secondary" className="bg-primary/10 text-primary border-primary/20 text-xs px-2.5 py-1 font-medium flex items-center gap-1.5 self-start sm:self-center">
              <CheckSquare className="h-3.5 w-3.5" />
              {currentSelectionCount} seleccionado{currentSelectionCount > 1 ? "s" : ""} ({formatCents(currentSelectionTotalCents)} MXN)
            </Badge>
          )}
        </DialogHeader>

        {/* Body Container */}
        <div className="flex flex-col flex-1 overflow-hidden p-5 space-y-4">
          <Tabs value={activeTab} onValueChange={handleTabChange} className="w-full flex flex-col flex-1 overflow-hidden">
            {/* Toolbar: Tabs + Search */}
            <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between pb-2">
              <TabsList className="bg-muted/70 p-1 grid grid-cols-2 sm:flex sm:w-auto h-auto">
                <TabsTrigger value="invoices" className="flex items-center gap-2 text-xs font-medium px-3 py-1.5">
                  <Receipt className="h-3.5 w-3.5 text-info" />
                  <span>Compras</span>
                  <Badge variant="outline" className="ml-1 text-xs px-1.5 py-0 h-4 bg-background font-mono">
                    {invoices.length}
                  </Badge>
                </TabsTrigger>
                <TabsTrigger value="expenses" className="flex items-center gap-2 text-xs font-medium px-3 py-1.5">
                  <Wallet className="h-3.5 w-3.5 text-success" />
                  <span>Gastos</span>
                  <Badge variant="outline" className="ml-1 text-xs px-1.5 py-0 h-4 bg-background font-mono">
                    {expenses.length}
                  </Badge>
                </TabsTrigger>
                <TabsTrigger value="service-orders" className="flex items-center gap-2 text-xs font-medium px-3 py-1.5">
                  <Wrench className="h-3.5 w-3.5 text-primary" />
                  <span>Órdenes Serv.</span>
                  <Badge variant="outline" className="ml-1 text-xs px-1.5 py-0 h-4 bg-background font-mono">
                    {serviceOrders.length}
                  </Badge>
                </TabsTrigger>
                <TabsTrigger value="payroll" className="flex items-center gap-2 text-xs font-medium px-3 py-1.5">
                  <Users className="h-3.5 w-3.5 text-warning-text" />
                  <span>Nómina</span>
                  <Badge variant="outline" className="ml-1 text-xs px-1.5 py-0 h-4 bg-background font-mono">
                    {payrollRuns.length}
                  </Badge>
                </TabsTrigger>
              </TabsList>

              {/* Instant Search Bar */}
              <div className="relative w-full sm:w-72">
                <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  placeholder="Buscar por folio, proveedor, RFC..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-8 pr-8 h-9 text-xs"
                />
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery("")}
                    className="absolute right-2.5 top-2.5 text-muted-foreground hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Invoices Tab Content */}
            <TabsContent value="invoices" className="flex-1 overflow-hidden m-0 mt-2">
              <div className="h-[48vh] overflow-y-auto border border-border/80 rounded-lg bg-card">
                {isLoadingInvoices ? (
                  <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-2">
                    <Loader2 className="h-8 w-8 animate-spin text-primary" />
                    <p className="text-xs">Cargando facturas pendientes...</p>
                  </div>
                ) : filteredInvoices.length === 0 ? (
                  <div className="text-center py-14 text-muted-foreground bg-muted/10 rounded-lg flex flex-col items-center justify-center">
                    <Layers className="h-10 w-10 text-muted-foreground/40 mb-2" />
                    <p className="text-sm font-medium text-foreground">
                      {searchQuery ? "No se encontraron facturas coincidentes" : "No hay facturas pendientes conciliadas"}
                    </p>
                    <p className="text-xs text-muted-foreground mt-1 max-w-sm">
                      {searchQuery
                        ? `No hay resultados para "${searchQuery}". Intenta con otros términos.`
                        : "Todas las facturas recibidas ya están liquidadas o asignadas a otras corridas de pago."}
                    </p>
                  </div>
                ) : (
                  <Table className="relative">
                    <TableHeader className="sticky top-0 bg-muted z-10 border-b border-border">
                      <TableRow className="hover:bg-transparent">
                        <TableHead className="w-10 text-center">
                          <Checkbox
                            checked={
                              selectableInvoices.length > 0 &&
                              selectedInvoiceIds.length === selectableInvoices.length
                            }
                            onCheckedChange={toggleSelectAllInvoices}
                            disabled={selectableInvoices.length === 0}
                            aria-label="Seleccionar todas"
                          />
                        </TableHead>
                        <TableHead className="w-28 text-xs font-semibold">Emisión</TableHead>
                        <TableHead className="w-28 text-xs font-semibold">Vencimiento</TableHead>
                        <TableHead className="w-32 text-xs font-semibold">Folio</TableHead>
                        <TableHead className="text-xs font-semibold">Emisor / Proveedor</TableHead>
                        <TableHead className="w-36 text-xs font-semibold">Conciliación</TableHead>
                        <TableHead className="w-32 text-right text-xs font-semibold">Monto Total</TableHead>
                        <TableHead className="w-24 text-right text-xs font-semibold">Acción</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredInvoices.map((inv) => {
                        const isSelected = selectedInvoiceIds.includes(inv.id);
                        const missingDueDate = !inv.dueDate;
                        return (
                          <TableRow
                            key={inv.id}
                            className={`hover:bg-muted/40 transition-colors ${
                              isSelected ? "bg-primary/5 dark:bg-primary/10" : ""
                            }`}
                          >
                            <TableCell className="text-center">
                              <Checkbox
                                checked={isSelected}
                                disabled={missingDueDate}
                                title={missingDueDate ? "Captura la fecha de vencimiento antes de programar el pago" : undefined}
                                onCheckedChange={() => toggleSelectInvoice(inv.id)}
                                aria-label={`Seleccionar factura ${inv.folio}`}
                              />
                            </TableCell>
                            <TableCell className="text-xs font-mono text-muted-foreground whitespace-nowrap">
                              {inv.fecha
                                ? toDisplayDate(inv.fecha).toLocaleDateString("es-MX", {
                                    day: "2-digit",
                                    month: "short",
                                    year: "numeric",
                                  })
                                : "-"}
                            </TableCell>
                            <TableCell className="whitespace-nowrap">
                              {renderDueDateBadge(inv.dueDate)}
                            </TableCell>
                            <TableCell className="font-mono text-xs font-bold text-foreground">
                              {inv.folio || "S/F"}
                            </TableCell>
                            <TableCell className="text-sm">
                              <div className="font-semibold text-foreground text-xs leading-snug">
                                {inv.nombreEmisor || inv.rfcEmisor}
                              </div>
                              {inv.nombreEmisor && (
                                <div className="text-xs text-muted-foreground font-mono mt-0.5">
                                  {inv.rfcEmisor}
                                </div>
                              )}
                            </TableCell>
                            <TableCell>
                              <Badge
                                variant="outline"
                                className="bg-success/10 text-success-text border-success/20 text-xs font-medium"
                              >
                                {inv.matchStatus === "MATCHED"
                                  ? "3-Way Match Conciliado"
                                  : inv.matchStatus === "EXCEPTION_APPROVED"
                                  ? "Excepción Aprobada"
                                  : inv.matchStatus}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right font-mono font-bold text-xs whitespace-nowrap">
                              {formatCents(inv.total)}{" "}
                              <span className="text-xs text-muted-foreground font-normal">
                                {inv.currency || "MXN"}
                              </span>
                            </TableCell>
                            <TableCell className="text-right whitespace-nowrap">
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs px-2.5 gap-1 hover:bg-primary hover:text-primary-foreground transition-colors"
                                disabled={missingDueDate || addingId === inv.id || isBatchAdding}
                                title={missingDueDate ? "Captura la fecha de vencimiento antes de programar el pago" : undefined}
                                onClick={() => addInvoice(inv)}
                              >
                                {addingId === inv.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Plus className="h-3 w-3" />
                                )}
                                Adjuntar
                              </Button>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                )}
              </div>
            </TabsContent>

            {/* Expenses Tab Content */}
            <TabsContent value="expenses" className="flex-1 overflow-hidden m-0 mt-2">
              <div className="h-[48vh] overflow-y-auto border border-border/80 rounded-lg bg-card">
                {isLoadingExpenses ? (
                  <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-2">
                    <Loader2 className="h-8 w-8 animate-spin text-primary" />
                    <p className="text-xs">Cargando gastos operativos...</p>
                  </div>
                ) : filteredExpenses.length === 0 ? (
                  <div className="text-center py-14 text-muted-foreground bg-muted/10 rounded-lg flex flex-col items-center justify-center">
                    <Layers className="h-10 w-10 text-muted-foreground/40 mb-2" />
                    <p className="text-sm font-medium text-foreground">
                      {searchQuery ? "No se encontraron gastos coincidentes" : "No hay gastos autorizados sin pagar"}
                    </p>
                    <p className="text-xs text-muted-foreground mt-1 max-w-sm">
                      {searchQuery
                        ? `No hay resultados para "${searchQuery}".`
                        : "Todos los gastos operativos aprobados ya están liquidados."}
                    </p>
                  </div>
                ) : (
                  <Table className="relative">
                    <TableHeader className="sticky top-0 bg-muted z-10 border-b border-border">
                      <TableRow className="hover:bg-transparent">
                        <TableHead className="w-10 text-center">
                          <Checkbox
                            checked={
                              selectableExpenses.length > 0 &&
                              selectedExpenseIds.length === selectableExpenses.length
                            }
                            onCheckedChange={toggleSelectAllExpenses}
                            disabled={selectableExpenses.length === 0}
                            aria-label="Seleccionar todos"
                          />
                        </TableHead>
                        <TableHead className="text-xs font-semibold">Descripción del Gasto</TableHead>
                        <TableHead className="w-44 text-xs font-semibold">Contraparte / Proveedor</TableHead>
                        <TableHead className="w-32 text-xs font-semibold">Categoría</TableHead>
                        <TableHead className="w-28 text-xs font-semibold">Vencimiento</TableHead>
                        <TableHead className="w-32 text-right text-xs font-semibold">Monto</TableHead>
                        <TableHead className="w-24 text-right text-xs font-semibold">Acción</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredExpenses.map((exp) => {
                        const isSelected = selectedExpenseIds.includes(exp.id);
                        const missingDueDate = !exp.dueDate;
                        return (
                          <TableRow
                            key={exp.id}
                            className={`hover:bg-muted/40 transition-colors ${
                              isSelected ? "bg-primary/5 dark:bg-primary/10" : ""
                            }`}
                          >
                            <TableCell className="text-center">
                              <Checkbox
                                checked={isSelected}
                                disabled={missingDueDate}
                                title={missingDueDate ? "Captura la fecha de vencimiento antes de programar el pago" : undefined}
                                onCheckedChange={() => toggleSelectExpense(exp.id)}
                                aria-label={`Seleccionar gasto ${exp.description}`}
                              />
                            </TableCell>
                            <TableCell className="text-xs font-medium text-foreground">
                              {exp.description}
                            </TableCell>
                            <TableCell className="text-xs text-muted-foreground">
                              {exp.payeeName ?? (
                                <span className="text-xs text-warning-text italic">
                                  Sin contraparte asignada
                                </span>
                              )}
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline" className="text-xs font-normal">
                                {exp.category}
                              </Badge>
                            </TableCell>
                            <TableCell className="whitespace-nowrap">
                              {renderDueDateBadge(exp.dueDate)}
                            </TableCell>
                            <TableCell className="text-right font-mono font-bold text-xs whitespace-nowrap">
                              {formatCents(exp.amount)} MXN
                            </TableCell>
                            <TableCell className="text-right whitespace-nowrap">
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs px-2.5 gap-1 hover:bg-primary hover:text-primary-foreground transition-colors"
                                disabled={missingDueDate || addingId === exp.id || isBatchAdding}
                                title={missingDueDate ? "Captura la fecha de vencimiento antes de programar el pago" : undefined}
                                onClick={() => addExpense(exp)}
                              >
                                {addingId === exp.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Plus className="h-3 w-3" />
                                )}
                                Adjuntar
                              </Button>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                )}
              </div>
            </TabsContent>

            {/* Service Orders Tab Content */}
            <TabsContent value="service-orders" className="flex-1 overflow-hidden m-0 mt-2">
              <div className="h-[48vh] overflow-y-auto border border-border/80 rounded-lg bg-card">
                {isLoadingServiceOrders ? (
                  <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-2">
                    <Loader2 className="h-8 w-8 animate-spin text-primary" />
                    <p className="text-xs">Cargando órdenes de servicio cerradas...</p>
                  </div>
                ) : filteredServiceOrders.length === 0 ? (
                  <div className="text-center py-14 text-muted-foreground bg-muted/10 rounded-lg flex flex-col items-center justify-center">
                    <Layers className="h-10 w-10 text-muted-foreground/40 mb-2" />
                    <p className="text-sm font-medium text-foreground">
                      {searchQuery ? "No se encontraron órdenes coincidentes" : "No hay órdenes de servicio cerradas pendientes de pago"}
                    </p>
                    <p className="text-xs text-muted-foreground mt-1 max-w-sm">
                      {searchQuery
                        ? `No hay resultados para "${searchQuery}".`
                        : "Solo aparecen órdenes con conformidad firmada (CLOSED) y CFDI vinculado sin liquidar."}
                    </p>
                  </div>
                ) : (
                  <Table className="relative">
                    <TableHeader className="sticky top-0 bg-muted z-10 border-b border-border">
                      <TableRow className="hover:bg-transparent">
                        <TableHead className="w-10 text-center">
                          <Checkbox
                            checked={
                              selectableServiceOrders.length > 0 &&
                              selectedServiceOrderIds.length === selectableServiceOrders.length
                            }
                            onCheckedChange={toggleSelectAllServiceOrders}
                            disabled={selectableServiceOrders.length === 0}
                            aria-label="Seleccionar todas las órdenes"
                          />
                        </TableHead>
                        <TableHead className="w-40 text-xs font-semibold">Folio OS</TableHead>
                        <TableHead className="text-xs font-semibold">Contraparte / CFDI</TableHead>
                        <TableHead className="w-28 text-xs font-semibold">Sucursal</TableHead>
                        <TableHead className="w-28 text-xs font-semibold">Vencimiento</TableHead>
                        <TableHead className="w-32 text-right text-xs font-semibold">Monto</TableHead>
                        <TableHead className="w-24 text-right text-xs font-semibold">Acción</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredServiceOrders.map((so) => {
                        const isSelected = selectedServiceOrderIds.includes(so.id);
                        const missingDueDate = !so.dueDate;
                        return (
                          <TableRow
                            key={so.id}
                            className={`hover:bg-muted/40 transition-colors ${
                              isSelected ? "bg-primary/5 dark:bg-primary/10" : ""
                            }`}
                          >
                            <TableCell className="text-center">
                              <Checkbox
                                checked={isSelected}
                                disabled={missingDueDate}
                                title={missingDueDate ? "Captura la fecha de vencimiento antes de programar el pago" : undefined}
                                onCheckedChange={() => toggleSelectServiceOrder(so.id)}
                                aria-label={`Seleccionar orden ${so.folio}`}
                              />
                            </TableCell>
                            <TableCell className="font-mono text-xs font-bold text-foreground whitespace-nowrap">
                              {so.folio}
                            </TableCell>
                            <TableCell className="text-xs">
                              <div className="font-semibold text-foreground leading-snug">
                                {so.payeeName || so.nombreEmisor || so.rfcEmisor}
                              </div>
                              <div className="text-muted-foreground font-mono mt-0.5">
                                CFDI {so.invoiceSerie ? `${so.invoiceSerie}-` : ""}{so.invoiceFolio || so.invoiceUuid?.slice(0, 8)}
                              </div>
                            </TableCell>
                            <TableCell className="text-xs text-muted-foreground">
                              {so.branchName || "—"}
                            </TableCell>
                            <TableCell className="whitespace-nowrap">
                              {renderDueDateBadge(so.dueDate)}
                            </TableCell>
                            <TableCell className="text-right font-mono font-bold text-xs whitespace-nowrap">
                              {formatCents(so.totalCents)} MXN
                            </TableCell>
                            <TableCell className="text-right whitespace-nowrap">
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs px-2.5 gap-1 hover:bg-primary hover:text-primary-foreground transition-colors"
                                disabled={missingDueDate || addingId === so.id || isBatchAdding}
                                title={missingDueDate ? "Captura la fecha de vencimiento antes de programar el pago" : undefined}
                                onClick={() => addServiceOrder(so)}
                              >
                                {addingId === so.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Plus className="h-3 w-3" />
                                )}
                                Adjuntar
                              </Button>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                )}
              </div>
            </TabsContent>

            {/* Payroll Tab Content */}
            <TabsContent value="payroll" className="flex-1 overflow-hidden m-0 mt-2">
              <div className="h-[48vh] overflow-y-auto border border-border/80 rounded-lg bg-card">
                {isLoadingPayroll ? (
                  <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-2">
                    <Loader2 className="h-8 w-8 animate-spin text-primary" />
                    <p className="text-xs">Cargando corridas de nómina...</p>
                  </div>
                ) : filteredPayrollRuns.length === 0 ? (
                  <div className="text-center py-14 text-muted-foreground bg-muted/10 rounded-lg flex flex-col items-center justify-center">
                    <Layers className="h-10 w-10 text-muted-foreground/40 mb-2" />
                    <p className="text-sm font-medium text-foreground">
                      {searchQuery ? "No se encontraron nóminas coincidentes" : "No hay corridas de nómina pendientes"}
                    </p>
                    <p className="text-xs text-muted-foreground mt-1 max-w-sm">
                      {searchQuery
                        ? `No hay resultados para "${searchQuery}".`
                        : "Todas las nóminas timbradas ya fueron asociadas a una corrida de pago."}
                    </p>
                  </div>
                ) : (
                  <Table className="relative">
                    <TableHeader className="sticky top-0 bg-muted z-10 border-b border-border">
                      <TableRow className="hover:bg-transparent">
                        <TableHead className="w-10 text-center">
                          <Checkbox
                            checked={
                              filteredPayrollRuns.length > 0 &&
                              selectedPayrollIds.length === filteredPayrollRuns.length
                            }
                            onCheckedChange={toggleSelectAllPayroll}
                            aria-label="Seleccionar todas"
                          />
                        </TableHead>
                        <TableHead className="text-xs font-semibold">Sucursal</TableHead>
                        <TableHead className="w-48 text-xs font-semibold">Período de Nómina</TableHead>
                        <TableHead className="w-40 text-xs font-semibold">Estatus</TableHead>
                        <TableHead className="w-36 text-right text-xs font-semibold">Monto Total</TableHead>
                        <TableHead className="w-24 text-right text-xs font-semibold">Acción</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredPayrollRuns.map((pr) => {
                        const isSelected = selectedPayrollIds.includes(pr.id);
                        return (
                          <TableRow
                            key={pr.id}
                            className={`hover:bg-muted/40 transition-colors ${
                              isSelected ? "bg-primary/5 dark:bg-primary/10" : ""
                            }`}
                          >
                            <TableCell className="text-center">
                              <Checkbox
                                checked={isSelected}
                                onCheckedChange={() => toggleSelectPayroll(pr.id)}
                                aria-label={`Seleccionar nómina ${pr.branchName}`}
                              />
                            </TableCell>
                            <TableCell className="text-xs font-semibold text-foreground">
                              {pr.branchName}
                            </TableCell>
                            <TableCell className="text-xs font-mono text-muted-foreground whitespace-nowrap">
                              {pr.periodStart} al {pr.periodEnd}
                            </TableCell>
                            <TableCell>
                              <Badge
                                variant="outline"
                                className="bg-info/10 text-info border-info/20 text-xs font-medium"
                              >
                                {pr.status === "COMPLETED" ? "Procesada / Timbrada" : pr.status}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right font-mono font-bold text-xs whitespace-nowrap">
                              {formatCents(pr.totalAmountCents || 0)} MXN
                            </TableCell>
                            <TableCell className="text-right whitespace-nowrap">
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs px-2.5 gap-1 hover:bg-primary hover:text-primary-foreground transition-colors"
                                disabled={addingId === pr.id || isBatchAdding}
                                onClick={() => addPayroll(pr)}
                              >
                                {addingId === pr.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Plus className="h-3 w-3" />
                                )}
                                Adjuntar
                              </Button>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                )}
              </div>
            </TabsContent>
          </Tabs>
        </div>

        {/* Footer */}
        <DialogFooter className="p-4 bg-muted/20 border-t border-border flex-row items-center justify-between gap-3 space-x-0">
          <div className="flex items-center gap-2">
            {currentSelectionCount > 0 && (
              <Button
                variant="ghost"
                size="sm"
                className="h-8 text-xs text-muted-foreground hover:text-destructive"
                onClick={() => {
                  if (activeTab === "invoices") setSelectedInvoiceIds([]);
                  if (activeTab === "expenses") setSelectedExpenseIds([]);
                  if (activeTab === "service-orders") setSelectedServiceOrderIds([]);
                  if (activeTab === "payroll") setSelectedPayrollIds([]);
                }}
              >
                Limpiar Selección
              </Button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setOpen(false)}>
              Cerrar
            </Button>
            {currentSelectionCount > 0 && (
              <Button
                size="sm"
                disabled={isBatchAdding}
                onClick={handleBatchAdd}
                className="gap-1.5 font-medium text-xs bg-primary text-primary-foreground hover:bg-primary/90"
              >
                {isBatchAdding ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                Adjuntar {currentSelectionCount} seleccionado{currentSelectionCount > 1 ? "s" : ""} ({formatCents(currentSelectionTotalCents)} MXN)
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
