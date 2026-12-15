"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { readAccountingPreparation } from "@/lib/services/accounting/account-service";
import type { previewExpenseRecognition } from "@/lib/services/accounting/expense-adapter";
import { GuidedAccountingRules, type RulePreview } from "./accounting-guided-rules";
import { AccountingLegalEntities } from "./accounting-legal-entities";
import { AccountingTemplateDialog } from "./accounting-template-dialog";
import { ledgerMoney, ledgerRequest, ledgerToday, type LedgerAccount } from "./accounting-types";
import { DateInput } from "@/components/ui/date-input";

type Preparation = Awaited<ReturnType<typeof readAccountingPreparation>>;
type ExpensePreview = Awaited<ReturnType<typeof previewExpenseRecognition>>;
type Account = Preparation["accounts"][number];
interface ModeInfo {
  mode: "DISABLED" | "COMPARISON" | "ACTIVE";
  reviewEnabled: boolean;
  postingEnabled: boolean;
  envReviewEnabled: boolean;
  envPostingEnabled: boolean;
  disableReason?: string | null;
}
interface GatewayLinkItem {
  id: string;
  accountId: string;
  gatewayAcquirer: string;
  salesDestination: "CARD" | "PLATFORM" | "OTHER";
}
const ACQUIRERS = [
  ["CLIP", "Clip (TPV)", "CARD"],
  ["MERCADO_PAGO", "Mercado Pago (TPV)", "CARD"],
  ["BBVA", "BBVA (TPV)", "CARD"],
  ["BANORTE", "Banorte (TPV)", "CARD"],
  ["SANTANDER", "Santander (TPV)", "CARD"],
  ["RAPPI", "Rappi (Plataforma)", "PLATFORM"],
  ["UBER_EATS", "Uber Eats (Plataforma)", "PLATFORM"],
  ["DIDI", "DiDi Food (Plataforma)", "PLATFORM"],
  ["DOORDASH", "DoorDash (Plataforma)", "PLATFORM"],
  ["OTHER", "Otro adquirente", "OTHER"],
] as const;
const MODE_LABELS: Record<ModeInfo["mode"], string> = {
  DISABLED: "Desactivado (solo operación)",
  COMPARISON: "Comparación paralela (COMPARISON)",
  ACTIVE: "Contabilidad activa (ACTIVE)",
};
const CASH_FLOW_ROLE_LABELS: Record<string, string> = {
  CASH: "Efectivo / Banco",
  OPERATING: "Operación",
  INVESTING: "Inversión",
  FINANCING: "Financiamiento",
  NONE: "No aplica / Puente",
};
const control = "min-h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const usable = (account: Account | undefined, kinds: string[]) => !!account && account.active && account.postable
  && kinds.includes(account.kind) && account.validFrom <= ledgerToday() && (!account.validTo || account.validTo >= ledgerToday());

