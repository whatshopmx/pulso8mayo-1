"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ledgerRequest, ledgerToday, type LedgerAccount } from "./accounting-types";
import { DateInput } from "@/components/ui/date-input";

const control = "min-h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const salesRoles = [
  ["CASH", "Efectivo en caja"], ["CARD_RECEIVABLE", "Cobros de tarjeta por recibir"],
  ["PLATFORM_RECEIVABLE", "Cobros de plataformas por recibir"], ["OTHER_RECEIVABLE", "Otros cobros por recibir"],
  ["SALES_REVENUE", "Ingresos por ventas (16% / general)"], ["SALES_REVENUE_ZERO", "Ventas tasa 0%"],
  ["SALES_REVENUE_EXEMPT", "Ventas exentas de IVA"], ["SALES_TAX_COLLECTED", "IVA trasladado cobrado (efectivo)"],
  ["SALES_TAX_PENDING", "IVA trasladado no cobrado (TPV/Apps)"], ["SALES_TAX", "IVA trasladado (legado)"],
  ["IEPS_PAYABLE", "IEPS trasladado por pagar"], ["TIPS_PAYABLE", "Propinas por entregar"],
];
const optionalRoles = new Set([
  "EXPENSE", "PAYMENT_SOURCE", "RECOVERABLE_TAX", "RECOVERABLE_TAX_PENDING", "RECOVERABLE_TAX_PAID",
  "PURCHASE_VARIANCE", "COMMISSION_EXPENSE", "TIPS_PAYABLE", "PAYROLL_DEDUCTIONS",
  "SALES_TAX", "SALES_TAX_COLLECTED", "SALES_TAX_PENDING", "SALES_REVENUE_ZERO", "SALES_REVENUE_EXEMPT",
  "IEPS_PAYABLE", "IEPS_EXPENSE", "ISR_WITHHELD_PAYABLE", "IVA_WITHHELD_PAYABLE",
  "PAYROLL_ISR_WITHHELD", "PAYROLL_IMSS_EMPLOYEE", "PAYROLL_INFONAVIT_EMPLOYEE", "PAYROLL_OTHER_DEDUCTIONS",
  "IMSS_EMPLOYER_EXPENSE", "INFONAVIT_EXPENSE", "ISN_EXPENSE", "IMSS_PAYABLE", "INFONAVIT_PAYABLE", "ISN_PAYABLE",
  "CASH", "CARD_RECEIVABLE", "PLATFORM_RECEIVABLE", "OTHER_RECEIVABLE",
]);
export const accountingOperations = [
  { group: "Gastos operativos", event: "EXPENSE_RECOGNIZED", label: "Reconocer un gasto aprobado", help: "La partida determina la cuenta del gasto o activo. Aquí defines proveedores, IVA por acreditar, IEPS y retenciones.",
    roles: [
      ["PAYABLE", "Obligaciones por pagar"],
      ["RECOVERABLE_TAX_PENDING", "IVA por acreditar"],
      ["RECOVERABLE_TAX", "IVA acreditable (legado)"],
      ["IEPS_EXPENSE", "IEPS no acreditable"],
      ["ISR_WITHHELD_PAYABLE", "ISR retenido por pagar (arrend./honor./RESICO)"],
      ["IVA_WITHHELD_PAYABLE", "IVA retenido por pagar"],
      ["EXPENSE", "Gastos sin partida (cuenta general)"],
    ] },
  { group: "Gastos operativos", event: "EXPENSE_PAYMENT", label: "Confirmar el pago de un gasto", help: "Al pagar, liquida proveedores y reclasifica IVA por acreditar a IVA acreditable pagado.",
    roles: [
      ["PAYABLE", "Obligaciones por pagar"],
      ["PAYMENT_SOURCE", "Salida de pagos manuales (cuenta general)"],
      ["RECOVERABLE_TAX_PENDING", "IVA por acreditar (reclasificación)"],
      ["RECOVERABLE_TAX_PAID", "IVA acreditable pagado"],
    ] },
  { group: "Ventas y liquidaciones", event: "SALE_RECOGNIZED", label: "Registrar una venta del corte", help: "Separa efectivo, cobros por recibir, tasas 16%/0%/Exento, IVA cobrado vs por cobrar, IEPS y propinas.", roles: salesRoles },
  { group: "Ventas y liquidaciones", event: "SALE_REFUNDED", label: "Registrar una devolución vinculada", help: "Utiliza las mismas cuentas de la venta original. La devolución requiere su referencia y desglose.", roles: salesRoles },
  { group: "Ventas y liquidaciones", event: "SETTLEMENT_RECOGNIZED", label: "Liquidación de terminal / plataforma", help: "Registra el depósito neto en banco, comisión, IVA acreditable pagado y reclasificación de IVA trasladado cobrado.",
    roles: [
      ["RECEPTION_SOURCE", "Banco receptor de liquidaciones"],
      ["COMMISSION_EXPENSE", "Comisiones de terminales y plataformas"],
      ["RECOVERABLE_TAX_PAID", "IVA acreditable pagado de comisión"],
      ["RECOVERABLE_TAX", "IVA de comisión (legado)"],
      ["SALES_TAX_PENDING", "IVA trasladado no cobrado (reclasificación)"],
      ["SALES_TAX_COLLECTED", "IVA trasladado cobrado"],
    ] },
  { group: "Compras y CxP", event: "PURCHASE_RECEIVED", label: "Recepción de mercancía (por facturar)", help: "Registra la entrada al inventario contra el pasivo transitorio de facturas por recibir.",
    roles: [["INVENTORY", "Inventario de insumos"], ["RECEIVING_PENDING", "Facturas por recibir"]] },
  { group: "Compras y CxP", event: "PURCHASE_INVOICED", label: "Factura de proveedor conciliada", help: "Cancela facturas por recibir, aplica IVA por acreditar y variaciones de precio contra proveedores.",
    roles: [
      ["RECEIVING_PENDING", "Facturas por recibir"],
      ["PAYABLE", "Proveedores por pagar"],
      ["RECOVERABLE_TAX_PENDING", "IVA por acreditar"],
      ["RECOVERABLE_TAX", "IVA acreditable (legado)"],
      ["PURCHASE_VARIANCE", "Variaciones de precio en compras"],
    ] },
  { group: "Compras y CxP", event: "PURCHASE_CREDITED", label: "Nota de crédito de proveedor", help: "Disminuye el pasivo con proveedores y ajusta inventario e IVA por acreditar.",
    roles: [
      ["PAYABLE", "Proveedores por pagar"],
      ["INVENTORY", "Inventario / ajuste de compra"],
      ["RECOVERABLE_TAX_PENDING", "IVA por acreditar"],
      ["RECOVERABLE_TAX", "IVA acreditable (legado)"],
    ] },
  { group: "Compras y CxP", event: "INVOICE_PAID", label: "Pago de factura de proveedor", help: "Cancela proveedores contra el banco y reclasifica IVA por acreditar a IVA acreditable pagado.",
    roles: [
      ["PAYABLE", "Proveedores por pagar"],
      ["PAYMENT_SOURCE", "Banco de salida de pagos"],
      ["RECOVERABLE_TAX_PENDING", "IVA por acreditar (reclasificación)"],
      ["RECOVERABLE_TAX_PAID", "IVA acreditable pagado"],
    ] },
  { group: "Órdenes de servicio", event: "SERVICE_ORDER_RECOGNIZED", label: "Reconocimiento de orden de servicio (OS)", help: "Registra gasto de mantenimiento, IVA por acreditar, IEPS y retenciones ISR/IVA contra proveedores.",
    roles: [
      ["EXPENSE", "Gasto de mantenimiento / servicios"],
      ["PAYABLE", "Proveedores por pagar"],
      ["RECOVERABLE_TAX_PENDING", "IVA por acreditar"],
      ["RECOVERABLE_TAX", "IVA acreditable (legado)"],
      ["IEPS_EXPENSE", "IEPS no acreditable"],
      ["ISR_WITHHELD_PAYABLE", "ISR retenido por pagar"],
      ["IVA_WITHHELD_PAYABLE", "IVA retenido por pagar"],
    ] },
  { group: "Órdenes de servicio", event: "SERVICE_ORDER_PAID", label: "Pago de orden de servicio (OS)", help: "Cancela el pasivo de la orden de servicio contra banco y reclasifica IVA a acreditable pagado.",
    roles: [
      ["PAYABLE", "Proveedores por pagar"],
      ["PAYMENT_SOURCE", "Banco de salida de pagos"],
      ["RECOVERABLE_TAX_PENDING", "IVA por acreditar (reclasificación)"],
      ["RECOVERABLE_TAX_PAID", "IVA acreditable pagado"],
    ] },
  { group: "Nómina", event: "PAYROLL_RECOGNIZED", label: "Devengo de nómina aprobada", help: "Registra sueldos, propinas, desglose de retenciones ISR/IMSS/INFONAVIT y nómina neta por pagar.",
    roles: [
      ["PAYROLL_EXPENSE", "Sueldos y salarios"],
      ["PAYROLL_PAYABLE", "Nómina por pagar"],
      ["PAYROLL_ISR_WITHHELD", "ISR retenido por sueldos"],
      ["PAYROLL_IMSS_EMPLOYEE", "IMSS obrero por pagar"],
      ["PAYROLL_INFONAVIT_EMPLOYEE", "Retenciones crédito INFONAVIT"],
      ["PAYROLL_OTHER_DEDUCTIONS", "Otras deducciones de nómina"],
      ["PAYROLL_DEDUCTIONS", "Retenciones y deducciones (legado)"],
      ["TIPS_PAYABLE", "Propinas por pagar"],
    ] },
  { group: "Nómina", event: "PAYROLL_PAID", label: "Dispersión de nómina", help: "Liquida nómina por pagar contra el banco dispersor.",
    roles: [["PAYROLL_PAYABLE", "Nómina por pagar"], ["PAYMENT_SOURCE", "Banco dispersor"]] },
  { group: "Nómina", event: "PAYROLL_EMPLOYER_PROVISION", label: "Provisión carga social patronal (SUA / ISN)", help: "Registra importes documentados de IMSS patronal, RCV, INFONAVIT 5% e ISN estatal por sucursal.",
    roles: [
      ["IMSS_EMPLOYER_EXPENSE", "Gasto IMSS patronal y RCV"],
      ["INFONAVIT_EXPENSE", "Gasto aportaciones INFONAVIT 5%"],
      ["ISN_EXPENSE", "Gasto ISN estatal"],
      ["IMSS_PAYABLE", "IMSS por pagar"],
      ["INFONAVIT_PAYABLE", "RCV e INFONAVIT por pagar"],
      ["ISN_PAYABLE", "ISN por pagar"],
    ] },
  { group: "Nómina", event: "EMPLOYER_TAX_PAID", label: "Pago de carga patronal (SUA / ISN)", help: "Liquida los pasivos de IMSS, RCV/INFONAVIT e ISN desde la cuenta bancaria propia.",
    roles: [
      ["IMSS_PAYABLE", "IMSS por pagar"],
      ["INFONAVIT_PAYABLE", "RCV e INFONAVIT por pagar"],
      ["ISN_PAYABLE", "ISN por pagar"],
      ["PAYMENT_SOURCE", "Banco de pago de contribuciones"],
    ] },
  { group: "Caja chica", event: "PETTY_CASH_EXPENSE", label: "Egreso de caja chica", help: "Registra el gasto menor e IVA acreditable pagado inmediato contra el fondo fijo de caja chica.",
    roles: [
      ["EXPENSE", "Gasto operativo general"],
      ["PETTY_CASH", "Fondo fijo de caja chica"],
      ["RECOVERABLE_TAX_PAID", "IVA acreditable pagado"],
      ["RECOVERABLE_TAX", "IVA acreditable (legado)"],
    ] },
  { group: "Caja chica", event: "PETTY_CASH_REPLENISHED", label: "Reposición de caja chica", help: "Repone el fondo fijo de caja chica desde el banco operativo.",
    roles: [["PETTY_CASH", "Fondo fijo de caja chica"], ["PAYMENT_SOURCE", "Banco de reposición"]] },
  { group: "Inventario", event: "INVENTORY_USED", label: "Consumo de inventario (Costo de ventas)", help: "Traslada consumo de insumos del activo de inventario a costo de ventas.",
    roles: [["COGS", "Costo de ventas por consumo"], ["INVENTORY", "Inventario de insumos"]] },
  { group: "Inventario", event: "INVENTORY_WASTED", label: "Merma de inventario", help: "Registra mermas documentadas contra el inventario de insumos.",
    roles: [["WASTE", "Mermas de inventario"], ["INVENTORY", "Inventario de insumos"]] },
];
export interface RulePreview {
  rule: { id: string; code: string; name: string; version: number; effectiveFrom: string; active: boolean } | null;
  entries: { role: string; accountId: string; accountName: string; costCenterId?: string | null; required?: boolean }[];
  blockers: { reason: string }[];
}

