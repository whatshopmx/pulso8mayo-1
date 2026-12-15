/**
 * Dedicated CFDI 3.3 / 4.0 tax & withholding extractor.
 * Kept separate from `CFDIParserService.parse` to preserve its characterization tests.
 * SAT c_Impuesto codes: 001 = ISR, 002 = IVA, 003 = IEPS.
 */

export interface CfdiTaxBreakdown {
  subtotalCents: number;
  discountCents: number;
  ivaTrasladadoCents: number;
  iepsTrasladadoCents: number;
  isrRetenidoCents: number;
  ivaRetenidoCents: number;
  totalCents: number;
  balanced: boolean;
}

function getAttr(tag: string, name: string): string {
  const match = new RegExp(`\\b${name}="([^"]*)"`, "i").exec(tag);
  return match ? match[1].trim() : "";
}

function parseMoneyToCents(raw: string): number {
  if (!raw) return 0;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100);
}

/**
 * Extracts document-level `<cfdi:Impuestos>` (ignoring nested `<cfdi:Concepto><cfdi:Impuestos>`)
 * so transferred IVA/IEPS and withheld ISR/IVA are never double-counted.
 */
export function extractCfdiTaxes(xmlText: string): CfdiTaxBreakdown {
  const comprobanteMatch = /<[^>]*?:?Comprobante\s+([^>]*)/i.exec(xmlText);
  if (!comprobanteMatch) {
    throw new Error("XML CFDI inválido: falta el nodo Comprobante.");
  }

  const headerTag = comprobanteMatch[1];
  const subtotalCents = parseMoneyToCents(getAttr(headerTag, "SubTotal"));
  const discountCents = parseMoneyToCents(getAttr(headerTag, "Descuento"));
  const totalCents = parseMoneyToCents(getAttr(headerTag, "Total"));

  // Strip <cfdi:Conceptos>...</cfdi:Conceptos> so only document-level <cfdi:Impuestos> remains
  const withoutConceptos = xmlText.replace(
    /<[^>]*?:?Conceptos\b[^>]*>[\s\S]*?<\/[^>]*?:?Conceptos>/gi,
    "",
  );
  const impuestosBlockMatch = /<[^>]*?:?Impuestos\b[^>]*>([\s\S]*?)<\/[^>]*?:?Impuestos>/i.exec(
    withoutConceptos,
  );

  let ivaTrasladadoCents = 0;
  let iepsTrasladadoCents = 0;
  let isrRetenidoCents = 0;
  let ivaRetenidoCents = 0;

  if (impuestosBlockMatch) {
    const block = impuestosBlockMatch[1];

    const trasladosMatch = /<[^>]*?:?Traslados\b[^>]*>([\s\S]*?)<\/[^>]*?:?Traslados>/i.exec(block);
    if (trasladosMatch) {
      const trasladoRegex = /<[^>]*?:?Traslado\s+([^>]*?)\/?>/gi;
      let m: RegExpExecArray | null;
      while ((m = trasladoRegex.exec(trasladosMatch[1])) !== null) {
        const impuesto = getAttr(m[1], "Impuesto");
        const importe = parseMoneyToCents(getAttr(m[1], "Importe"));
        if (impuesto === "002") ivaTrasladadoCents += importe;
        else if (impuesto === "003") iepsTrasladadoCents += importe;
      }
    }

    const retencionesMatch = /<[^>]*?:?Retenciones\b[^>]*>([\s\S]*?)<\/[^>]*?:?Retenciones>/i.exec(block);
    if (retencionesMatch) {
      const retencionRegex = /<[^>]*?:?Retencion\s+([^>]*?)\/?>/gi;
      let m: RegExpExecArray | null;
      while ((m = retencionRegex.exec(retencionesMatch[1])) !== null) {
        const impuesto = getAttr(m[1], "Impuesto");
        const importe = parseMoneyToCents(getAttr(m[1], "Importe"));
        if (impuesto === "001") isrRetenidoCents += importe;
        else if (impuesto === "002") ivaRetenidoCents += importe;
      }
    }
  }

  const computedTotal =
    subtotalCents -
    discountCents +
    ivaTrasladadoCents +
    iepsTrasladadoCents -
    isrRetenidoCents -
    ivaRetenidoCents;

  return {
    subtotalCents,
    discountCents,
    ivaTrasladadoCents,
    iepsTrasladadoCents,
    isrRetenidoCents,
    ivaRetenidoCents,
    totalCents,
    balanced: computedTotal === totalCents,
  };
}