export function AccountingPreparation({ renderOpening }: {
  renderOpening: (accounts: LedgerAccount[], onDone: (message: string) => void, onError: (message: string) => void, canPublish: boolean, initialOpening?: unknown) => ReactNode;
}) {
  const [data, setData] = useState<Preparation | null>(null);
  const [checks, setChecks] = useState<RulePreview[]>([]);
  const [openingData, setOpeningData] = useState<unknown>(undefined);
  const [openingPublished, setOpeningPublished] = useState(false);
  const [modeInfo, setModeInfo] = useState<ModeInfo | null>(null);
  const [gatewayLinks, setGatewayLinks] = useState<GatewayLinkItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [showOpening, setShowOpening] = useState(false);
  const [showAccounts, setShowAccounts] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      ledgerRequest<Preparation>("/api/finance/accounting/preparation", { signal: controller.signal }),
      ledgerRequest<{ opening: unknown } | null>("/api/finance/accounting/openings", { signal: controller.signal }),
      ledgerRequest<ModeInfo>("/api/finance/accounting/mode", { signal: controller.signal }).catch(() => null),
      ledgerRequest<{ items: GatewayLinkItem[] }>("/api/finance/accounting/gateway-links", { signal: controller.signal }).catch(() => ({ items: [] })),
      ...["EXPENSE_RECOGNIZED", "EXPENSE_PAYMENT"].map(eventType => ledgerRequest<RulePreview>(
        `/api/finance/accounting/settings?view=preview&eventType=${eventType}&date=${ledgerToday()}`, { signal: controller.signal })),
    ]).then(([preparation, opening, mode, gateways, ...rules]) => {
      if (controller.signal.aborted) return;
      setData(preparation);
      setOpeningData(opening);
      setOpeningPublished(!!opening);
      setModeInfo(mode);
      setGatewayLinks(gateways?.items ?? []);
      setChecks(rules);
    }).catch(e => {
      if (!controller.signal.aborted) { setData(null); setChecks([]); setError(e.message); }
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [refresh]);

  function reload(message = "") { setNotice(message); setError(""); setLoading(true); setRefresh(value => value + 1); }
  const linked = (source: { id: string }, type: "costCenterId" | "bankAccountId") => data?.accounts.find(account =>
    account.id === data.links.find(link => link[type] === source.id)?.accountId);
  const missingCenters = data?.centers.filter(center => !usable(linked(center, "costCenterId"), ["EXPENSE", "ASSET"])).length ?? 0;
  const missingBanks = data?.banks.filter(bank => bank.currency !== "MXN" || !usable(linked(bank, "bankAccountId"), ["ASSET"])).length ?? 0;
  const operationsReady = checks.length === 2 && checks.every(check => check.rule && check.blockers.length === 0
    && check.entries.some(entry => entry.role === "PAYABLE"));
  const prepared = !!data && !data.truncated && data.accounts.length > 0 && data.centers.length > 0 && data.banks.length > 0
    && !missingCenters && !missingBanks && operationsReady && openingPublished;

  return <div className="container mx-auto max-w-6xl space-y-8 px-4 py-6 sm:px-6">
    <header>
      <Link href="/dashboard/finance/control-interno" className="text-sm text-muted-foreground underline underline-offset-4">Volver a Cierre y control</Link>
      <h1 className="mt-4 text-2xl font-semibold tracking-tight">Preparar contabilidad</h1>
      <p className="mt-2 max-w-prose text-sm text-muted-foreground">Conecta tus partidas y bancos con sus cuentas contables. Después, Pulso podrá generar las pólizas desde los gastos aprobados y los pagos confirmados en tesorería.</p>
      <p className="mt-2 max-w-prose text-sm">Esta preparación la revisa el responsable contable. Tu equipo sigue usando Gastos y Pagos, con una sola captura.</p>
    </header>
    <nav aria-label="Preparación contable" className="flex flex-wrap gap-x-5 gap-y-3 border-y py-4 text-sm">
      <a href="#preparation-mode" className="underline underline-offset-4">Modo contable</a>
      <a href="#preparation-sources" className="underline underline-offset-4">Partidas y bancos</a>
      <a href="#preparation-gateways" className="underline underline-offset-4">Pasarelas TPV / Apps</a>
      <a href="#preparation-operations" className="underline underline-offset-4">Cuentas por operación</a>
      <a href="#preparation-opening" className="underline underline-offset-4">Saldos iniciales</a>
      <a href="#preparation-example" className="underline underline-offset-4">Ver un gasto</a>
    </nav>
    {notice && <p role="status" className="text-sm">{notice}</p>}
    {error && <div role="alert" className="space-y-3"><p className="max-w-prose text-sm text-destructive">{error}</p>
      <p className="max-w-prose text-sm text-muted-foreground">No se pudo comprobar la preparación. Puedes continuar con tus gastos y pagos habituales; solicita al administrador que revise la habilitación y tus permisos si el problema persiste.</p>
      <Button variant="outline" onClick={() => reload()}>Volver a consultar preparación</Button></div>}
    {loading && <p role="status" className="text-sm text-muted-foreground">Revisando partidas, bancos y configuración…</p>}
    {data && !error && <>
      <section aria-labelledby="preparation-status" className="space-y-3 bg-muted/50 p-4 sm:p-5">
        <h2 id="preparation-status" className="text-lg font-semibold">{prepared ? "Configuración de gastos y pagos preparada" : "Lo que falta revisar"}</h2>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          {data.accounts.length === 0 && <li><a href="#preparation-accounts" className="underline underline-offset-4" onClick={() => setShowAccounts(true)}>Añadir las cuentas del catálogo contable.</a></li>}
          {!data.centers.length && <li>Registra las partidas en el catálogo de centros de costo existente.</li>}
          {missingCenters > 0 && <li><a href="#preparation-sources" className="underline underline-offset-4">Revisar {missingCenters} partida(s) sin cuenta utilizable hoy.</a></li>}
          {!data.banks.length && <li><Link href="/dashboard/finance/settings/bank-accounts" className="underline underline-offset-4">Registrar las cuentas bancarias propias.</Link></li>}
          {missingBanks > 0 && <li><a href="#preparation-banks" className="underline underline-offset-4">Revisar {missingBanks} banco(s) sin cuenta utilizable en MXN.</a></li>}
          {!operationsReady && <li><a href="#preparation-operations" className="underline underline-offset-4">Revisar las cuentas de reconocimiento y pago de gastos.</a></li>}
          {!openingPublished && <li><a href="#preparation-opening" className="underline underline-offset-4">Preparar fecha de arranque y saldos iniciales con su respaldo.</a></li>}
          {data.truncated && <li>El catálogo supera el límite de esta vista. La revisión está incompleta; solicita una revisión administrativa del catálogo.</li>}
          {prepared && <li>Los vínculos, cuentas básicas y apertura están registrados. Revisa un gasto para comprobar sus datos e impuestos.</li>}
        </ul>
        <p className="text-sm font-medium">{data.postingEnabled ? "La contabilización automática está habilitada en este entorno." : "La contabilización automática está deshabilitada en este entorno."}</p>
        <p className="max-w-prose text-sm text-muted-foreground">
          {modeInfo
            ? `Modo actual de la empresa: ${MODE_LABELS[modeInfo.mode]}. Compras, gastos, ventas, liquidaciones, órdenes de servicio, nómina, caja chica e inventario se configuran desde esta pantalla.`
            : "Configura tus vínculos, reglas por operación y apertura contable antes de habilitar el módulo."}
        </p>
      </section>
      {modeInfo && (
        <AccountingModeCard
          modeInfo={modeInfo}
          openingPublished={openingPublished}
          canManage={data.canPublishOpening}
          onDone={message => reload(message)}
        />
      )}
      <section id="preparation-sources" aria-labelledby="sources-heading" className="scroll-mt-24 space-y-5">
        <div><h2 id="sources-heading" className="text-xl font-semibold">Partidas y bancos que ya utilizas</h2>
          <p className="mt-1 max-w-prose text-sm text-muted-foreground">Elige la cuenta correspondiente a cada partida. Pulso conservará también la sucursal y el centro de costo del gasto.</p></div>
        {!data.centers.length ? <p className="text-sm">No hay partidas activas. Se reutiliza el catálogo de centros de costo del control interno.</p>
          : <div className="divide-y">{data.centers.map(center => <SourceMapping key={center.id} id={center.id}
            label={`${center.code} · ${center.name}`} hint={center.accountingLine ?? "Sin clasificación contable operativa"}
            type="costCenterId" accounts={data.accounts} current={linked(center, "costCenterId")}
            onDone={() => reload(`Cuenta vinculada a ${center.name}. Las pólizas anteriores conservan su cuenta.`)}/>)}</div>}
        <div id="preparation-banks" className="scroll-mt-24 border-t pt-5">
          <h3 className="text-lg font-semibold">Bancos de tesorería</h3>
          <p className="mt-1 max-w-prose text-sm text-muted-foreground">Cada corrida tomará la cuenta contable vinculada a su banco de origen. Se conservan sus usos de recepción, dispersión o mixto.</p>
          {!data.banks.length ? <p className="mt-4 text-sm">No hay bancos activos. <Link className="underline underline-offset-4" href="/dashboard/finance/settings/bank-accounts">Registrar banco propio</Link></p>
            : <div className="mt-3 divide-y">{data.banks.map(bank => <SourceMapping key={bank.id} id={bank.id}
              label={`${bank.label} · ${bank.lastFour}`} type="bankAccountId" accounts={data.accounts} current={linked(bank, "bankAccountId")}
              hint={`${{ RECEPCION: "Recepción", DISPERSION: "Dispersión", MIXTO: "Mixto" }[bank.purpose]} · ${bank.currency}`}
              disabled={bank.currency !== "MXN"} onDone={() => reload(`Cuenta vinculada a ${bank.label}.`)}/>)}</div>}
        </div>
        <div id="preparation-gateways" className="scroll-mt-24 border-t pt-5 space-y-3">
          <div>
            <h3 className="text-lg font-semibold">Pasarelas y terminales (TPV / Apps)</h3>
            <p className="mt-1 max-w-prose text-sm text-muted-foreground">Vincula cada adquirente o plataforma de delivery con su cuenta puente por cobrar para conciliar cortes y liquidaciones.</p>
          </div>
          <div className="divide-y">
            {ACQUIRERS.map(([acquirer, label, defaultDest]) => {
              const currentLink = gatewayLinks.find(g => g.gatewayAcquirer === acquirer);
              const currentAcc = data.accounts.find(a => a.id === currentLink?.accountId);
              return (
                <GatewayMapping
                  key={acquirer}
                  acquirer={acquirer}
                  label={label}
                  defaultDestination={currentLink?.salesDestination ?? defaultDest}
                  accounts={data.accounts}
                  current={currentAcc}
                  onDone={() => reload(`Pasarela ${label} vinculada a su cuenta contable.`)}
                />
              );
            })}
          </div>
        </div>
        <details id="preparation-accounts" open={showAccounts} onToggle={e => setShowAccounts(e.currentTarget.open)} className="scroll-mt-24 border-t pt-4">
          <summary className="cursor-pointer text-sm font-medium">Catálogo de cuentas contables · {data.accounts.length} cuenta(s)</summary>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-prose text-sm text-muted-foreground">Si ya tienes un catálogo, utiliza sus códigos y nombres. Añadir una cuenta aquí no crea otro centro de costo ni una cuenta bancaria.</p>
            <AccountingTemplateDialog existingCount={data.accounts.length} onApplied={msg => reload(msg)} />
          </div>
          {data.accounts.length > 0 && <ul aria-label="Cuentas del catálogo" className="mt-3 max-h-72 divide-y overflow-y-auto rounded-md border text-sm">
            {data.accounts.map(account => (
              <AccountRow key={account.id} account={account} onDone={msg => reload(msg)} />
            ))}
          </ul>}
          <AccountForm onDone={() => reload("Cuenta contable añadida. Ya puedes vincularla con su partida o banco.")}/>
        </details>
      </section>
      <div id="preparation-operations" className="scroll-mt-24"><GuidedAccountingRules accounts={data.accounts} onDone={() => reload()}/></div>
      <AccountingLegalEntities onChanged={msg => reload(msg)} />
      <section id="preparation-opening" aria-labelledby="initial-heading" className="scroll-mt-24 space-y-3 border-t pt-6">
        <h2 id="initial-heading" className="text-xl font-semibold">Fecha de arranque y saldos iniciales</h2>
        <p className="max-w-prose text-sm text-muted-foreground">Prepara con el responsable contable los saldos de bancos, caja, obligaciones y capital, y la balanza o documento que los respalda. La apertura fija los saldos al cierre de la fecha elegida; los movimientos contables comienzan después de ese día.</p>
        <p className="text-sm">{openingPublished ? "La empresa ya tiene una apertura publicada." : "Todavía no hay una apertura publicada."}</p>
        <Button variant="outline" onClick={() => setShowOpening(value => !value)} aria-expanded={showOpening}>
          {showOpening ? "Cerrar saldos iniciales" : openingPublished ? "Consultar apertura publicada" : "Preparar saldos con el responsable contable"}</Button>
        {showOpening && renderOpening(data.accounts, message => reload(message), setError, data.canPublishOpening, openingData)}
      </section>
      <ExpenseExample key={refresh} expenses={data.expenses}/>
    </>}
    {!data && !loading && <section className="space-y-2 text-sm">
      <h2 className="text-lg font-semibold">Qué necesitas para preparar la contabilidad</h2>
      <p className="max-w-prose text-muted-foreground">Tus partidas y bancos existentes, el catálogo de cuentas revisado por el responsable contable y los saldos de arranque con su respaldo. Al habilitar la preparación, podrás revisar cada vínculo aquí.</p>
    </section>}
  </div>;
}

