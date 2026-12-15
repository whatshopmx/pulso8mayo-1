import type { NextRequest } from "next/server";
import { z } from "zod";
import { journalError, journalJson, journalPrincipal, journalResponse } from "@/lib/services/accounting/journal-http";
import {
  employerTaxPaymentSchema,
  employerTaxProvisionSchema,
  listEmployerTaxFacts,
  recordEmployerTaxPayment,
  recordEmployerTaxProvision,
} from "@/lib/services/accounting/employer-tax-adapter";

export async function GET(req: NextRequest) {
  try {
    const ctx = await journalPrincipal(req, "read");
    const sp = req.nextUrl.searchParams;
    const query = z
      .object({
        year: z.coerce.number().int().min(2000).max(2100).optional(),
        month: z.coerce.number().int().min(1).max(12).optional(),
        branchId: z.uuid().nullable().optional(),
      })
      .parse({
        year: sp.get("year") || undefined,
        month: sp.get("month") || undefined,
        branchId: sp.get("branchId") || null,
      });
    const items = await listEmployerTaxFacts(ctx, query);
    return journalResponse({ items });
  } catch (error) {
    return journalError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await journalPrincipal(req, "publish");
    const body = employerTaxProvisionSchema.parse(await journalJson(req));
    const result = await recordEmployerTaxProvision(ctx, body);
    return journalResponse(result, 201);
  } catch (error) {
    return journalError(error);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await journalPrincipal(req, "publish");
    const body = employerTaxPaymentSchema.parse(await journalJson(req));
    const result = await recordEmployerTaxPayment(ctx, body);
    return journalResponse(result, 200);
  } catch (error) {
    return journalError(error);
  }
}
