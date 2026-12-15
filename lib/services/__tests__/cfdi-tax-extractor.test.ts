import { describe, expect, it } from "vitest";
import { extractCfdiTaxes } from "@/lib/services/cfdi-tax-extractor";

describe("CFDI 4.0 tax & withholding extractor (IVA, IEPS, ISR/IVA retenciones)", () => {
  it("extracts arrendamiento IVA 16% + ISR 10% + IVA 2/3 retentions without double counting concept taxes", () => {
    const xml = `
      <cfdi:Comprobante Version="4.0" SubTotal="10000.00" Total="9533.33" Moneda="MXN">
        <cfdi:Conceptos>
          <cfdi:Concepto Importe="10000.00">
            <cfdi:Impuestos>
              <cfdi:Traslados><cfdi:Traslado Base="10000.00" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="1600.00"/></cfdi:Traslados>
              <cfdi:Retenciones>
                <cfdi:Retencion Base="10000.00" Impuesto="001" TipoFactor="Tasa" TasaOCuota="0.100000" Importe="1000.00"/>
                <cfdi:Retencion Base="10000.00" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.106667" Importe="1066.67"/>
              </cfdi:Retenciones>
            </cfdi:Impuestos>
          </cfdi:Concepto>
        </cfdi:Conceptos>
        <cfdi:Impuestos TotalImpuestosTrasladados="1600.00" TotalImpuestosRetenidos="2066.67">
          <cfdi:Retenciones>
            <cfdi:Retencion Impuesto="001" Importe="1000.00"/>
            <cfdi:Retencion Impuesto="002" Importe="1066.67"/>
          </cfdi:Retenciones>
          <cfdi:Traslados>
            <cfdi:Traslado Base="10000.00" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="1600.00"/>
          </cfdi:Traslados>
        </cfdi:Impuestos>
      </cfdi:Comprobante>
    `;

    const res = extractCfdiTaxes(xml);
    expect(res).toEqual({
      subtotalCents: 1_000_000,
      discountCents: 0,
      ivaTrasladadoCents: 160_000,
      iepsTrasladadoCents: 0,
      isrRetenidoCents: 100_000,
      ivaRetenidoCents: 106_667,
      totalCents: 953_333,
      balanced: true,
    });
  });

  it("extracts RESICO 1.25% ISR withholding and IEPS (003) on beverages/services", () => {
    const xml = `
      <cfdi:Comprobante Version="4.0" SubTotal="2000.00" Total="2455.00" Moneda="MXN">
        <cfdi:Conceptos><cfdi:Concepto Importe="2000.00"/></cfdi:Conceptos>
        <cfdi:Impuestos TotalImpuestosTrasladados="480.00" TotalImpuestosRetenidos="25.00">
          <cfdi:Retenciones>
            <cfdi:Retencion Impuesto="001" Importe="25.00"/>
          </cfdi:Retenciones>
          <cfdi:Traslados>
            <cfdi:Traslado Impuesto="002" Importe="320.00"/>
            <cfdi:Traslado Impuesto="003" Importe="160.00"/>
          </cfdi:Traslados>
        </cfdi:Impuestos>
      </cfdi:Comprobante>
    `;

    const res = extractCfdiTaxes(xml);
    expect(res.ivaTrasladadoCents).toBe(32_000);
    expect(res.iepsTrasladadoCents).toBe(16_000);
    expect(res.isrRetenidoCents).toBe(2_500);
    expect(res.ivaRetenidoCents).toBe(0);
    expect(res.balanced).toBe(true);
  });
});