function SourceMapping({ id, label, hint, type, accounts, current, disabled, onDone }: {
  id: string; label: string; hint: string; type: "costCenterId" | "bankAccountId"; accounts: Account[];
  current?: Account; disabled?: boolean; onDone: () => void;
}) {
  const [selected, setSelected] = useState(current?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { setSelected(current?.id ?? ""); }, [current?.id]);
  const kinds = type === "bankAccountId" ? ["ASSET"] : ["EXPENSE", "ASSET"];
  async function save(e: React.FormEvent) {
    e.preventDefault(); setError(""); setBusy(true);
    try {
      await ledgerRequest("/api/finance/accounting/preparation", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "link", input: { accountId: selected, [type]: id } }) });
      onDone();
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo guardar el vínculo."); }
    finally { setBusy(false); }
  }
  return <form onSubmit={save} aria-label={`Vincular ${label}`} className="grid items-start gap-3 py-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
    <div className="min-w-0"><p className="break-words text-sm font-medium">{label}</p><p className="mt-1 text-xs text-muted-foreground">{hint}</p>
      <p className="mt-1 text-xs">{disabled ? "La primera versión contable utiliza MXN." : usable(current, kinds) ? "Cuenta vinculada y utilizable hoy" : "Falta una cuenta vinculada utilizable hoy"}</p></div>
    <div className="grid min-w-0 gap-1 text-sm"><label htmlFor={`source-${id}`}>Cuenta contable para {label}</label>
      <select id={`source-${id}`} className={control} value={selected} disabled={busy || disabled} onChange={e => setSelected(e.target.value)} required>
        <option value="">Selecciona una cuenta</option>
        {accounts.filter(account => usable(account, kinds) || account.id === current?.id).map(account => <option key={account.id} value={account.id} disabled={!usable(account, kinds)}>
          {account.code} · {account.name}{usable(account, kinds) ? "" : " · requiere revisión"}</option>)}
      </select>
      {error && <span role="alert" className="text-destructive">{error}</span>}
    </div>
    <Button className="md:mt-6" variant="outline" type="submit" disabled={busy || disabled || !selected || selected === current?.id}>
      {busy ? "Guardando…" : "Guardar vínculo"}</Button>
  </form>;
}

