import { describe, expect, it } from "vitest";
import {
  formatCoiCsv,
  formatContpaqiTxt,
  formatSatBalanzaXml,
  formatSatCatalogoXml,
  type MexicanExportJournalLine,
  type SatCatalogAccount,
  type SatTrialBalanceAccount,
} from "@/lib/services/accounting/mexican-export-formatters";

const sampleCatalog: SatCatalogAccount[] = [
  { code: "102", name: "Bancos", normalBalance: "DEBIT", satGroupCode: "102", parentCode: null, active: true },
  { code: "102.01", name: "BBVA Operativa & Nómina", normalBalance: "DEBIT", satGroupCode: "102.01", parentCode: "102", active: true },
  { code: "201.01", name: "Proveedores nacionales", normalBalance: "CREDIT", satGroupCode: "201.01", parentCode: null, active: true },
];

const sampleTrialBalance: SatTrialBalanceAccount[] = [
  {
    code: "102.01",
    name: "BBVA Operativa",
    normalBalance: "DEBIT",
    satGroupCode: "102.01",
    openingDebitCents: 100_000,
    openingCreditCents: 0,
    periodDebitCents: 50_000,
    periodCreditCents: 20_000,
    closingDebitCents: 150_000,
    closingCreditCents: 20_000,
  },
  {
    code: "201.01",
    name: "Proveedores",
    normalBalance: "CREDIT",
    satGroupCode: "201.01",
    openingDebitCents: 0,
    openingCreditCents: 100_000,
    periodDebitCents: 20_000,
    periodCreditCents: 50_000,
    closingDebitCents: 20_000,
    closingCreditCents: 150_000,
  },
];

const sampleJournals: MexicanExportJournalLine[] = [
  {
    journalId: "j-1",
    journalNumber: 12,
    accountingDate: "2026-03-15",
    sourceType: "OPERATING_EXPENSE",
    branchName: "Sucursal Roma",
    description: "Gasto reconocido: Renta local",
    accountCode: "602.01",
    accountName: "Renta de locales",
    satGroupCode: "601.45",
    debitCents: 100_000,
    creditCents: 0,
    memo: "Renta marzo",
    cfdiUuids: ["a1b2c3d4-e5f6-4789-abcd-0123456789ef"],
  },
  {
    journalId: "j-1",
    journalNumber: 12,
    accountingDate: "2026-03-15",
    sourceType: "OPERATING_EXPENSE",
    branchName: "Sucursal Roma",
    description: "Gasto reconocido: Renta local",
    accountCode: "201.01",
    accountName: "Proveedores",
    satGroupCode: "201.01",
    debitCents: 0,
    creditCents: 100_000,
    memo: "=SUM(A1:A2)", // formula injection test
    cfdiUuids: ["a1b2c3d4-e5f6-4789-abcd-0123456789ef"],
  },
];

describe("Mexican accounting exporters (SAT Anexo 24, CONTPAQi TXT, Aspel COI CSV)", () => {
  it("generates valid SAT Anexo 24 v1.3 CatalogoCuentas XML with escaped entities and hierarchy", () => {
    const { filename, content } = formatSatCatalogoXml(sampleCatalog, {
      rfc: "pul200101abc",
      year: 2026,
      month: 3,
    });

    expect(filename).toBe("PUL200101ABC202603CT.xml");
    expect(content).toContain('Version="1.3" RFC="PUL200101ABC" Mes="03" Anio="2026"');
    expect(content).toContain('CodAgrup="102.01" NumCta="102.01" Desc="BBVA Operativa &amp; Nómina" SubCtaDe="102" Nivel="2" Natur="D"');
    expect(content).toContain('CodAgrup="201.01" NumCta="201.01" Desc="Proveedores nacionales" Nivel="1" Natur="A"');
  });

  it("blocks SAT XML generation when RFC is missing or accounts lack satGroupCode", () => {
    expect(() =>
      formatSatCatalogoXml(sampleCatalog, { rfc: null, year: 2026, month: 3 }),
    ).toThrow(/RFC válido/);

    expect(() =>
      formatSatBalanzaXml(
        [{ ...sampleTrialBalance[0], satGroupCode: null }],
        { rfc: "PUL200101ABC", year: 2026, month: 3 },
      ),
    ).toThrow(/102\.01/);
  });

  it("generates valid SAT Anexo 24 v1.3 BalanzaComprobacion XML for Normal and Complementaria", () => {
    const normal = formatSatBalanzaXml(sampleTrialBalance, {
      rfc: "PUL200101ABC",
      year: 2026,
      month: 3,
      tipoEnvio: "N",
    });
    expect(normal.filename).toBe("PUL200101ABC202603BN.xml");
    expect(normal.content).toContain('TipoEnvio="N"');
    expect(normal.content).toContain(
      '<BCE:Ctas NumCta="102.01" SaldoIni="1000.00" Debe="500.00" Haber="200.00" SaldoFin="1300.00"/>',
    );
    expect(normal.content).toContain(
      '<BCE:Ctas NumCta="201.01" SaldoIni="1000.00" Debe="200.00" Haber="500.00" SaldoFin="1300.00"/>',
    );

    const comp = formatSatBalanzaXml(sampleTrialBalance, {
      rfc: "PUL200101ABC",
      year: 2026,
      month: 3,
      tipoEnvio: "C",
      fechaModBal: "2026-04-05",
    });
    expect(comp.filename).toBe("PUL200101ABC202603BC.xml");
    expect(comp.content).toContain('TipoEnvio="C" FechaModBal="2026-04-05"');
  });

  it("generates CONTPAQi TXT with P header, AD UUID association and M debit/credit lines", () => {
    const { filename, content } = formatContpaqiTxt(sampleJournals, {
      period: "2026-03",
      version: 1,
    });
    expect(filename).toBe("contpaqi-polizas-2026-03-v1.txt");
    const lines = content.split("\r\n");
    expect(lines[0]).toMatch(/^P  20260315 3 000012 /);
    expect(lines[1]).toBe("AD A1B2C3D4-E5F6-4789-ABCD-0123456789EF");
    expect(lines[2]).toContain("M  602.01 Sucursal Roma 0 1000.00");
    expect(lines[3]).toContain("M  201.01 Sucursal Roma 1 1000.00");
  });

  it("generates Aspel COI CSV with SAT code, UUID and neutralized spreadsheet formulas", () => {
    const { filename, content } = formatCoiCsv(sampleJournals, {
      period: "2026-03",
      version: 1,
    });
    expect(filename).toBe("aspel-coi-polizas-2026-03-v1.csv");
    expect(content).toContain("CodigoSAT,Debe,Haber,ConceptoPartida,Sucursal,CfdiUUID");
    expect(content).toContain("601.45,1000.00,0.00");
    expect(content).toContain("a1b2c3d4-e5f6-4789-abcd-0123456789ef");
    expect(content).toContain("\"'=SUM(A1:A2)\"");
  });
});
