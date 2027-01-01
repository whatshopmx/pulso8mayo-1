"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

type Account = { id: string; code: string; name: string; entity: string; entityId: string };
const pesos = (value:string) => new Intl.NumberFormat("es-MX",{style:"currency",currency:"MXN"}).format(Number(value)/100);
type Data = { active: (Account & {eligible:boolean;balance:string;reserved?:string;available?:string;blocked:boolean;countedAt?:string}) | null;
  options: Account[]; canManage: boolean; posting:boolean };

export function TreasuryCashSource({branchId}: {branchId:string}) {
  const url = "/api/finance/treasury/cash-sources?branchId=" + encodeURIComponent(branchId);
  const [data,setData] = useState<Data>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [attempt,setAttempt] = useState(0);

  useEffect(()=>{
    const controller = new AbortController();
    fetch(url,{signal:controller.signal,cache:"no-store"}).then(r=>r.json()).then(result=>{
      if (controller.signal.aborted) return;
      if (result.success) setData(result.data);
      else setError(result.error?.message || "No se pudo consultar la caja.");
    }).catch(()=>{if(!controller.signal.aborted) setError("No se pudo consultar la caja.")});
    return ()=>controller.abort();
  },[url,attempt]);

  async function change(body:object) {
    setBusy(true);
    setError("");
    try {
      const result = await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}).then(r=>r.json());
      if(result.success) setData(result.data);
      else setError(result.error?.message || "Verifica el vínculo antes de reintentar.");
    } catch {setError("No se pudo confirmar el cambio. Actualiza para verificar el vínculo.")}
    finally {setBusy(false)}
  }

  const active = data?.active;
  return <section aria-label="Caja general" className="space-y-3 rounded-lg border p-4 text-sm">
    <h2 className="font-semibold">Caja general de la sucursal</h2>
    {!data && !error && <p role="status">Consultando caja…</p>}
    {error && <div role="alert">{error} <Button variant="outline" onClick={()=>{
      setError("");setData(undefined);setAttempt(n=>n+1);
    }}>Actualizar</Button></div>}
    {active ? <div className="flex flex-wrap items-center justify-between gap-3">
      <p>{active.code} · {active.name} · {active.entity}
        {!active.eligible && <span className="block text-warning-text">La cuenta dejó de ser elegible.</span>}
      </p>
      {data?.canManage && <Button disabled={busy} variant="outline" onClick={()=>{
        if(confirm("¿Desvincular esta caja conservando su historial?")) void change({action:"disable",sourceId:active.id});
      }}>Desvincular</Button>}
    </div> : data && (data.options.length ? <form className="flex flex-wrap items-end gap-3" onSubmit={e=>{
      e.preventDefault();
      const option=data.options.find(o=>o.id===new FormData(e.currentTarget).get("account"));
      if(option) void change({action:"link",accountId:option.id,entityId:option.entityId});
    }}>
      <label className="grid min-w-0 gap-1">Cuenta contable de efectivo
        <select required name="account" className="min-h-11 w-full rounded-md border bg-background px-2" defaultValue="">
          <option value="">Selecciona la cuenta</option>
          {data.options.map(o=><option key={o.id} value={o.id}>{o.code} · {o.name} · {o.entity}</option>)}
        </select>
      </label>
      <Button className="h-11" disabled={busy}>Vincular caja</Button>
    </form> : <p>Sin caja vinculada. Revisa la cuenta de efectivo de ventas en Contabilidad con un administrador.</p>)}
    {active && <>
      <div className="flex flex-wrap gap-x-6 gap-y-2 tabular-nums">
        <span>Saldo contable · {pesos(active.balance)}</span>
        {active.reserved != null && <span>Comprometido · {pesos(active.reserved)}</span>}
        <strong>Disponible · {data.posting && active.available != null ? pesos(active.available) : "Sin confirmar"}</strong>
      </div>
      {active.blocked ? <p role="alert">Revisa movimientos sin asignar o posteriores al corte antes de usar la caja.</p>
        : !data.posting ? <p>Publicación contable desactivada.</p>
        : active.countedAt ? <p>Apertura conciliada el {new Date(active.countedAt).toLocaleString("es-MX")}</p>
        : active.eligible && data.canManage && <form className="flex flex-wrap items-end gap-3" onSubmit={e=>{
          e.preventDefault();
          const form=new FormData(e.currentTarget);
          if(confirm("¿Confirmar el conteo físico de apertura? Se conservará en el historial."))
            void change({action:"open",sourceId:active.id,countedCents:Math.round(Number(form.get("amount"))*100),evidence:form.get("evidence")});
        }}>
          <label className="grid gap-1">Conteo físico (MXN)
            <input required type="number" min="0" step="0.01" name="amount" className="h-11 rounded-md border px-3"/>
          </label>
          <label className="grid gap-1">Folio del arqueo
            <input required minLength={4} maxLength={160} name="evidence" className="h-11 rounded-md border px-3"/>
          </label>
          <Button className="h-11" disabled={busy}>Registrar apertura</Button>
        </form>}
    </>}
    <p className="text-muted-foreground">El vínculo identifica la cuenta contable. Los pagos en efectivo siguen desactivados.</p>
  </section>;
}