function AccountForm({ onDone }: { onDone: () => void }) {
  const [kind, setKind] = useState("EXPENSE");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); const form = e.currentTarget, fields = new FormData(form); setBusy(true); setError("");
    const satGroupCode = String(fields.get("satGroupCode") ?? "").trim() || null;
    const cashFlowRole = String(fields.get("cashFlowRole") ?? "").trim() || null;
    try {
      await ledgerRequest("/api/finance/accounting/preparation", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "account", input: { code: fields.get("code"), name: fields.get("name"), kind,
          normalBalance: fields.get("normalBalance"), validFrom: fields.get("validFrom"),
          satGroupCode, cashFlowRole, active: true, postable: true } }) });
      form.reset(); onDone();
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo añadir la cuenta."); }
    finally { setBusy(false); }
  }
  return <form onSubmit={save} aria-label="Añadir cuenta contable" className="mt-4 space-y-4">
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="grid gap-1 text-sm">Código de cuenta<Input name="code" required maxLength={32}/></label>
      <label className="grid gap-1 text-sm">Nombre de cuenta<Input name="name" required maxLength={160}/></label>
      <label className="grid gap-1 text-sm">Tipo de cuenta<select name="kind" className={control} value={kind} onChange={e => setKind(e.target.value)}>
        <option value="EXPENSE">Gasto o costo</option><option value="ASSET">Activo (banco, caja, equipo…)</option>
        <option value="LIABILITY">Pasivo (obligaciones por pagar)</option><option value="EQUITY">Capital</option><option value="INCOME">Ingreso</option>
      </select></label>
      <label className="grid gap-1 text-sm">Naturaleza del saldo<select key={kind} name="normalBalance" className={control} defaultValue={["ASSET", "EXPENSE"].includes(kind) ? "DEBIT" : "CREDIT"}>
        <option value="DEBIT">Deudora</option><option value="CREDIT">Acreedora</option></select></label>
      <label className="grid gap-1 text-sm">Código agrupador SAT (Anexo 24)
        <Input name="satGroupCode" placeholder="Ej. 102.01 o 601.01" pattern="^\d{3}(\.\d{2})?$" maxLength={6}/></label>
      <label className="grid gap-1 text-sm">Rol en Flujo de Efectivo
        <select name="cashFlowRole" className={control} defaultValue="">
          <option value="">Sin clasificar (heurística)</option>
          <option value="CASH">Efectivo / Banco (CASH)</option>
          <option value="OPERATING">Operación (OPERATING)</option>
          <option value="INVESTING">Inversión (INVESTING)</option>
          <option value="FINANCING">Financiamiento (FINANCING)</option>
          <option value="NONE">No aplica / Puente (NONE)</option>
        </select></label>
      <label className="grid gap-1 text-sm">Cuenta vigente desde<DateInput className={control} name="validFrom" defaultValue={ledgerToday()} required/></label>
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <Button variant="outline" type="submit" disabled={busy}>{busy ? "Añadiendo…" : "Añadir cuenta contable"}</Button>
  </form>;
}

