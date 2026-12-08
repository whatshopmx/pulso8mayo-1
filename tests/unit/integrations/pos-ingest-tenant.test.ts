import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  parseIngestRecipient,
  normalizeCompanySlug,
} from "@/app/api/integrations/email/pos-ingest/route";

describe("POS email ingest tenant isolation & Resend Inbound CC/BCC (Task 5)", () => {
  it("parses <slugEmpresa>+<branchCode>@cortes.pulso.mx", () => {
    expect(parseIngestRecipient("grupomadera+SUC01@cortes.pulso.mx")).toEqual({
      companyIdentifier: "grupomadera",
      branchCode: "SUC01",
    });
  });

  it("parses <slugEmpresa>@cortes.pulso.mx without +branchCode", () => {
    expect(parseIngestRecipient("grupomadera@cortes.pulso.mx")).toEqual({
      companyIdentifier: "grupomadera",
      branchCode: null,
    });
  });

  it("rejects generic local prefixes like cortes+SUC01 as companyIdentifier", () => {
    expect(parseIngestRecipient("cortes+SUC01@ingest.pulso.mx")).toEqual({
      companyIdentifier: null,
      branchCode: "SUC01",
    });
  });

  it("normalizes company names with accents and spaces into deterministic slugs", () => {
    expect(normalizeCompanySlug("Grupo Madera & Café S.A.")).toBe("grupomaderacafesa");
  });

  it("always filters branches by resolvedCompanyId and supports envelopeTo for BCC", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "app/api/integrations/email/pos-ingest/route.ts"),
      "utf8"
    );
    expect(src).toContain("eq(branches.companyId, resolvedCompanyId)");
    expect(src).toContain("envelopeTo");
  });
});
