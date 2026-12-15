import { ApiError } from "@/lib/api/error";
import { SAT_GROUP_CODE_REGEX } from "./account-service";

export interface SatCatalogAccount {
  code: string;
  name: string;
  normalBalance: "DEBIT" | "CREDIT";
  satGroupCode: string | null;
  parentCode: string | null;
  active: boolean;
}

export interface SatTrialBalanceAccount {
  code: string;
  name: string;
  normalBalance: "DEBIT" | "CREDIT";
  satGroupCode: string | null;
  openingDebitCents: number;
  openingCreditCents: number;
  periodDebitCents: number;
  periodCreditCents: number;
  closingDebitCents: number;
  closingCreditCents: number;
}

export interface MexicanExportJournalLine {
  journalId: string;
  journalNumber: number | null;
  accountingDate: string;
  sourceType: string | null;
  branchName: string | null;
  description: string;
  accountCode: string;
  accountName: string;
  satGroupCode: string | null;
  debitCents: number;
  creditCents: number;
  memo: string | null;
  cfdiUuids: string[];
}

export interface SatXmlHeader {
  rfc: string | null;
  year: number;
  month: number;
  tipoEnvio?: "N" | "C";
  fechaModBal?: string;
}

const RFC_REGEX = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/;
const FORMULA_PREFIX_RE = /^[\s]*[=+\-@\t\r]/;

function sanitizeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  const raw = String(value);
  const safe = FORMULA_PREFIX_RE.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r']/.test(safe)) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function sanitizeLineText(value: string, maxLen = 100): string {
  return value.replace(/[\r\n\t]+/g, " ").trim().slice(0, maxLen);
}

function formatCents(cents: number): string {
  return (cents / 100).toFixed(2);
}

function normalizeAndValidateRfc(rfc: string | null | undefined): string {
  const clean = (rfc ?? "").trim().toUpperCase();
  if (!clean || !RFC_REGEX.test(clean)) {
    throw ApiError.badRequest(
      "La empresa requiere un RFC válido (12 o 13 caracteres) configurado antes de generar XML SAT Anexo 24.",
    );
  }
  return clean;
}

function inferContpaqiPolicyType(sourceType: string | null): { code: "1" | "2" | "3"; label: "Ig" | "Eg" | "Dr" } {
  if (!sourceType) return { code: "3", label: "Dr" };
  if (["DAILY_SALES_CUT", "GATEWAY_SETTLEMENT"].includes(sourceType)) {
    return { code: "1", label: "Ig" };
  }
  if (
    [
      "EXPENSE_PAYMENT",
      "INVOICE_PAYMENT",
      "SERVICE_ORDER_PAYMENT",
      "PAYROLL_PAYMENT",
      "PETTY_CASH_OUT",
      "PETTY_CASH_REPLENISHMENT",
    ].includes(sourceType)
  ) {
    return { code: "2", label: "Eg" };
  }
  return { code: "3", label: "Dr" };
}

/**
 * Generates SAT Anexo 24 v1.3 CatalogoCuentas XML.
 * Validates that every exported account has a valid `satGroupCode`.
 */
