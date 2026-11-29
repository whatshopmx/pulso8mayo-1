"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { AlertCircle, CheckCircle2, FileSpreadsheet, Loader2, RefreshCw, Upload, XCircle } from "lucide-react";

type ChannelSource = "pos" | "uber" | "rappi" | "didi" | "otros";

interface ChannelBatch {
  id: string;
  branchId: string;
  source: ChannelSource;
  importKey: string;
  revision: number;
  status: string;
  fileName: string;
  fileHash: string;
  rowCount: number;
  validRowCount: number;
  errorRowCount: number;
  createdAt: string;
}

interface Props {
  branches: Array<{ id: string; name: string }>;
}

const SOURCES: ChannelSource[] = ["pos", "uber", "rappi", "didi", "otros"];

function parseSimpleCsvRows(csvText: string) {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.map((line, index) => {
    const [externalOrderId = "", businessDate = "", externalProductCode = "", qty = "1", grossMxn = "0"] =
      line.split(",").map((s) => s.trim());
    return {
      rowNumber: index + 1,
      externalOrderId,
      businessDate,
      externalProductCode,
      quantity: Number(qty),
      grossCents: Math.round(Number(grossMxn) * 100),
    };
  });
}

export function ChannelImportsPanel({ branches }: Props) {
  const [sourceFilter, setSourceFilter] = useState<string>("");
  const [batches, setBatches] = useState<ChannelBatch[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [showImport, setShowImport] = useState(false);
  const [branchId, setBranchId] = useState(branches[0]?.id ?? "");
  const [source, setSource] = useState<ChannelSource>("uber");
  const [importKey, setImportKey] = useState("");
  const [fileName, setFileName] = useState("lote-canal.csv");
  const [csvBody, setCsvBody] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [voidingId, setVoidingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = sourceFilter ? `?source=${encodeURIComponent(sourceFilter)}` : "";
      const res = await fetch(`/api/finance/channel-imports${qs}`);
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudieron cargar las importaciones por canal.");
        return;
      }
      const data = json?.data ?? json;
      setBatches(Array.isArray(data?.batches) ? data.batches : []);
    } catch {
      setError("Error de red al consultar importaciones de canal.");
    } finally {
      setLoading(false);
    }
  }, [sourceFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!branchId || !importKey.trim() || !csvBody.trim()) {
      setError("Selecciona sucursal, clave de lote y al menos una fila CSV.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setFeedback(null);
    try {
      const rows = parseSimpleCsvRows(csvBody);
      const res = await fetch("/api/finance/channel-imports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "IMPORT",
          branchId,
          source,
          importKey: importKey.trim(),
          fileName: fileName.trim() || "lote-canal.csv",
          fileContent: csvBody,
          rows,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudo importar el lote.");
        return;
      }
      const data = json?.data ?? json;
      setFeedback(data?.created ? "Lote importado con hash SHA-256 verificado." : "Lote existente recuperado (idempotente).");
      setImportKey("");
      setCsvBody("");
      setShowImport(false);
      await load();
    } catch {
      setError("Error de red al importar lote de canal.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleVoid = async (batchId: string) => {
    setVoidingId(batchId);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch("/api/finance/channel-imports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "VOID",
          batchId,
          reason: "Anulación manual desde panel de canales",
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error?.message ?? json?.error ?? "No se pudo anular el lote.");
        return;
      }
      setFeedback("Lote anulado correctamente.");
      await load();
    } catch {
      setError("Error de red al anular el lote.");
    } finally {
      setVoidingId(null);
    }
  };

  return (
    <Card className="border-border bg-card shadow-none">
      <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3">
        <div>
          <CardTitle className="text-base font-semibold flex items-center gap-2">
            <FileSpreadsheet className="h-4 w-4 text-muted-foreground" />
            Importaciones Multicanal (POS / Uber / Rappi / DiDi / Otros)
          </CardTitle>
          <CardDescription>
            Historial idempotente por fuente con hash de archivo, conteo de filas válidas/con error y anulación auditable.
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Filtrar por fuente"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            className="h-8 rounded-md border border-input bg-background px-2 text-xs"
          >
            <option value="">Todas las fuentes</option>
            {SOURCES.map((s) => (
              <option key={s} value={s}>{s.toUpperCase()}</option>
            ))}
          </select>
          <Button variant="outline" size="sm" onClick={load} disabled={loading} className="h-8 text-xs">
            <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} />
            Recargar
          </Button>
          <Button size="sm" onClick={() => setShowImport((v) => !v)} className="h-8 text-xs">
            <Upload className="h-3.5 w-3.5 mr-1.5" />
            Importar lote
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {error && (
          <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {feedback && (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{feedback}</span>
          </div>
        )}

        {showImport && (
          <form onSubmit={handleImport} className="space-y-3 rounded-md border border-border bg-muted/20 p-3">
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div className="space-y-1">
                <Label htmlFor="ci-branch" className="text-xs">Sucursal</Label>
                <select
                  id="ci-branch"
                  value={branchId}
                  onChange={(e) => setBranchId(e.target.value)}
                  className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="ci-source" className="text-xs">Fuente</Label>
                <select
                  id="ci-source"
                  value={source}
                  onChange={(e) => setSource(e.target.value as ChannelSource)}
                  className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                >
                  {SOURCES.map((s) => (
                    <option key={s} value={s}>{s.toUpperCase()}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="ci-key" className="text-xs">Clave de lote</Label>
                <Input id="ci-key" placeholder="uber-2026-11-28" value={importKey} onChange={(e) => setImportKey(e.target.value)} className="h-8 text-xs" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="ci-file" className="text-xs">Nombre archivo</Label>
                <Input id="ci-file" value={fileName} onChange={(e) => setFileName(e.target.value)} className="h-8 text-xs" />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="ci-csv" className="text-xs">
                Filas CSV (ordenId, YYYY-MM-DD, skuExterno, cantidad, importeMXN)
              </Label>
              <Textarea
                id="ci-csv"
                rows={3}
                placeholder="ORD-101, 2026-11-28, SKU-TACO, 2, 180.00"
                value={csvBody}
                onChange={(e) => setCsvBody(e.target.value)}
                className="font-mono text-xs"
              />
            </div>
            <div className="flex justify-end">
              <Button type="submit" size="sm" disabled={submitting} className="h-8 text-xs">
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
                Importar
              </Button>
            </div>
          </form>
        )}

        {!loading && batches.length === 0 ? (
          <div className="rounded-md border border-dashed border-border bg-muted/30 px-4 py-6 text-center text-xs text-muted-foreground">
            Sin lotes multicanal importados.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-md border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Fuente</TableHead>
                  <TableHead>Clave / Archivo</TableHead>
                  <TableHead>Rev.</TableHead>
                  <TableHead>Filas</TableHead>
                  <TableHead>Hash</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead className="text-right">Acción</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {batches.map((b) => (
                  <TableRow key={b.id}>
                    <TableCell>
                      <Badge variant="outline" className="text-[10px] uppercase">{b.source}</Badge>
                    </TableCell>
                    <TableCell className="text-xs">
                      <div className="font-medium">{b.importKey}</div>
                      <div className="text-[11px] text-muted-foreground">{b.fileName}</div>
                    </TableCell>
                    <TableCell className="text-xs tabular-nums">v{b.revision}</TableCell>
                    <TableCell className="text-xs tabular-nums">
                      {b.validRowCount}/{b.rowCount}
                      {b.errorRowCount > 0 && (
                        <span className="text-destructive ml-1">({b.errorRowCount} err)</span>
                      )}
                    </TableCell>
                    <TableCell className="text-[11px] font-mono text-muted-foreground">
                      {b.fileHash.slice(0, 10)}…
                    </TableCell>
                    <TableCell>
                      <Badge variant={b.status === "VOIDED" ? "destructive" : "secondary"} className="text-[10px]">
                        {b.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      {b.status !== "VOIDED" && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={voidingId === b.id}
                          onClick={() => handleVoid(b.id)}
                          className="h-7 text-xs text-destructive hover:text-destructive"
                        >
                          <XCircle className="h-3.5 w-3.5 mr-1" />
                          Anular
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
