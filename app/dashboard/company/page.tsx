"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiErrorMessage } from "@/lib/api/error";
import { ConfigHistory } from "@/components/company/config-history";

type CompanyDetails = { name: string; taxId: string | null; canEdit: boolean };
export default function CompanyPage() {
  const [company, setCompany] = useState<CompanyDetails | null>(null);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [historyVersion, setHistoryVersion] = useState(0);
  const load = useCallback(async () => {
    setPending(true); setError("");
    try {
      const response = await fetch("/api/company");
      const body = await response.json();
      if (!response.ok || !body.success) throw new Error(apiErrorMessage(body, "No se pudo cargar la empresa."));
      setCompany(body.data);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo cargar la empresa."); }
    finally { setPending(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!company?.canEdit || pending) return;
    setPending(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/company", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: company.name, taxId: company.taxId ?? "" }),
      });
      const body = await response.json();
      if (!response.ok || !body.success) throw new Error(apiErrorMessage(body, "No se pudieron guardar los datos."));
      setCompany(body.data); setMessage("Datos de empresa guardados.");
      setHistoryVersion(version => version + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudieron guardar los datos."); }
    finally { setPending(false); }
  }
  return <div className="mx-auto w-full max-w-3xl space-y-6 py-6">
    <header><h1 className="text-2xl font-semibold tracking-tight">Empresa</h1>
      <p className="mt-1 text-sm text-muted-foreground">Datos generales de tu compañía.</p></header>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {!company ? <div aria-busy={pending}>{pending ? <p role="status">Cargando empresa...</p> :
      <Button onClick={() => void load()} variant="outline">Reintentar</Button>}</div> :
      <form onSubmit={save} aria-busy={pending} className="space-y-4 rounded-lg border bg-card p-6">
        <div className="space-y-2"><Label htmlFor="company-name">Nombre de la empresa</Label>
          <Input id="company-name" required minLength={2} value={company.name} disabled={pending} readOnly={!company.canEdit}
            onChange={event => { setCompany({ ...company, name: event.target.value }); setMessage(""); }} /></div>
        <div className="space-y-2"><Label htmlFor="company-tax-id">RFC (opcional)</Label>
          <Input id="company-tax-id" value={company.taxId ?? ""} disabled={pending} readOnly={!company.canEdit}
            onChange={event => { setCompany({ ...company, taxId: event.target.value }); setMessage(""); }} /></div>
        {company.canEdit ? <Button type="submit" disabled={pending}>{pending ? "Guardando..." : "Guardar datos"}</Button> :
          <p className="text-sm text-muted-foreground">Tienes acceso de consulta.</p>}
        <p role="status" aria-live="polite" className="text-sm text-muted-foreground">{message}</p>
      </form>}
    {company && <ConfigHistory scope="company" refreshKey={historyVersion} />}
    <nav aria-label="Configuración de empresa" className="flex flex-wrap gap-4 text-sm">
      <Link className="underline underline-offset-4" href="/dashboard/company/operating-config">Configuración operativa y fiscal</Link>
      <Link className="underline underline-offset-4" href="/dashboard/company/branches">Sucursales</Link>
    </nav>
  </div>;
}
