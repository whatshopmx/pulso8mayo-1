import { asc, eq } from "drizzle-orm";
import { inngest } from "@/lib/inngest/client";
import { db } from "@/lib/db";
import { accountingCompanySettings } from "@/lib/db/schema";
import { isAccountingPostingEnabled } from "@/lib/services/accounting/expense-adapter";
import { generateMonthlyDepreciationDraftsForCompany } from "@/lib/services/accounting/depreciation-service";

/**
 * Month-end durable cron (1st of each month at 06:15 UTC):
 * Generates DRAFT depreciation journals for the prior month across companies
 * with accounting posting enabled. Never auto-posts without accountant review.
 */
export const cronAccountingMonthlyDepreciation = inngest.createFunction(
  {
    id: "cron-accounting-monthly-depreciation",
    retries: 3,
    concurrency: 1,
    triggers: [{ cron: "TZ=America/Mexico_City 15 6 1 * *" }],
  },
  async ({ step }) => {
    if (!isAccountingPostingEnabled()) return { enabled: false };

    const now = new Date();
    const prevMonthDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    const year = prevMonthDate.getUTCFullYear();
    const month = prevMonthDate.getUTCMonth() + 1;

    const companies = await step.run("active-accounting-companies", () =>
      db
        .select({ companyId: accountingCompanySettings.companyId })
        .from(accountingCompanySettings)
        .where(eq(accountingCompanySettings.postingEnabled, true))
        .orderBy(asc(accountingCompanySettings.companyId)),
    );

    const results: { companyId: string; status: string }[] = [];
    for (const row of companies) {
      const outcome = await step.run(`depreciate-${row.companyId}`, async () => {
        try {
          await generateMonthlyDepreciationDraftsForCompany(row.companyId, year, month);
          return "OK";
        } catch {
          return "SKIPPED_OR_CLOSED";
        }
      });
      results.push({ companyId: row.companyId, status: outcome });
    }

    return { year, month, processed: results.length, results };
  },
);
