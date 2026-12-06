import { NextRequest, NextResponse } from "next/server";
import { requireTenantAuth } from "@/lib/api/with-auth";
import { hasPermission, type Role } from "@/lib/permissions";
import { isApiError } from "@/lib/api/error";
import { assertPosUploadValid } from "@/lib/storage/pos-upload";
import { parsePosSpreadsheetBuffer } from "@/lib/services/pos-spreadsheet-parser";

/**
 * POST /api/inventory/sales-entry/parse-file
 * Parsea server-side archivos `.xlsx` o `.csv` (saltando filas de encabezado/logo)
 * para previsualizar columnas y filas en `/dashboard/inventory/sales-entry` sin
 * incluir `exceljs` en el bundle del navegador.
 */
export async function POST(req: NextRequest) {
  try {
    const { user } = await requireTenantAuth();
    const role = user.role as Role;
    if (!hasPermission(role, "inventory", "manage")) {
      return NextResponse.json(
        { error: "No tienes permisos para cargar archivos POS" },
        { status: 403 },
      );
    }

    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    if (!file || typeof file.arrayBuffer !== "function") {
      return NextResponse.json({ error: "Selecciona un archivo POS válido." }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    try {
      assertPosUploadValid({
        byteLength: buffer.length,
        mimeType: file.type || "application/octet-stream",
      });
    } catch (validationErr) {
      return NextResponse.json(
        { error: validationErr instanceof Error ? validationErr.message : "Archivo POS inválido." },
        { status: 400 },
      );
    }

    const parsed = await parsePosSpreadsheetBuffer(buffer, file.name, file.type);
    return NextResponse.json(parsed);
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "No se pudo leer el archivo POS." },
      { status: 400 },
    );
  }
}