function AccountingModeCard({ modeInfo, openingPublished, canManage, onDone }: {
  modeInfo: ModeInfo; openingPublished: boolean; canManage: boolean; onDone: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [disabling, setDisabling] = useState(false);
  const [reason, setReason] = useState("");

  async function activate(targetMode: "COMPARISON" | "ACTIVE") {
    setBusy(true); setError("");
    try {
      await ledgerRequest("/api/finance/accounting/mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "ACTIVATE", mode: targetMode, postingEnabled: true, reviewEnabled: true, requireOpening: true }),
      });
      onDone(`Modo contable actualizado a ${MODE_LABELS[targetMode]}.`);
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo cambiar el modo contable."); }
    finally { setBusy(false); }
  }

  async function disable(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      await ledgerRequest("/api/finance/accounting/mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "DISABLE", reason }),
      });
      setDisabling(false); setReason("");
      onDone("Contabilidad desactivada para esta empresa. El historial de pólizas se conserva intacto.");
    } catch (err) { setError(err instanceof Error ? err.message : "No se pudo desactivar la contabilidad."); }
    finally { setBusy(false); }
  }

  return (
    <section id="preparation-mode" aria-labelledby="mode-heading" className="scroll-mt-24 space-y-3 rounded-lg border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="mode-heading" className="text-lg font-semibold">Estado del módulo contable</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Modo actual: <span className="font-medium text-foreground">{MODE_LABELS[modeInfo.mode]}</span>
            {modeInfo.disableReason && modeInfo.mode === "DISABLED" ? ` · Motivo: ${modeInfo.disableReason}` : ""}
          </p>
        </div>
        {canManage && (
          <div className="flex flex-wrap gap-2">
            {modeInfo.mode !== "COMPARISON" && (
              <Button variant="outline" size="sm" disabled={busy || !openingPublished} onClick={() => void activate("COMPARISON")}>
                Activar comparación paralela
              </Button>
            )}
            {modeInfo.mode !== "ACTIVE" && (
              <Button variant="default" size="sm" disabled={busy || !openingPublished} onClick={() => void activate("ACTIVE")}>
                Activar modo completo
              </Button>
            )}
            {modeInfo.mode !== "DISABLED" && (
              <Button variant="outline" size="sm" disabled={busy} onClick={() => setDisabling(v => !v)}>
                {disabling ? "Cancelar pausa" : "Pausar contabilidad"}
              </Button>
            )}
          </div>
        )}
      </div>
      {!openingPublished && modeInfo.mode === "DISABLED" && (
        <p className="text-xs text-muted-foreground">Publica los saldos iniciales de apertura para poder activar el modo de comparación o activo.</p>
      )}
      {!canManage && (
        <p className="text-xs text-muted-foreground">Cambiar el modo contable requiere perfil OWNER o SUPER_ADMIN.</p>
      )}
      {disabling && (
        <form onSubmit={disable} className="space-y-3 rounded-md border bg-muted/40 p-3">
          <label className="block space-y-1 text-sm font-medium">
            Motivo de desactivación (mínimo 5 caracteres)
            <Input value={reason} minLength={5} maxLength={500} required disabled={busy} onChange={e => setReason(e.target.value)} placeholder="Ej. Revisión con despacho contable externo" />
          </label>
          <Button type="submit" variant="destructive" size="sm" disabled={busy || reason.trim().length < 5}>
            {busy ? "Desactivando…" : "Confirmar pausa contable"}
          </Button>
        </form>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </section>
  );
}

function GatewayMapping({ acquirer, label, defaultDestination, accounts, current, onDone }: {
  acquirer: string; label: string; defaultDestination: "CARD" | "PLATFORM" | "OTHER";
  accounts: Account[]; current?: Account; onDone: () => void;
}) {
  const [selected, setSelected] = useState(current?.id ?? "");
  const [destination, setDestination] = useState<"CARD" | "PLATFORM" | "OTHER">(defaultDestination);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { setSelected(current?.id ?? ""); }, [current?.id]);
  useEffect(() => { setDestination(defaultDestination); }, [defaultDestination]);
  const eligible = accounts.filter(a => usable(a, ["ASSET"]) || a.id === current?.id);

  async function save(e: React.FormEvent) {
    e.preventDefault(); setError(""); setBusy(true);
    try {
      await ledgerRequest("/api/finance/accounting/gateway-links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: selected, gatewayAcquirer: acquirer, salesDestination: destination }),
      });
      onDone();
    } catch (err) { setError(err instanceof Error ? err.message : "No se pudo guardar el vínculo de pasarela."); }
    finally { setBusy(false); }
  }

  return (
    <form onSubmit={save} className="grid items-end gap-3 py-3 md:grid-cols-[minmax(0,1fr)_9rem_minmax(0,1fr)_auto]">
      <div className="min-w-0">
        <p className="text-sm font-medium">{label}</p>
        <p className="text-xs text-muted-foreground">{current ? `Vinculada a ${current.code}` : "Sin cuenta puente"}</p>
      </div>
      <label className="grid gap-1 text-xs text-muted-foreground">Destino
        <select className={control} value={destination} disabled={busy} onChange={e => setDestination(e.target.value as "CARD" | "PLATFORM" | "OTHER")}>
          <option value="CARD">Tarjeta TPV</option>
          <option value="PLATFORM">Plataforma</option>
          <option value="OTHER">Otro cobro</option>
        </select>
      </label>
      <label className="grid gap-1 text-xs text-muted-foreground">Cuenta por cobrar (Activo)
        <select className={control} value={selected} disabled={busy} onChange={e => setSelected(e.target.value)}>
          <option value="">Selecciona una cuenta</option>
          {eligible.map(acc => (
            <option key={acc.id} value={acc.id}>{acc.code} · {acc.name}</option>
          ))}
        </select>
      </label>
      <Button type="submit" variant="outline" size="sm" disabled={busy || !selected || (selected === current?.id && destination === defaultDestination)}>
        {busy ? "Guardando…" : "Guardar"}
      </Button>
      {error && <p role="alert" className="text-xs text-destructive md:col-span-4">{error}</p>}
    </form>
  );
}

