"use client";

import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ledgerToday } from "@/components/finance/accounting-types";

interface ExportLegalEntity {
  id: string;
  rfc: string | null;
  razonSocial: string;
  isDefault: boolean;
  active: boolean;
}

const FISCAL_FORMATS = new Set<ExportFormat>([
  "contpaqi_txt",
  "coi_csv",
  "sat_catalogo_xml",
  "sat_balanza_xml",
]);

type ExportFormat =
  | "csv"
  | "pdf"
  | "contpaqi_txt"
  | "coi_csv"
  | "sat_catalogo_xml"
  | "sat_balanza_xml";

const EXPORT_FORMATS: { value: ExportFormat; label: string; ext: string }[] = [
  { value: "csv", label: "Expediente completo (CSV con SAT + UUID)", ext: "csv" },
  { value: "pdf", label: "Resumen ejecutivo de cierre (PDF)", ext: "pdf" },
  { value: "contpaqi_txt", label: "CONTPAQi Contabilidad — Pólizas (.txt)", ext: "txt" },
  { value: "coi_csv", label: "Aspel COI — Pólizas (.csv)", ext: "csv" },
  { value: "sat_catalogo_xml", label: "SAT Anexo 24 v1.3 — Catálogo de Cuentas (.xml)", ext: "xml" },
  { value: "sat_balanza_xml", label: "SAT Anexo 24 v1.3 — Balanza de Comprobación (.xml)", ext: "xml" },
];

export function AccountingExport({ branchId }: { branchId?: string | null }) {
  const today = ledgerToday();
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const [month, setMonth] = useState(Number(today.slice(5, 7)));
  const [version, setVersion] = useState("");
  const [format, setFormat] = useState<ExportFormat>("csv");
  const [tipoEnvio, setTipoEnvio] = useState<"N" | "C">("N");
  const [legalEntities, setLegalEntities] = useState<ExportLegalEntity[]>([]);
  const [selectedEntity, setSelectedEntity] = useState<string>("CONSOLIDATED");
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/finance/accounting/legal-entities", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!active || !json?.success || !Array.isArray(json.data?.items)) return;
        const activeEntities = (json.data.items as ExportLegalEntity[]).filter((e) => e.active);
        setLegalEntities(activeEntities);
        if (activeEntities.length === 1) {
          setSelectedEntity(activeEntities[0].id);
        }
      })
      .catch(() => {
        /* Optional multi-RFC metadata. */
      });
    return () => {
      active = false;
    };
  }, []);

  const isMultiRfc = legalEntities.length > 1;
  const isFiscalFormat = FISCAL_FORMATS.has(format);
  const effectiveEntityId =
    selectedEntity === "CONSOLIDATED"
      ? isFiscalFormat
        ? (legalEntities.find((e) => e.isDefault)?.id ?? legalEntities[0]?.id ?? "")
        : ""
      : selectedEntity;

  const downloadFile = async () => {
    setDownloading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        year: String(year),
        month: String(month),
        format,
      });
      if (version.trim()) qs.set("version", version.trim());
      if (branchId) qs.set("branchId", branchId);
      if (isFiscalFormat || (selectedEntity !== "CONSOLIDATED" && effectiveEntityId)) {
        if (effectiveEntityId) qs.set("legalEntityId", effectiveEntityId);
        qs.set("viewMode", "FISCAL");
      } else {
        qs.set("viewMode", "CONSOLIDATED");
      }
      if (format === "sat_balanza_xml") {
        qs.set("tipoEnvio", tipoEnvio);
      }

      const res = await fetch(`/api/finance/accounting/export?${qs.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        const json = await res.json().catch(() => null);
        setError(json?.error?.message ?? "No se pudo descargar el expediente.");
        return;
      }

      const disposition = res.headers.get("Content-Disposition") ?? "";
      const filenameMatch = /filename="([^"]+)"/.exec(disposition);
      const selectedMeta = EXPORT_FORMATS.find(f => f.value === format);
      const paddedMonth = String(month).padStart(2, "0");
      const fallbackName = `expediente-cierre-${year}-${paddedMonth}${version.trim() ? `-v${version.trim()}` : ""}.${selectedMeta?.ext ?? "csv"}`;

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filenameMatch?.[1] ?? fallbackName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setError("Error de red al exportar el expediente contable.");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="rounded-lg border bg-card p-4 space-y-3">
      <div className="flex items-center gap-2">
        <Download className="h-4 w-4 text-primary" />
        <h2 className="text-sm font-semibold">Exportar contabilidad (Despacho MX / SAT Anexo 24)</h2>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground" htmlFor="fc19-year">
            Año
          </label>
          <input
            id="fc19-year"
            type="number"
            min={2000}
            max={2100}
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            className="block w-24 rounded-md border border-input bg-background px-2.5 py-1.5 text-sm"
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground" htmlFor="fc19-month">
            Mes
          </label>
          <select
            id="fc19-month"
            value={month}
            onChange={(e) => setMonth(Number(e.target.value))}
            className="block rounded-md border border-input bg-background px-2.5 py-1.5 text-sm"
          >
            {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
              <option key={m} value={m}>
                {String(m).padStart(2, "0")}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground" htmlFor="fc19-format">
            Formato de entrega
          </label>
          <select
            id="fc19-format"
            value={format}
            onChange={(e) => setFormat(e.target.value as ExportFormat)}
            className="block min-w-64 rounded-md border border-input bg-background px-2.5 py-1.5 text-sm"
          >
            {EXPORT_FORMATS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </div>
        {isMultiRfc && (
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground" htmlFor="fc19-legal-entity">
              Razón social / Alcance
            </label>
            <select
              id="fc19-legal-entity"
              value={isFiscalFormat ? effectiveEntityId : selectedEntity}
              onChange={(e) => setSelectedEntity(e.target.value)}
              className="block min-w-56 rounded-md border border-input bg-background px-2.5 py-1.5 text-sm"
            >
              {!isFiscalFormat && <option value="CONSOLIDATED">Consolidado de Marca (Grupo)</option>}
              {legalEntities.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.rfc ? `${e.rfc} · ` : "(Sin RFC) · "}
                  {e.razonSocial}
                </option>
              ))}
            </select>
          </div>
        )}
        {format === "sat_balanza_xml" && (
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground" htmlFor="fc19-tipo-envio">
              Tipo de envío SAT
            </label>
            <select
              id="fc19-tipo-envio"
              value={tipoEnvio}
              onChange={(e) => setTipoEnvio(e.target.value as "N" | "C")}
              className="block rounded-md border border-input bg-background px-2.5 py-1.5 text-sm"
            >
              <option value="N">Normal (N)</option>
              <option value="C">Complementaria (C)</option>
            </select>
          </div>
        )}
        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground" htmlFor="fc19-version">
            Versión (opcional)
          </label>
          <input
            id="fc19-version"
            type="number"
            min={1}
            placeholder="Activa / actual"
            value={version}
            onChange={(e) => setVersion(e.target.value)}
            className="block w-36 rounded-md border border-input bg-background px-2.5 py-1.5 text-sm"
          />
        </div>
        <Button
          type="button"
          variant="default"
          size="sm"
          disabled={downloading}
          onClick={() => void downloadFile()}
        >
          <Download className="mr-1.5 h-3.5 w-3.5" />
          {downloading ? "Generando archivo…" : "Descargar"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
