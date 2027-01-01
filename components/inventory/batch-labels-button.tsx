"use client";

import { useRef, useState } from "react";
import { QRCodeCanvas } from "qrcode.react";
import { jsPDF } from "jspdf";
import { Loader2, Printer } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  buildBatchLabelQrPayload,
  type BatchLabelPayload,
} from "@/lib/inventory/batch-label";

function drawLabelPdf(label: BatchLabelPayload, qrDataUrl: string | null): jsPDF {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: [100, 150] });
  const margin = 8;
  const maxWidth = 100 - margin * 2;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  const titleLines = doc.splitTextToSize(label.itemName, maxWidth).slice(0, 2);
  doc.text(titleLines, margin, 14);
  let y = 14 + titleLines.length * 5;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text(`SKU: ${label.sku ?? "—"}`, margin, y);
  y += 6;
  doc.setDrawColor(180);
  doc.line(margin, y, 100 - margin, y);
  y += 6;

  const rows: Array<[string, string]> = [
    ["Lote", label.lotNumber ?? "Sin lote"],
    ["Caducidad", label.expirationLabel],
    ["Recibido", label.receivedAtLabel],
    ["Sucursal", label.branchName ?? "—"],
    ["Cantidad", label.quantityLabel],
  ];
  doc.setFontSize(9);
  for (const [key, value] of rows) {
    doc.setFont("helvetica", "bold");
    doc.text(`${key}:`, margin, y);
    doc.setFont("helvetica", "normal");
    const valueLines = doc.splitTextToSize(value, maxWidth - 24);
    doc.text(valueLines[0] ?? "", margin + 22, y);
    y += 6;
  }

  if (qrDataUrl) {
    const qrSize = 52;
    doc.addImage(qrDataUrl, "PNG", (100 - qrSize) / 2, 66, qrSize, qrSize);
  }
  doc.setFontSize(7);
  doc.setTextColor(90);
  doc.text("Escanear para consultar el lote", 50, 124, { align: "center" });
  doc.setFontSize(6);
  doc.text(label.qrPayload, 50, 129, { align: "center", maxWidth });
  doc.setTextColor(0);

  return doc;
}

/**
 * INV-CTL-07: botón de impresión de etiqueta QR para una recepción completada.
 * Consulta el payload autorizado del lote y genera un PDF con QR + campos
 * legibles. El QR apunta a la consulta autenticada del lote, no a un endpoint
 * público.
 */
export function BatchLabelsButton({
  batchId,
  className,
}: {
  batchId: string;
  className?: string;
}) {
  const [printing, setPrinting] = useState(false);
  const qrWrapRef = useRef<HTMLDivElement | null>(null);

  const handlePrint = async () => {
    if (!batchId || printing) return;
    setPrinting(true);
    try {
      const res = await fetch(`/api/inventory/batches/${batchId}/label`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const message =
          typeof body?.error === "string"
            ? body.error
            : body?.error?.message || "No se pudo cargar la etiqueta del lote";
        throw new Error(message);
      }
      const label: BatchLabelPayload | undefined = body?.data?.label ?? body?.label;
      if (!label) throw new Error("La etiqueta del lote llegó vacía");

      const canvas = qrWrapRef.current?.querySelector("canvas");
      const qrDataUrl = canvas instanceof HTMLCanvasElement ? canvas.toDataURL("image/png") : null;
      if (!qrDataUrl) throw new Error("No se pudo generar el código QR");
      const doc = drawLabelPdf(label, qrDataUrl);
      const safeLot = (label.lotNumber ?? label.batchId.slice(0, 8)).replace(/[^a-zA-Z0-9_-]+/g, "-");
      doc.save(`etiqueta-lote-${safeLot}.pdf`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Error al imprimir etiquetas");
    } finally {
      setPrinting(false);
    }
  };

  return (
    <>
      <div ref={qrWrapRef} aria-hidden className="hidden">
        <QRCodeCanvas value={`${typeof window === "undefined" ? "" : window.location.origin}${buildBatchLabelQrPayload(batchId)}`} size={256} level="M" />
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={handlePrint}
        disabled={printing || !batchId}
        className={className}
      >
        {printing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
        Imprimir etiquetas
      </Button>
    </>
  );
}
