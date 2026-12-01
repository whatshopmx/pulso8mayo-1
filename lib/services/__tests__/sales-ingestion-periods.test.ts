import ExcelJS from "exceljs";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const effects = vi.hoisted(() => ({
  persist: vi.fn(),
  upload: vi.fn(async (_buffer: Buffer, key: string) => key),
  role: "ADMIN",
  branchId: null as string | null,
}));

vi.mock("@/lib/services/accounting/sales-cut-capture", () => ({
  persistSalesCutInScope: effects.persist,
}));
vi.mock("@/lib/api/with-auth", () => ({
  withRoleAuth: (_roles: unknown, handler: (request: unknown, context: unknown) => unknown) => (request: unknown) => handler(request, {
    auth: { tenantId: "company-a", user: { id: "actor", role: effects.role, branchId: effects.branchId } },
  }),
}));
vi.mock("@/lib/branch-scope", async () => ({
  ...await vi.importActual<typeof import("@/lib/branch-scope")>("@/lib/branch-scope"),
  assertBranchOfCompany: vi.fn(async () => undefined),
}));
vi.mock("@/lib/storage/r2-client", () => ({
  isR2Configured: () => true,
  uploadToR2: effects.upload,
}));

import { ingestSalesCut, previewSalesCut } from "@/lib/services/sales-ingestion-service";
import { POST } from "@/app/api/sales/cuts/upload/route";

const day = "2026-11-01";
const nextDay = "2026-11-02";
const branch = "11111111-1111-4111-8111-111111111111";
const summary = `Fecha,Total de ventas,Numero de tickets\n${day},100,1\n${nextDay},200,1\n`;
const file = (csv: string) => ({ buffer: Buffer.from(csv), fileName: "corte.csv" });

beforeEach(() => {
  vi.clearAllMocks();
  effects.role = "ADMIN";
  effects.branchId = null;
  effects.persist.mockImplementation(async (_scope, operation) => operation({
    select: () => ({ from: () => ({ where: async () => [] }) }),
    insert: () => ({ values: (rows: unknown[]) => ({ returning: async () => rows }) }),
  }));
});

describe("QSR-19: un corte diario no absorbe varias fechas", () => {
  it.each([
    ["resumen diario", summary],
    ["formas de pago", `Fecha,Forma de pago,Total\n${day},Efectivo,100\n${nextDay},Tarjeta,200\n`],
    ["fechas repetidas en resumen vertical", `Fecha,${day}\nTotal de ventas,100\nFecha,${nextDay}\nTotal de ventas,200\n`],
    ["tickets", `Fecha,Forma de pago,Total\n${Array.from({ length: 16 }, (_, i) => `${i ? day : nextDay},Efectivo,100`).join("\n")}\n`],
  ])("rechaza %s sin seleccionar una fecha modal", async (_name, csv) => {
    const preview = await previewSalesCut({ ...file(csv), businessDate: day, maxPreviewRows: 1 });
    expect(preview.errors.join(" ")).toMatch(/2 fechas distintas/);
    expect(preview.errors.join(" ")).toMatch(/un archivo por fecha/i);
    expect(preview.businessDate).toBeNull();
    expect(preview.cuts).toEqual([]);
  });

  it("$100 + $200 en días distintos no abre persistencia, incluso con fecha manual", async () => {
    await expect(ingestSalesCut({
      ...file(summary), companyId: "company-a", branchId: branch,
      businessDate: day, shift: "COMPLETO", source: "UPLOAD",
    })).rejects.toMatchObject({ code: "VALIDATION_FAILED", message: expect.stringMatching(/2 fechas distintas/) });
    expect(effects.persist).not.toHaveBeenCalled();
  });

  it("el resultado del preview tampoco permite persistir el acumulado", async () => {
    const precomputed = await previewSalesCut(file(summary));
    await expect(ingestSalesCut({
      ...file(summary), companyId: "company-a", branchId: branch,
      shift: "COMPLETO", source: "WHATSAPP", precomputed,
    })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(effects.persist).not.toHaveBeenCalled();
  });

  it("detecta fechas en otras hojas reconocidas sin sumarlas a la principal", async () => {
    const workbook = new ExcelJS.Workbook();
    for (const [name, date, total] of [["Día 1", day, 100], ["Día 2", nextDay, 200]]) {
      workbook.addWorksheet(String(name)).addRows([["Fecha", "Total de ventas"], [date, total]]);
    }
    const preview = await previewSalesCut({ buffer: Buffer.from(await workbook.xlsx.writeBuffer()), fileName: "semana.xlsx" });
    expect(preview.errors.join(" ")).toMatch(/2 fechas distintas/);
    expect(preview.cuts).toEqual([]);
    expect(preview.businessDate).toBeNull();
  });

  it("un archivo diario válido conserva sus $300 en la fecha del archivo", async () => {
    const result = await ingestSalesCut({
      ...file(summary.replace(nextDay, day)), companyId: "company-a", branchId: branch,
      businessDate: nextDay, shift: "COMPLETO", source: "UPLOAD",
    });
    expect(result.errors).toEqual([]);
    expect(result.businessDate).toBe(day);
    expect(result.rows).toMatchObject([{ businessDate: day, totalSales: 30000 }]);
    expect(effects.persist).toHaveBeenCalledOnce();
  });

  it("mantiene la fecha manual cuando el archivo no declara ninguna", async () => {
    const preview = await previewSalesCut({ ...file("Total de ventas,300\nNumero de tickets,2\n"), businessDate: day });
    expect(preview.errors).toEqual([]);
    expect(preview.businessDate).toBe(day);
    expect(preview.cuts[0].data.totalSales).toBe(30000);
  });
});

describe("QSR-19: carga real con parser e ingesta reales, sin servicios externos", () => {
  const upload = (csv: string) => {
    const form = new FormData();
    form.set("file", new File([csv], "corte.csv", { type: "text/csv" }));
    form.set("branchId", branch);
    form.set("shift", "COMPLETO");
    form.set("businessDate", day);
    return POST(new NextRequest("http://localhost/api/sales/cuts/upload", { method: "POST", body: form }));
  };

  it("rechaza multifecha con 400 y no deja evidencia huérfana ni venta", async () => {
    const response = await upload(summary);
    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toMatch(/un archivo por fecha/i);
    expect(effects.upload).not.toHaveBeenCalled();
    expect(effects.persist).not.toHaveBeenCalled();
  });

  it("no permite cambiar la sucursal por el formulario", async () => {
    effects.role = "GERENTE";
    effects.branchId = "22222222-2222-4222-8222-222222222222";
    const response = await upload(summary.replace(nextDay, day));
    expect(response.status).toBe(403);
    expect(effects.upload).not.toHaveBeenCalled();
    expect(effects.persist).not.toHaveBeenCalled();
  });

  it("una carga diaria válida sube una sola evidencia y conserva sus importes", async () => {
    const response = await upload(summary.replace(nextDay, day));
    expect(response.status).toBe(200);
    expect(effects.upload).toHaveBeenCalledOnce();
    expect(effects.persist).toHaveBeenCalledOnce();
  });
});
