/**
 * Backfill idempotente de `invoices.due_date` para facturas `PENDING` que
 * quedaron sin fecha de vencimiento antes de unificar `resolveInvoiceDueDate`.
 *
 * Uso:
 *   pnpm exec tsx scripts/backfill-invoice-due-dates.ts            # dry-run (por defecto)
 *   pnpm exec tsx scripts/backfill-invoice-due-dates.ts --apply    # aplica cambios en DB
 */
import "dotenv/config";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { invoices, suppliers } from "@/lib/db/schema";
import { resolveInvoiceDueDate } from "@/lib/services/invoice-due-date";

async function main() {
  const apply = process.argv.includes("--apply");

  const candidates = await db
    .select({
      id: invoices.id,
      companyId: invoices.companyId,
      folio: invoices.folio,
      serie: invoices.serie,
      fecha: invoices.fecha,
      destination: invoices.destination,
      supplierId: invoices.supplierId,
      paymentTermsDays: suppliers.paymentTermsDays,
    })
    .from(invoices)
    .leftJoin(
      suppliers,
      and(eq(invoices.supplierId, suppliers.id), eq(invoices.companyId, suppliers.companyId)),
    )
    .where(and(eq(invoices.paymentStatus, "PENDING"), isNull(invoices.dueDate)));

  console.log(
    `[backfill-invoice-due-dates] Encontradas ${candidates.length} factura(s) PENDING sin due_date (modo: ${apply ? "APPLY" : "DRY-RUN"}).`,
  );

  let updated = 0;
  let skipped = 0;

  for (const row of candidates) {
    try {
      const dueDate = resolveInvoiceDueDate({
        invoiceDateIso: row.fecha,
        supplierPaymentTermsDays: row.paymentTermsDays ?? 0,
      });

      const label = [row.serie, row.folio].filter(Boolean).join("-") || row.id.slice(0, 8);
      if (apply) {
        await db
          .update(invoices)
          .set({
            dueDate,
            updatedAt: new Date(),
          })
          .where(and(eq(invoices.id, row.id), isNull(invoices.dueDate)));
      }
      console.log(
        `  ${apply ? "UPDATED" : "WOULD_UPDATE"} ${label} (${row.destination}) fecha=${row.fecha.slice(0, 10)} terms=${row.paymentTermsDays ?? 0}d -> dueDate=${dueDate}`,
      );
      updated++;
    } catch (err) {
      console.warn(
        `  SKIPPED ${row.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
      skipped++;
    }
  }

  console.log(
    `[backfill-invoice-due-dates] Resumen: ${updated} ${apply ? "actualizadas" : "por actualizar"}, ${skipped} omitidas.`,
  );

  await db.execute(sql`select 1`);
  process.exit(0);
}

main().catch((err) => {
  console.error("[backfill-invoice-due-dates] Error fatal:", err);
  process.exit(1);
});
