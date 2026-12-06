import { describe, it, expect, vi, beforeEach } from "vitest";
import ExcelJS from "exceljs";
import { NextRequest } from "next/server";
import {
  findHeaderRowIndex,
  parsePosSpreadsheetBuffer,
} from "@/lib/services/pos-spreadsheet-parser";
import { buildRows, guessMapping } from "@/lib/services/sales-ingest-pure";
import { isMappingCompatibleWithHeaders } from "@/lib/services/pos-mapping-profile-service";
import { GET, PUT } from "@/app/api/inventory/sales-entry/mapping-profiles/route";
import { requireTenantAuth } from "@/lib/api/with-auth";
import * as profileService from "@/lib/services/pos-mapping-profile-service";

vi.mock("@/lib/api/with-auth", () => ({
  requireTenantAuth: vi.fn(),
}));

describe("QSR-INV-04 (Task 6): parser Excel/CSV con detección de encabezados y plantillas corporativas", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("parsePosSpreadsheetBuffer lee .xlsx con filas de título/logo arriba y entrega filas válidas", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Ventas POS");
    ws.addRow(["GRUPO QSR MEXICO S.A. DE C.V."]);
    ws.addRow(["Reporte de Productos Vendidos - Sucursal Polanco"]);
    ws.addRow(["Generado: 2026-11-10"]);
    ws.addRow(["Producto", "Cantidad", "Fecha", "Total"]);
    ws.addRow(["Hamburguesa Clasica", 14, new Date("2026-11-10T00:00:00.000Z"), 1820.5]);
    ws.addRow(["Papas Medianas", 22, new Date("2026-11-10T00:00:00.000Z"), 990]);

    const rawBuffer = Buffer.from(await wb.xlsx.writeBuffer());
    const parsed = await parsePosSpreadsheetBuffer(
      rawBuffer,
      "corte-softrestaurant.xlsx",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );

    expect(parsed.format).toBe("xlsx");
    expect(parsed.headerRowIndex).toBe(3);
    expect(parsed.headers).toEqual(["Producto", "Cantidad", "Fecha", "Total"]);
    expect(parsed.rowCount).toBe(2);

    const mapping = guessMapping(parsed.headers);
    expect(mapping).not.toBeNull();

    const built = buildRows(parsed.csvText, mapping!, {
      defaultDay: "2026-11-10",
      delimiter: parsed.delimiter,
    });
    expect(built.errors).toEqual([]);
    expect(built.rows).toHaveLength(2);
    expect(built.rows[0]).toMatchObject({
      recipeRef: "Hamburguesa Clasica",
      quantitySold: 14,
      saleDay: "2026-11-10",
      totalRevenueCents: 182050,
    });
  });

  it("findHeaderRowIndex salta encabezados informativos también en CSV", async () => {
    const csv = [
      "REPORTE DIARIO SOFT RESTAURANT",
      "SUCURSAL ROMA",
      "Receta;Unidades;Dia;Importe",
      "Taco Pastor;30;2026-11-10;750.00",
    ].join("\n");

    const parsed = await parsePosSpreadsheetBuffer(Buffer.from(csv, "utf8"), "corte.csv", "text/csv");
    expect(parsed.format).toBe("csv");
    expect(parsed.headerRowIndex).toBe(2);
    expect(parsed.headers).toEqual(["Receta", "Unidades", "Dia", "Importe"]);
    expect(findHeaderRowIndex([["Solo titulo"], ["Producto", "Cantidad"]])).toBe(1);
  });

  it("isMappingCompatibleWithHeaders valida columnas requeridas y opcionales", () => {
    expect(
      isMappingCompatibleWithHeaders(
        { recipeRef: "Desc", quantitySold: "Cant", totalRevenue: "Importe" },
        ["Desc", "Cant", "Importe"],
      ),
    ).toBe(true);
    expect(
      isMappingCompatibleWithHeaders(
        { recipeRef: "Desc", quantitySold: "Cant", totalRevenue: "MontoInexistente" },
        ["Desc", "Cant", "Importe"],
      ),
    ).toBe(false);
  });

  it("PUT /api/inventory/sales-entry/mapping-profiles rechaza EMPLEADO (403) y permite ADMIN/GERENTE (200)", async () => {
    vi.mocked(requireTenantAuth).mockResolvedValue({
      tenantId: "comp-1",
      user: { id: "u-emp", role: "EMPLEADO", companyId: "comp-1", branchId: "b-1" },
    } as never);

    const resEmp = await PUT(
      new NextRequest("http://localhost/api/inventory/sales-entry/mapping-profiles", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          source: "pos",
          mapping: { recipeRef: "Producto", quantitySold: "Cantidad" },
        }),
      }),
    );
    expect(resEmp.status).toBe(403);

    vi.mocked(requireTenantAuth).mockResolvedValue({
      tenantId: "comp-1",
      user: { id: "u-adm", role: "ADMIN", companyId: "comp-1", branchId: null },
    } as never);
    vi.spyOn(profileService, "upsertCompanyPosMappingProfile").mockResolvedValue({
      id: "prof-1",
      companyId: "comp-1",
      source: "pos",
      name: "SoftRestaurant",
      mapping: { recipeRef: "Producto", quantitySold: "Cantidad" },
      delimiter: ",",
      isDefault: true,
      updatedBy: "u-adm",
      createdAt: new Date(),
      updatedAt: new Date(),
    } as never);

    const resAdm = await PUT(
      new NextRequest("http://localhost/api/inventory/sales-entry/mapping-profiles", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          source: "pos",
          name: "SoftRestaurant",
          mapping: { recipeRef: "Producto", quantitySold: "Cantidad" },
        }),
      }),
    );
    expect(resAdm.status).toBe(200);

    vi.spyOn(profileService, "getCompanyPosMappingProfiles").mockResolvedValue([
      {
        id: "prof-1",
        companyId: "comp-1",
        source: "pos",
        name: "SoftRestaurant",
        mapping: { recipeRef: "Producto", quantitySold: "Cantidad" },
      },
    ] as never);
    const resGet = await GET(
      new NextRequest("http://localhost/api/inventory/sales-entry/mapping-profiles?source=pos"),
    );
    expect(resGet.status).toBe(200);
  });
});