export function formatSatCatalogoXml(
  accounts: readonly SatCatalogAccount[],
  header: SatXmlHeader,
): { filename: string; content: string } {
  const rfc = normalizeAndValidateRfc(header.rfc);
  const monthStr = String(header.month).padStart(2, "0");

  const missing = accounts.filter(a => !a.satGroupCode || !SAT_GROUP_CODE_REGEX.test(a.satGroupCode));
  if (missing.length > 0) {
    const sample = missing
      .slice(0, 8)
      .map(a => `${a.code} (${a.name})`)
      .join(", ");
    throw ApiError.conflict(
      `Falta código agrupador SAT Anexo 24 en ${missing.length} cuenta(s): ${sample}${missing.length > 8 ? "…" : ""}.`,
    );
  }

  const byCode = new Map(accounts.map(a => [a.code, a]));
  const depthOf = (acc: SatCatalogAccount): number => {
    let depth = 1;
    let cursor = acc.parentCode;
    const seen = new Set<string>([acc.code]);
    while (cursor && !seen.has(cursor) && depth < 10) {
      seen.add(cursor);
      const parent = byCode.get(cursor);
      if (!parent) break;
      depth += 1;
      cursor = parent.parentCode;
    }
    return depth;
  };

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<catalogocuentas:Catalogo xmlns:catalogocuentas="http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/CatalogoCuentas" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/CatalogoCuentas http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/CatalogoCuentas/CatalogoCuentas_1_3.xsd" Version="1.3" RFC="${escapeXml(rfc)}" Mes="${monthStr}" Anio="${header.year}">`,
  ];

  const sorted = [...accounts].sort((a, b) => a.code.localeCompare(b.code));
  for (const acc of sorted) {
    const natur = acc.normalBalance === "DEBIT" ? "D" : "A";
    const nivel = depthOf(acc);
    const subCtaAttr =
      acc.parentCode && byCode.has(acc.parentCode)
        ? ` SubCtaDe="${escapeXml(acc.parentCode)}"`
        : "";
    lines.push(
      `  <catalogocuentas:Ctas CodAgrup="${escapeXml(acc.satGroupCode!)}" NumCta="${escapeXml(acc.code)}" Desc="${escapeXml(acc.name)}"${subCtaAttr} Nivel="${nivel}" Natur="${natur}"/>`,
    );
  }

  lines.push("</catalogocuentas:Catalogo>");

  return {
    filename: `${rfc}${header.year}${monthStr}CT.xml`,
    content: lines.join("\n"),
  };
}

/**
 * Generates SAT Anexo 24 v1.3 BalanzaComprobacion XML.
 * Validates that every account with balance or movements has a valid `satGroupCode`.
 */
export function formatSatBalanzaXml(
  rows: readonly SatTrialBalanceAccount[],
  header: SatXmlHeader,
): { filename: string; content: string } {
  const rfc = normalizeAndValidateRfc(header.rfc);
  const monthStr = String(header.month).padStart(2, "0");
  const tipoEnvio = header.tipoEnvio ?? "N";

  const activeRows = rows.filter(
    r =>
      r.openingDebitCents !== 0 ||
      r.openingCreditCents !== 0 ||
      r.periodDebitCents !== 0 ||
      r.periodCreditCents !== 0 ||
      r.closingDebitCents !== 0 ||
      r.closingCreditCents !== 0,
  );

  const missing = activeRows.filter(r => !r.satGroupCode || !SAT_GROUP_CODE_REGEX.test(r.satGroupCode));
  if (missing.length > 0) {
    const sample = missing
      .slice(0, 8)
      .map(r => `${r.code} (${r.name})`)
      .join(", ");
    throw ApiError.conflict(
      `No se puede emitir la Balanza SAT: faltan códigos agrupadores Anexo 24 en ${missing.length} cuenta(s) con saldo: ${sample}${missing.length > 8 ? "…" : ""}.`,
    );
  }

  const fechaModAttr =
    tipoEnvio === "C" && header.fechaModBal
      ? ` FechaModBal="${escapeXml(header.fechaModBal)}"`
      : "";

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<BCE:Balanza xmlns:BCE="http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/BalanzaComprobacion" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/BalanzaComprobacion http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/BalanzaComprobacion/BalanzaComprobacion_1_3.xsd" Version="1.3" RFC="${escapeXml(rfc)}" Mes="${monthStr}" Anio="${header.year}" TipoEnvio="${tipoEnvio}"${fechaModAttr}>`,
  ];

  const sorted = [...activeRows].sort((a, b) => a.code.localeCompare(b.code));
  for (const row of sorted) {
    const saldoIni =
      row.normalBalance === "DEBIT"
        ? row.openingDebitCents - row.openingCreditCents
        : row.openingCreditCents - row.openingDebitCents;
    const saldoFin =
      row.normalBalance === "DEBIT"
        ? row.closingDebitCents - row.closingCreditCents
        : row.closingCreditCents - row.closingDebitCents;

    lines.push(
      `  <BCE:Ctas NumCta="${escapeXml(row.code)}" SaldoIni="${formatCents(saldoIni)}" Debe="${formatCents(row.periodDebitCents)}" Haber="${formatCents(row.periodCreditCents)}" SaldoFin="${formatCents(saldoFin)}"/>`,
    );
  }

  lines.push("</BCE:Balanza>");

  return {
    filename: `${rfc}${header.year}${monthStr}B${tipoEnvio}.xml`,
    content: lines.join("\n"),
  };
}

