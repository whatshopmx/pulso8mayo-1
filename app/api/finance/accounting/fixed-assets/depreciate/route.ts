import type { NextRequest } from "next/server";
import { journalError, journalJson, journalPrincipal, journalResponse } from "@/lib/services/accounting/journal-http";
import {
  generateDepreciationSchema,
  generateMonthlyDepreciationJournals,
} from "@/lib/services/accounting/depreciation-service";

export async function POST(req: NextRequest) {
  try {
    const body = generateDepreciationSchema.parse(await journalJson(req));
    const ctx = await journalPrincipal(req, body.mode === "POSTED" ? "publish" : "create");
    const result = await generateMonthlyDepreciationJournals(ctx, body);
    return journalResponse(result, 201);
  } catch (error) {
    return journalError(error);
  }
}
