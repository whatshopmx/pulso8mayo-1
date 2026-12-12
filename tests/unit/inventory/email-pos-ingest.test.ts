import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import {
  extractBranchCodeFromRecipient,
  POST as postEmailPosIngest,
} from "@/app/api/integrations/email/pos-ingest/route";
import { db } from "@/lib/db";
import { branches, channelSkuMappings, recipes, users } from "@/lib/db/schema";
import * as channelImportService from "@/lib/services/channel-import-service";
import * as mappingProfileService from "@/lib/services/pos-mapping-profile-service";
import { SalesIngestService } from "@/lib/services/sales-ingest-service";
import { NotificationQueue } from "@/lib/notifications/notification-queue";

const COMPANY_ID = "aaaaaaaa-0000-4000-8000-000000000001";

vi.mock("@/lib/db", () => {
  const mockDb: Record<string, unknown> = {
    select: vi.fn(),
    execute: vi.fn(async () => ({ rows: [] })),
  };
  mockDb.transaction = vi.fn(async (fn: (tx: typeof mockDb) => Promise<unknown>) => fn(mockDb));
  return { db: mockDb };
});

describe("QSR-INV-08 (Task 14b): webhook Email-to-Ingest Zero-API y cola PENDING_SKU", () => {
  const prevSecret = process.env.POS_EMAIL_INGEST_SECRET;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.POS_EMAIL_INGEST_SECRET = "super-secret-ingest-key-123";
  });

  afterEach(() => {
    if (prevSecret === undefined) delete process.env.POS_EMAIL_INGEST_SECRET;
    else process.env.POS_EMAIL_INGEST_SECRET = prevSecret;
  });

  it("extractBranchCodeFromRecipient extrae el código de sucursal desde alias plus-addressing", () => {
    expect(extractBranchCodeFromRecipient("cortes+CDMX01@ingest.pulso.mx")).toBe("CDMX01");
    expect(extractBranchCodeFromRecipient("Pulso <cortes+POLANCO@ingest.pulso.mx>")).toBe("POLANCO");
    expect(extractBranchCodeFromRecipient("cortes@ingest.pulso.mx")).toBeNull();
  });

  it("rechaza con 401 cuando falta el secreto o no coincide", async () => {
    const req = new NextRequest("http://localhost/api/integrations/email/pos-ingest", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-pulso-ingest-secret": "wrong-secret",
      },
      body: JSON.stringify({
        to: "cortes+CDMX01@ingest.pulso.mx",
        from: "gerente@qsr.mx",
        attachments: [{ filename: "corte.csv", contentBase64: Buffer.from("a,b").toString("base64") }],
      }),
    });

    const res = await postEmailPosIngest(req);
    expect(res.status).toBe(401);
  });

  it("procesa adjunto CSV separando filas conocidas (ingest) y SKUs nuevos (PENDING_SKU + alerta admin)", async () => {
    vi.mocked(db.select).mockImplementation(() => {
      let tbl: unknown = null;
      const c: Record<string, unknown> = {};
      c.from = vi.fn().mockImplementation((t: unknown) => {
        tbl = t;
        return c;
      });
      c.where = vi.fn().mockImplementation(() => {
        if (tbl === branches) {
          return {
            limit: vi.fn().mockResolvedValue([
              { id: "b-1", companyId: COMPANY_ID, name: "Polanco", code: "CDMX01", managerId: "u-mgr" },
            ]),
          };
        }
        if (tbl === users) {
          const rows = [{ id: "u-adm" }];
          return {
            limit: vi.fn().mockResolvedValue(rows),
            then: (fn: (v: unknown) => unknown) => Promise.resolve(rows).then(fn),
          };
        }
        if (tbl === recipes) {
          return Promise.resolve([{ id: "rec-1", name: "Hamburguesa Clasica" }]);
        }
        if (tbl === channelSkuMappings) {
          return Promise.resolve([]);
        }
        return Promise.resolve([]);
      });
      return c as never;
    });

    vi.spyOn(mappingProfileService, "resolveCompanyMappingForHeaders").mockResolvedValue(null);
    const importSpy = vi.spyOn(channelImportService, "importChannelBatch").mockResolvedValue({
      batch: { id: "batch-email-1", status: "PARTIAL_ERROR" },
      rows: [],
      created: true,
    } as never);
    const ingestSpy = vi.spyOn(SalesIngestService, "ingest").mockResolvedValue({
      inserted: 1,
      updated: 0,
      skipped: 0,
      revenueComplete: true,
      revenueCoverage: [],
      errors: [],
    } as never);
    const notifySpy = vi.spyOn(NotificationQueue, "enqueue").mockResolvedValue(undefined as never);

    const csv = [
      "Producto,Cantidad,Fecha,Total",
      "Hamburguesa Clasica,12,2026-11-10,1560.00",
      "Combo Navidad Nuevo,4,2026-11-10,640.00",
    ].join("\n");

    const req = new NextRequest("http://localhost/api/integrations/email/pos-ingest", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-pulso-ingest-secret": "super-secret-ingest-key-123",
      },
      body: JSON.stringify({
        to: "cortes+CDMX01@ingest.pulso.mx",
        from: "gerente@qsr.mx",
        companyId: COMPANY_ID,
        businessDate: "2026-11-10",
        attachments: [
          {
            filename: "corte-polanco.csv",
            contentType: "text/csv",
            contentBase64: Buffer.from(csv, "utf8").toString("base64"),
          },
        ],
      }),
    });

    const res = await postEmailPosIngest(req);
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.attachments[0]).toMatchObject({
      filename: "corte-polanco.csv",
      totalRows: 2,
      resolvedRows: 1,
      pendingSkuCount: 1,
    });
    expect(importSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: COMPANY_ID,
        branchId: "b-1",
        rows: expect.arrayContaining([
          expect.objectContaining({ externalProductCode: "Hamburguesa Clasica", pendingSku: false }),
          expect.objectContaining({ externalProductCode: "Combo Navidad Nuevo", pendingSku: true }),
        ]),
      }),
    );
    expect(ingestSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        rows: [expect.objectContaining({ recipeRef: "rec-1", quantitySold: 12 })],
      }),
    );
    expect(notifySpy).toHaveBeenCalledTimes(1);
  });
});
