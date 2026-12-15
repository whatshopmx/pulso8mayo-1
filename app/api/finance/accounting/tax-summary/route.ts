import type { NextRequest } from "next/server";
import { journalError, journalPrincipal, journalResponse } from "@/lib/services/accounting/journal-http";
import { getTaxDeterminationSummary } from "@/lib/services/accounting/tax-determination-service";

export async function GET(req: NextRequest) {
  try {
    const ctx = await journalPrincipal(req, "read", { requireActiveMode: true });
    const sp = req.nextUrl.searchParams;
    const now = new Date();
    const defaultFrom = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-01`;
    const lastDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
    const defaultTo = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;

    return journalResponse(
      await getTaxDeterminationSummary(ctx, {
        fromDate: sp.get("fromDate") || defaultFrom,
        toDate: sp.get("toDate") || defaultTo,
        branchId: sp.get("branchId") || null,
        legalEntityId: sp.get("legalEntityId") || null,
      }),
    );
  } catch (error) {
    return journalError(error);
  }
}