function AccountRow({ account, onDone }: { account: Account; onDone: (message: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(account.name);
  const [satGroupCode, setSatGroupCode] = useState(account.satGroupCode ?? "");
  const [cashFlowRole, setCashFlowRole] = useState(account.cashFlowRole ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    setName(account.name);
    setSatGroupCode(account.satGroupCode ?? "");
    setCashFlowRole(account.cashFlowRole ?? "");
  }, [account.name, account.satGroupCode, account.cashFlowRole]);

  async function patchAccount(patch: Record<string, unknown>, message: string) {
    setBusy(true); setError("");
    try {
      await ledgerRequest("/api/finance/accounting/preparation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "updateAccount", input: { id: account.id, patch } }),
      });
      setEditing(false);
      onDone(message);
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo actualizar la cuenta."); }
    finally { setBusy(false); }
  }

  const normalizedSat = satGroupCode.trim() || null;
  const normalizedRole = cashFlowRole.trim() || null;
  const hasChanges =
    name.trim() !== account.name ||
    normalizedSat !== (account.satGroupCode ?? null) ||
    normalizedRole !== (account.cashFlowRole ?? null);

  return (
    <li className="px-3 py-2 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 flex flex-wrap items-center gap-1.5">
          <span>
            <span className="font-mono text-xs">{account.code}</span> · {account.name}
            {account.active ? "" : " · inactiva"}
            {account.postable ? "" : " · acumulativa"}
          </span>
          {account.satGroupCode && (
            <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
              SAT {account.satGroupCode}
            </span>
          )}
          {account.cashFlowRole ? (
            <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
              {CASH_FLOW_ROLE_LABELS[account.cashFlowRole] ?? account.cashFlowRole}
            </span>
          ) : (
            <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[11px] text-amber-700 dark:text-amber-400">
              Flujo sin clasificar
            </span>
          )}
        </span>
        <div className="flex items-center gap-1.5">
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setEditing(v => !v)}>
            {editing ? "Cancelar" : "Editar"}
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void patchAccount({ active: !account.active }, account.active ? `Cuenta ${account.code} desactivada.` : `Cuenta ${account.code} reactivada.`)}>
            {account.active ? "Desactivar" : "Reactivar"}
          </Button>
        </div>
      </div>
      {editing && (
        <div className="flex flex-wrap items-end gap-2 pt-1">
          <label className="grid gap-1 text-xs text-muted-foreground">
            Nombre
            <Input value={name} maxLength={160} disabled={busy} onChange={e => setName(e.target.value)} className="h-8 w-56" />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            Código SAT
            <Input value={satGroupCode} placeholder="102.01" maxLength={6} disabled={busy} onChange={e => setSatGroupCode(e.target.value)} className="h-8 w-24 font-mono" />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            Rol Flujo
            <select value={cashFlowRole} disabled={busy} onChange={e => setCashFlowRole(e.target.value)} className="h-8 rounded-md border border-input bg-background px-2 text-xs">
              <option value="">Sin clasificar</option>
              <option value="CASH">Efectivo / Banco</option>
              <option value="OPERATING">Operación</option>
              <option value="INVESTING">Inversión</option>
              <option value="FINANCING">Financiamiento</option>
              <option value="NONE">No aplica / Puente</option>
            </select>
          </label>
          <Button
            type="button"
            size="sm"
            disabled={busy || !name.trim() || !hasChanges}
            onClick={() =>
              void patchAccount(
                { name: name.trim(), satGroupCode: normalizedSat, cashFlowRole: normalizedRole },
                `Cuenta ${account.code} actualizada.`,
              )
            }
          >
            Guardar
          </Button>
        </div>
      )}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </li>
  );
}