/**
 * Generates CONTPAQi Contabilidad import TXT layout:
 * - `P` header per journal (YYYYMMDD, tipo, folio, concepto)
 * - `AD` CFDI UUID association lines per linked UUID
 * - `M` movement lines (account, reference, 0=Cargo/1=Abono, amount, memo)
 */
export function formatContpaqiTxt(
  journalLines: readonly MexicanExportJournalLine[],
  meta: { period: string; version: number },
): { filename: string; content: string } {
  const byJournal = new Map<string, MexicanExportJournalLine[]>();
  for (const line of journalLines) {
    const group = byJournal.get(line.journalId) ?? [];
    group.push(line);
    byJournal.set(line.journalId, group);
  }

  const out: string[] = [];
  let seq = 1;
  for (const lines of byJournal.values()) {
    const head = lines[0];
    if (!head) continue;
    const yyyymmdd = head.accountingDate.replaceAll("-", "");
    const { code: tipoPoliza } = inferContpaqiPolicyType(head.sourceType);
    const folio = String(head.journalNumber ?? seq).padStart(6, "0");
    const concepto = sanitizeLineText(head.description, 100);
    // P  Fecha TipoPoliza Numero Clase Diario Concepto SistOrig Impresa Ajuste
    out.push(`P  ${yyyymmdd} ${tipoPoliza} ${folio} 1 000 ${concepto} 11 0 0`);

    const uuids = [...new Set(lines.flatMap(l => l.cfdiUuids))].sort();
    for (const uuid of uuids) {
      out.push(`AD ${uuid.toUpperCase()}`);
    }

    for (const line of lines) {
      const isDebit = line.debitCents > 0;
      const tipoMovto = isDebit ? "0" : "1";
      const amount = formatCents(isDebit ? line.debitCents : line.creditCents);
      const ref = sanitizeLineText(line.branchName ?? "CORP", 20);
      const memo = sanitizeLineText(line.memo ?? head.description, 100);
      const uuidTag = uuids.length === 1 ? ` ${uuids[0].toUpperCase()}` : "";
      // M  Cuenta Referencia TipoMovto Importe Diario ImporteME Concepto
      out.push(`M  ${line.accountCode} ${ref} ${tipoMovto} ${amount} 000 0.00 ${memo}${uuidTag}`);
    }
    seq += 1;
  }

  return {
    filename: `contpaqi-polizas-${meta.period}-v${meta.version}.txt`,
    content: out.join("\r\n"),
  };
}

/**
 * Generates Aspel COI compatible tabular CSV with formula-injection sanitization.
 */
export function formatCoiCsv(
  journalLines: readonly MexicanExportJournalLine[],
  meta: { period: string; version: number },
): { filename: string; content: string } {
  const out: string[] = [
    "TipoPoliza,NumeroPoliza,Fecha,ConceptoPoliza,Cuenta,NombreCuenta,CodigoSAT,Debe,Haber,ConceptoPartida,Sucursal,CfdiUUID",
  ];

  for (const line of journalLines) {
    const { label } = inferContpaqiPolicyType(line.sourceType);
    out.push(
      [
        sanitizeCsvCell(label),
        sanitizeCsvCell(line.journalNumber ?? ""),
        sanitizeCsvCell(line.accountingDate),
        sanitizeCsvCell(line.description),
        sanitizeCsvCell(line.accountCode),
        sanitizeCsvCell(line.accountName),
        sanitizeCsvCell(line.satGroupCode ?? ""),
        formatCents(line.debitCents),
        formatCents(line.creditCents),
        sanitizeCsvCell(line.memo ?? ""),
        sanitizeCsvCell(line.branchName ?? "Corporativo"),
        sanitizeCsvCell(line.cfdiUuids.join(";")),
      ].join(","),
    );
  }

  return {
    filename: `aspel-coi-polizas-${meta.period}-v${meta.version}.csv`,
    content: out.join("\n"),
  };
}
