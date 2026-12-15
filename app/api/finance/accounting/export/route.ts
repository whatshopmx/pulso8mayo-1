import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { journalError, journalPrincipal } from "@/lib/services/accounting/journal-http";
import {
  exportCloseCoiCsv,
  exportCloseContpaqiTxt,
  exportCloseCsv,
  exportClosePdf,
  exportQuerySchema,
  exportSatBalanzaXml,
  exportSatCatalogoXml,
} from "@/lib/services/accounting/export-service";

export async function GET(req: NextRequest) {
  try {
    const ctx = await journalPrincipal(req, "read", { requireActiveMode: true });
    const sp = req.nextUrl.searchParams;
    const now = new Date();
    const rawViewMode = sp.get("viewMode");
    const parsed = exportQuerySchema.parse({
      year: sp.get("year") ?? now.getUTCFullYear(),
      month: sp.get("month") ?? now.getUTCMonth() + 1,
      version: sp.get("version") || undefined,
      branchId: sp.get("branchId") || null,
      legalEntityId: sp.get("legalEntityId") || null,
      viewMode: rawViewMode === "FISCAL" || rawViewMode === "CONSOLIDATED" ? rawViewMode : undefined,
      format: sp.get("format") || "csv",
      tipoEnvio: sp.get("tipoEnvio") || "N",
      fechaModBal: sp.get("fechaModBal") || undefined,
    });

    const { format, tipoEnvio, fechaModBal, ...dossierInput } = parsed;

    if (format === "pdf") {
      const { filename, buffer } = await exportClosePdf(ctx, dossierInput);
      return new NextResponse(new Uint8Array(buffer), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "Cache-Control": "private, no-store",
        },
      });
    }

    if (format === "contpaqi_txt") {
      const { filename, content } = await exportCloseContpaqiTxt(ctx, dossierInput);
      return new NextResponse(content, {
        status: 200,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "Cache-Control": "private, no-store",
        },
      });
    }

    if (format === "coi_csv") {
      const { filename, content } = await exportCloseCoiCsv(ctx, dossierInput);
      return new NextResponse(content, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "Cache-Control": "private, no-store",
        },
      });
    }

    if (format === "sat_catalogo_xml") {
      const { filename, content } = await exportSatCatalogoXml(ctx, dossierInput);
      return new NextResponse(content, {
        status: 200,
        headers: {
          "Content-Type": "application/xml; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "Cache-Control": "private, no-store",
        },
      });
    }

    if (format === "sat_balanza_xml") {
      const { filename, content } = await exportSatBalanzaXml(ctx, {
        ...dossierInput,
        tipoEnvio,
        fechaModBal,
      });
      return new NextResponse(content, {
        status: 200,
        headers: {
          "Content-Type": "application/xml; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "Cache-Control": "private, no-store",
        },
      });
    }

    const { filename, content } = await exportCloseCsv(ctx, dossierInput);
    return new NextResponse(content, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return journalError(error);
  }
}