function ExpenseExample({ expenses }: { expenses: Preparation["expenses"] }) {
  const [selected, setSelected] = useState("");
  const [preview, setPreview] = useState<ExpensePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function show(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setPreview(null); setError("");
    try { setPreview(await ledgerRequest<ExpensePreview>(`/api/finance/accounting/preparation?expenseId=${selected}`)); }
    catch (e) { setError(e instanceof Error ? e.message : "No se pudo revisar el gasto."); }
    finally { setBusy(false); }
  }
  return <section id="preparation-example" aria-labelledby="example-heading" className="scroll-mt-24 space-y-4 border-t pt-6">
    <div><h2 id="example-heading" className="text-xl font-semibold">Comprueba cómo se registra un gasto</h2>
      <p className="mt-1 max-w-prose text-sm text-muted-foreground">Elige un gasto existente para consultar sus cuentas o lo que falta resolver. Esta consulta no publica pólizas ni cambia el gasto.</p></div>
    {!expenses.length ? <p className="text-sm">Todavía no hay gastos para revisar. <Link href="/dashboard/finance/expenses" className="underline underline-offset-4">Ir a Gastos</Link></p>
      : <form onSubmit={show} className="flex flex-wrap items-end gap-3">
        <div className="grid min-w-0 flex-1 gap-1 text-sm"><label htmlFor="accounting-example-expense">Gasto existente (hasta 30 disponibles)</label>
          <select id="accounting-example-expense" className={control} required value={selected} disabled={busy} onChange={e => { setSelected(e.target.value); setPreview(null); setError(""); }}>
            <option value="">Selecciona un gasto</option>{expenses.map(expense => <option key={expense.id} value={expense.id}>
              {expense.description} · {ledgerMoney(expense.amountCents)}</option>)}</select></div>
        <Button type="submit" variant="outline" disabled={busy || !selected}>{busy ? "Consultando…" : "Ver efecto contable"}</Button>
      </form>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {preview && <div role="status" className="space-y-3 text-sm">
      <p className="font-medium">{preview.description} · {preview.date ?? "Sin fecha contable"}</p>
      {preview.reason ? <p>Falta resolver: {preview.reason}</p> : <>
        <p>{preview.published ? "Este gasto ya tiene una póliza publicada. Estas son sus cuentas conservadas." : "Con la configuración actual se utilizarían estas cuentas al reconocer el gasto:"}</p>
        <div className="overflow-x-auto"><table className="w-full min-w-80 text-sm">
          <caption className="sr-only">Cuentas e importes del reconocimiento del gasto</caption>
          <thead className="bg-muted/50"><tr><th scope="col" className="p-3 text-left">Cuenta</th><th scope="col" className="p-3 text-right">Cargo MXN</th><th scope="col" className="p-3 text-right">Abono MXN</th></tr></thead>
          <tbody>{preview.lines.map((line, index) => <tr key={index} className="border-b"><td className="p-3">{line.accountCode} · {line.accountName}</td>
            <td className="p-3 text-right tabular-nums">{ledgerMoney(line.debitCents)}</td><td className="p-3 text-right tabular-nums">{ledgerMoney(line.creditCents)}</td></tr>)}</tbody>
        </table></div>
        <p className="max-w-prose text-muted-foreground">Reconocer registra el gasto o activo y lo que se debe. Al confirmar el pago en tesorería se reduce esa obligación y el saldo contable del banco elegido. El gasto se registra una sola vez.</p>
      </>}
    </div>}
  </section>;
}