export function GuidedAccountingRules({ accounts, onDone }: { accounts: LedgerAccount[]; onDone: () => void }) {
  const [eventType, setEventType] = useState(accountingOperations[0].event);
  const [preview, setPreview] = useState<RulePreview | null>(null);
  const [previous, setPrevious] = useState<RulePreview["rule"]>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [date, setDate] = useState(ledgerToday());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [editing, setEditing] = useState(false);
  const [active, setActive] = useState(true);
  const operation = accountingOperations.find(item => item.event === eventType)!;

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        // Resolve the predecessor including scheduled versions, without scanning history.
        const [current, detail] = await Promise.all([ledgerToday(), "9999-12-31"].map(date => ledgerRequest<RulePreview>(
          `/api/finance/accounting/settings?view=preview&eventType=${eventType}&date=${date}`, { signal: controller.signal })));
        const latest = detail.rule;
        if (controller.signal.aborted) return;
        setPrevious(latest); setPreview(current);
        setMapping(Object.fromEntries(detail.entries.map(entry => [entry.role, entry.accountId])));
        setActive(latest?.active ?? true);
        const tomorrow = latest ? new Date(`${latest.effectiveFrom}T00:00:00Z`) : null;
        if (tomorrow) tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
        setDate(latest && latest.effectiveFrom >= ledgerToday() ? tomorrow!.toISOString().slice(0, 10) : ledgerToday());
      } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "No se pudo consultar la configuración."); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    })();
    return () => controller.abort();
  }, [eventType, refresh]);

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      if (previous && date <= previous.effectiveFrom) throw new Error(`El cambio debe iniciar después del ${previous.effectiveFrom}.`);
      const detail = previous ? await ledgerRequest<RulePreview>(`/api/finance/accounting/settings?view=rule&id=${previous.id}`) : null;
      // Preserve custom roles/centers configured through older administrative tools.
      const entries = new Map((detail?.entries ?? []).map(entry => [entry.role, entry]));
      for (const [role] of operation.roles) {
        if (mapping[role]) entries.set(role, { ...entries.get(role), role, accountId: mapping[role],
          accountName: "", required: !optionalRoles.has(role) });
        else entries.delete(role);
      }
      await ledgerRequest("/api/finance/accounting/settings", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: previous?.code ?? eventType, name: operation.label, eventType, effectiveFrom: date,
          supersedesId: previous?.id ?? null, active,
          entries: [...entries.values()].map(({ role, accountId, costCenterId, required }) => ({ role, accountId, costCenterId, required })) }) });
      setNotice(active ? `Configuración guardada desde ${date}. Las pólizas publicadas conservan sus cuentas.`
        : `Contabilización de esta operación suspendida desde ${date}. Sus hechos quedarán pendientes de revisión.`);
      setEditing(false); setLoading(true); setRefresh(value => value + 1); onDone();
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo guardar la configuración."); }
    finally { setBusy(false); }
  }

  return <section aria-labelledby="operations-heading" className="space-y-4 border-t pt-6">
    <div><h2 id="operations-heading" className="text-xl font-semibold">Cuentas para cada operación</h2>
      <p className="mt-1 max-w-prose text-sm text-muted-foreground">El responsable contable revisa esta configuración. Los gastos y pagos se siguen registrando en sus pantallas habituales.</p></div>
    <div className="grid max-w-xl gap-1 text-sm"><label htmlFor="accounting-operation">Operación ({accountingOperations.length} disponibles)</label>
      <select id="accounting-operation" className={control} value={eventType} disabled={busy} onChange={e => {
        setEventType(e.target.value); setLoading(true); setError(""); setNotice(""); setEditing(false); setPreview(null);
      }}>
        {Array.from(new Set(accountingOperations.map(o => o.group))).map(group => (
          <optgroup key={group} label={group}>
            {accountingOperations.filter(o => o.group === group).map(item => (
              <option key={item.event} value={item.event}>{item.label}</option>
            ))}
          </optgroup>
        ))}
      </select>
    </div>
    <p className="max-w-prose text-sm text-muted-foreground">{operation.help}</p>
    {error && <div role="alert" className="space-y-2"><p className="text-sm text-destructive">{error}</p>
      {!busy && <Button variant="outline" onClick={() => { setError(""); setLoading(true); setRefresh(value => value + 1); }}>Volver a consultar configuración</Button>}</div>}
    {notice && <p role="status" className="text-sm">{notice}</p>}
    {loading ? <p role="status" className="text-sm text-muted-foreground">Consultando cuentas de la operación…</p>
      : preview && <div className="space-y-3">
        <p className="text-sm">{preview.rule ? `Configuración vigente desde ${preview.rule.effectiveFrom}.` : "Esta operación todavía no tiene configuración vigente."}</p>
        {previous && previous.effectiveFrom > ledgerToday() && <p className="text-sm">Hay un cambio programado para {previous.effectiveFrom}. El siguiente cambio deberá ser posterior.</p>}
        {preview.entries.length > 0 && <dl className="max-w-3xl divide-y text-sm">{preview.entries.map(entry => <div key={entry.role} className="grid gap-1 py-2 sm:grid-cols-2">
          <dt>{operation.roles.find(([role]) => role === entry.role)?.[1] ?? "Cuenta adicional configurada"}</dt><dd>{entry.accountName}</dd>
        </div>)}</dl>}
        {preview.blockers.length > 0 && <ul className="list-disc space-y-1 pl-5 text-sm">{preview.blockers.map((item, index) => <li key={index}>
          {item.reason.replaceAll(eventType, operation.label)}</li>)}</ul>}
        <Button variant="outline" disabled={accounts.length === 0} onClick={() => setEditing(value => !value)} aria-expanded={editing}>
          {editing ? "Cerrar configuración" : previous ? "Cambiar cuentas de esta operación" : "Configurar esta operación"}</Button>
        {accounts.length === 0 && <p className="text-sm text-muted-foreground">Añade las cuentas del catálogo contable para poder elegirlas aquí.</p>}
      </div>}
    {editing && !loading && <form onSubmit={submit} aria-label="Configurar operación" className="max-w-3xl space-y-4 bg-muted/40 p-4">
      {operation.roles.map(([role, label]) => <div key={role} className="grid gap-1 text-sm">
        <label htmlFor={`operation-${role}`}>{label}</label>
        <select id={`operation-${role}`} className={control} value={mapping[role] ?? ""} required={!optionalRoles.has(role)}
          onChange={e => setMapping(value => ({ ...value, [role]: e.target.value }))}>
          <option value="">{role === "EXPENSE" ? "Exigir partida vinculada" : role === "PAYMENT_SOURCE" ? "Usar solo bancos vinculados de tesorería" : "Sin cuenta asignada"}</option>
          {accounts.filter(account => account.active && account.postable).map(account => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}
        </select></div>)}
      <p className="text-sm text-muted-foreground">Si una operación contiene impuesto u otro componente sin cuenta asignada, quedará pendiente para revisión.</p>
      <label className="grid max-w-xs gap-1 text-sm">Aplicar desde
        <DateInput className={control} value={date} onChange={e => setDate(e.target.value)} required/></label>
      {previous && <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={active} onChange={e => setActive(e.target.checked)}/>
        Mantener habilitada la contabilización de esta operación desde esa fecha. Al suspenderla, los gastos y pagos operativos continúan y sus hechos contables quedan pendientes.</label>}
      <Button type="submit" disabled={busy}>{busy ? "Guardando…" : "Guardar configuración de la operación"}</Button>
    </form>}
  </section>;
}
