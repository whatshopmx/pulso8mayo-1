/**
 * Backfill idempotente de `due_date` para obligaciones pendientes que quedaron
 * sin fecha de vencimiento antes de unificar `resolveInvoiceDueDate`.
 *
 * Recorre cada empresa bajo `withCompanyContext` para respetar RLS incluso con
 * el rol de runtime.
 *
 * Uso:
 *   pnpm exec tsx scripts/backfill-invoice-due-dates.ts                     # dry-run (solo facturas)
 *   pnpm exec tsx scripts/backfill-invoice-due-dates.ts --apply             # aplica en facturas PENDING
 *   pnpm exec tsx scripts/backfill-invoice-due-dates.ts --include-expenses  # dry-run también en gastos APPROVED
 *   pnpm exec tsx scripts/backfill-invoice-due-dates.ts --apply --include-expenses
 */
import "dotenv/config";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { companies, invoices, operatingExpenses, suppliers } from "@/lib/db/schema";
import { resolveInvoiceDueDate } from "@/lib/services/invoice-due-date";

async function main() {
  const apply = process.argv.includes("--apply");
  const includeExpenses = process.argv.includes("--include-expenses");

  const companyRows = await db
    .select({ id: companies.id, name: companies.name })
    .from(companies);

  console.log(
    `[backfill-due-dates] Empresas: ${companyRows.length} | modo: ${apply ? "APPLY" : "DRY-RUN"} | gastos: ${includeExpenses ? "INCLUIDOS" : "SOLO REPORTE"}`,
  );

  let totalInvoicesUpdated = 0;
  let totalInvoicesSkipped = 0;
  let totalExpensesMissing = 0;
  let totalExpensesUpdated = 0;

  for (const company of companyRows) {
    await withCompanyContext({ companyId: company.id }, async (tx) => {
      const invCandidates = await tx
        .select({
          id: invoices.id,
          folio: invoices.folio,
          serie: invoices.serie,
          fecha: invoices.fecha,
          destination: invoices.destination,
          paymentTermsDays: suppliers.paymentTermsDays,
        })
        .from(invoices)
        .leftJoin(
          suppliers,
          and(eq(invoices.supplierId, suppliers.id), eq(invoices.companyId, suppliers.companyId)),
        )
        .where(
          and(
            eq(invoices.companyId, company.id),
            eq(invoices.paymentStatus, "PENDING"),
            isNull(invoices.dueDate),
          ),
        );

      const expCandidates = await tx
        .select({
          id: operatingExpenses.id,
          folio: operatingExpenses.folio,
          description: operatingExpenses.description,
          businessDate: operatingExpenses.businessDate,
          createdAt: operatingExpenses.createdAt,
        })
        .from(operatingExpenses)
        .where(
          and(
            eq(operatingExpenses.companyId, company.id),
            eq(operatingExpenses.status, "APPROVED"),
            isNull(operatingExpenses.dueDate),
          ),
        );

      totalExpensesMissing += expCandidates.length;

      if (invCandidates.length > 0 || expCandidates.length > 0) {
        console.log(
          `\nEmpresa: ${company.name} (${company.id}) — facturas PENDING sin due_date: ${invCandidates.length}, gastos APPROVED sin due_date: ${expCandidates.length}`,
        );
      }

      for (const row of invCandidates) {
        try {
          const dueDate = resolveInvoiceDueDate({
            invoiceDateIso: row.fecha,
            supplierPaymentTermsDays: row.paymentTermsDays ?? 0,
          });
          const label = [row.serie, row.folio].filter(Boolean).join("-") || row.id.slice(0, 8);
          if (apply) {
            await tx
              .update(invoices)
              .set({ dueDate, updatedAt: new Date() })
              .where(
                and(
                  eq(invoices.id, row.id),
                  eq(invoices.companyId, company.id),
                  isNull(invoices.dueDate),
                ),
              );
          }
          console.log(
            `  [INVOICE] ${apply ? "UPDATED" : "WOULD_UPDATE"} ${label} (${row.destination}) fecha=${row.fecha.slice(0, 10)} terms=${row.paymentTermsDays ?? 0}d -> dueDate=${dueDate}`,
          );
          totalInvoicesUpdated++;
        } catch (err) {
          console.warn(
            `  [INVOICE] SKIPPED ${row.id}: ${err instanceof Error ? err.message : String(err)}`,
          );
          totalInvoicesSkipped++;
        }
      }

      for (const exp of expCandidates) {
        const fallbackDue =
          exp.businessDate ?? exp.createdAt.toISOString().slice(0, 10);
        const label = exp.folio || exp.id.slice(0, 8);
        if (includeExpenses && apply) {
          await tx
            .update(operatingExpenses)
            .set({ dueDate: fallbackDue, updatedAt: new Date() })
            .where(
              and(
                eq(operatingExpenses.id, exp.id),
                eq(operatingExpenses.companyId, company.id),
                isNull(operatingExpenses.dueDate),
              ),
            );
          console.log(
            `  [EXPENSE] UPDATED ${label} "${exp.description.slice(0, 40)}" -> dueDate=${fallbackDue}`,
          );
          totalExpensesUpdated++;
        } else {
          console.log(
            `  [EXPENSE] ${includeExpenses ? "WOULD_UPDATE" : "REPORT_ONLY"} ${label} "${exp.description.slice(0, 40)}" -> fallback=${fallbackDue}`,
          );
        }
      }
    });
  }

  console.log(
    `\n[backfill-due-dates] Resumen: facturas ${totalInvoicesUpdated} ${apply ? "actualizadas" : "por actualizar"} (${totalInvoicesSkipped} omitidas) | gastos APPROVED sin due_date: ${totalExpensesMissing} (${totalExpensesUpdated} actualizados).`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error("[backfill-due-dates] Error fatal:", err);
  process.exit(1);
});
