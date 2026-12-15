import type { NextRequest } from "next/server";
import { journalError, journalJson, journalPrincipal, journalResponse } from "@/lib/services/accounting/journal-http";
import {
  annualCloseInputSchema,
  generateAnnualClosingJournal,
} from "@/lib/services/accounting/close-service";

export async function POST(req: NextRequest) {
  try {
    const body = annualCloseInputSchema.parse(await journalJson(req));
    const ctx = await journalPrincipal(req, body.dryRun ? "read" : "publish", {
      requireActiveMode: true,
    });
    const result = await generateAnnualClosingJournal(ctx, body);
    return journalResponse(result, body.dryRun ? 200 : 201);
  } catch (error) {
    return journalError(error);
  }
}
