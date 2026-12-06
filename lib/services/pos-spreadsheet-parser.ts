/**
 * QSR-INV-04 (Task 6) — Parser universal de reportes POS (`.xlsx`, `.csv`, `.txt`, `.tsv`).
 *
 * Los POS mexicanos (SoftRestaurant, SICAR, Aspel, portales de delivery) suelen
 * exportar Excel `.xlsx` con 2–6 filas de encabezado/título/logo arriba de la
 * tabla real. Este módulo extrae la tabla, localiza la fila real de encabezados
 * mediante `guessMapping` y entrega un `csvText` RFC4180 listo para
 * `SalesIngestService.buildRows`.
 */
import ExcelJS from "exceljs";
import { detectDelimiter, guessMapping, splitCsv } from "./sales-ingest-pure";

export interface ParsedPosSpreadsheet {
  format: "xlsx" | "csv";
  headers: string[];
  csvText: string;
  delimiter: "," | ";" | "\t";
  /** Índice 0-based en la hoja original donde se detectaron los encabezados. */
  headerRowIndex: number;
  rowCount: number;
}

const MAX_HEADER_SCAN_ROWS = 15;

function escapeCsvCell(value: string): string {
  const clean = value.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (clean.includes(",") || clean.includes('"') || clean.includes("\n")) {
    return `"${clean.replace(/"/g, '""')}"`;
  }
  return clean;
}

function rowsToCsv(rows: string[][]): string {
  return rows.map((row) => row.map(escapeCsvCell).join(",")).join("\n");
}

function formatExcelCellValue(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "";
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === "object") {
    if ("result" in value && value.result !== undefined) {
      return formatExcelCellValue(value.result as ExcelJS.CellValue);
    }
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text ?? "").join("").trim();
    }
    if ("text" in value && typeof value.text === "string") {
      return value.text.trim();
    }
  }
  return String(value).trim();
}

/**
 * Busca la fila real de encabezados dentro de las primeras `MAX_HEADER_SCAN_ROWS`
 * filas. Prioriza la fila donde `guessMapping` identifica más campos (producto,
 * cantidad, fecha, importe, clave); si ninguna dispara `guessMapping`, cae a la
 * primera fila con ≥2 celdas no vacías.
 */
export function findHeaderRowIndex(rows: string[][]): number {
  const limit = Math.min(rows.length, MAX_HEADER_SCAN_ROWS);
  let bestIdx = -1;
  let bestScore = -1;

  for (let i = 0; i < limit; i++) {
    const candidate = rows[i].map((c) => c.trim()).filter(Boolean);
    if (candidate.length < 2) continue;

    const guessed = guessMapping(candidate);
    if (guessed) {
      const score =
        2 +
        (guessed.saleDate ? 1 : 0) +
        (guessed.totalRevenue ? 1 : 0) +
        (guessed.productKey ? 1 : 0);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
  }

  if (bestIdx >= 0) return bestIdx;

  for (let i = 0; i < limit; i++) {
    if (rows[i].filter((c) => c.trim().length > 0).length >= 2) return i;
  }
  return 0;
}

export function isExcelSpreadsheetFile(fileName: string, mimeType?: string): boolean {
  const lower = fileName.trim().toLowerCase();
  const mime = (mimeType ?? "").trim().toLowerCase();
  return (
    lower.endsWith(".xlsx") ||
    mime === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  );
}

export function isLegacyXlsFile(fileName: string, mimeType?: string): boolean {
  const lower = fileName.trim().toLowerCase();
  const mime = (mimeType ?? "").trim().toLowerCase();
  return lower.endsWith(".xls") && !lower.endsWith(".xlsx") && mime !== "text/csv";
}

function detectDelimiterMultiline(text: string): "," | ";" | "\t" {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, MAX_HEADER_SCAN_ROWS);

  let commas = 0;
  let semis = 0;
  let tabs = 0;
  for (const line of lines) {
    for (const ch of line) {
      if (ch === ",") commas++;
      else if (ch === ";") semis++;
      else if (ch === "\t") tabs++;
    }
  }

  if (tabs > commas && tabs > semis && tabs > 0) return "\t";
  if (semis > commas && semis > 0) return ";";
  if (commas > 0) return ",";

  const fallback = detectDelimiter(text);
  return fallback === "\t" ? "\t" : fallback === ";" ? ";" : ",";
}

export async function parsePosSpreadsheetBuffer(
  buffer: Buffer,
  fileName: string,
  mimeType?: string,
): Promise<ParsedPosSpreadsheet> {
  if (isLegacyXlsFile(fileName, mimeType)) {
    throw new Error(
      "Formato Excel antiguo (.xls) no soportado directamente. Guárdalo como .xlsx o .csv y vuelve a subirlo.",
    );
  }

  if (isExcelSpreadsheetFile(fileName, mimeType)) {
    const workbook = new ExcelJS.Workbook();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await workbook.xlsx.load(buffer as any);
    const sheet = workbook.worksheets.find((ws) => ws.rowCount > 0) ?? workbook.worksheets[0];
    if (!sheet) {
      throw new Error("El archivo Excel no contiene hojas con datos.");
    }

    const rawRows: string[][] = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const values: string[] = [];
      const colCount = Math.max(row.cellCount, row.actualCellCount);
      for (let col = 1; col <= colCount; col++) {
        values.push(formatExcelCellValue(row.getCell(col).value));
      }
      if (values.some((v) => v.length > 0)) {
        rawRows.push(values);
      }
    });

    if (rawRows.length === 0) {
      throw new Error("La hoja de Excel está vacía.");
    }

    const headerRowIndex = findHeaderRowIndex(rawRows);
    const sliced = rawRows.slice(headerRowIndex);
    const headers = (sliced[0] ?? []).map((h) => h.trim()).filter(Boolean);
    const csvText = rowsToCsv(sliced);

    return {
      format: "xlsx",
      headers,
      csvText,
      delimiter: ",",
      headerRowIndex,
      rowCount: Math.max(0, sliced.length - 1),
    };
  }

  // CSV / TSV / TXT
  const text = buffer.toString("utf8").replace(/^\uFEFF/, "");
  const delimiter = detectDelimiterMultiline(text);
  const rawRows = splitCsv(text, delimiter);
  if (rawRows.length === 0) {
    return {
      format: "csv",
      headers: [],
      csvText: "",
      delimiter,
      headerRowIndex: 0,
      rowCount: 0,
    };
  }

  const headerRowIndex = findHeaderRowIndex(rawRows);
  const sliced = rawRows.slice(headerRowIndex);
  const headers = (sliced[0] ?? []).map((h) => h.trim()).filter(Boolean);
  const csvText = headerRowIndex === 0 ? text : rowsToCsv(sliced);

  return {
    format: "csv",
    headers,
    csvText,
    delimiter: headerRowIndex === 0 ? delimiter : ",",
    headerRowIndex,
    rowCount: Math.max(0, sliced.length - 1),
  };
}
