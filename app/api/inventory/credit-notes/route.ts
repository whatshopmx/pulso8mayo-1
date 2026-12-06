import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { hasPermission, type Role } from "@/lib/permissions";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { creditNotes, invoices, suppliers } from "@/lib/db/schema";
import { eq, and, desc } from "drizzle-orm";

export async function GET(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session?.user?.companyId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const role = ((session.user as { role?: Role }).role ?? "EMPLEADO") as Role;
    if (!hasPermission(role, "inventory", "read")) {
      return NextResponse.json({ error: "No tienes permisos para consultar notas de crédito" }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const invoiceId = searchParams.get("invoiceId");

    const conditions = [eq(creditNotes.companyId, session.user.companyId)];
    if (invoiceId) conditions.push(eq(creditNotes.invoiceId, invoiceId));

    const list = await withCompanyContext({ companyId: session.user.companyId, actorId: session.user.id }, (tx) =>
      tx.select({
        id: creditNotes.id,
        uuid: creditNotes.uuid,
        folio: creditNotes.folio,
        serie: creditNotes.serie,
        fecha: creditNotes.fecha,
        subtotal: creditNotes.subtotal,
        taxAmount: creditNotes.taxAmount,
        total: creditNotes.total,
        currency: creditNotes.currency,
        reason: creditNotes.reason,
        createdAt: creditNotes.createdAt,
        invoiceFolio: invoices.folio,
        invoiceSerie: invoices.serie,
        invoiceTotal: invoices.total,
        supplierName: suppliers.name,
      })
        .from(creditNotes)
        .leftJoin(invoices, eq(creditNotes.invoiceId, invoices.id))
        .leftJoin(suppliers, eq(invoices.supplierId, suppliers.id))
        .where(and(...conditions))
        .orderBy(desc(creditNotes.createdAt))
    );

    return NextResponse.json({ success: true, data: list });
  } catch (error) {
    console.error("[CreditNotes] Error listing:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session?.user?.companyId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const role = ((session.user as { role?: Role }).role ?? "EMPLEADO") as Role;
    if (!hasPermission(role, "inventory", "create")) {
      return NextResponse.json({ error: "No tienes permisos para crear notas de crédito" }, { status: 403 });
    }

    const body = await req.json();
    const { invoiceId, reason } = body;

    if (!invoiceId) {
      return NextResponse.json({ error: "invoiceId required" }, { status: 400 });
    }

    const outcome = await withCompanyContext({ companyId: session.user.companyId, actorId: session.user.id }, async (tx) => {
      const [invoice] = await tx.select()
        .from(invoices)
        .where(and(eq(invoices.id, invoiceId), eq(invoices.companyId, session.user.companyId!)))
        .limit(1);

      if (!invoice) return { kind: "not_found" as const };

      const existing = await tx.query.creditNotes.findFirst({
        where: and(
          eq(creditNotes.companyId, session.user.companyId!),
          eq(creditNotes.invoiceId, invoiceId),
        ),
      });

      if (existing) return { kind: "existing" as const, data: existing };

      const [note] = await tx.insert(creditNotes).values({
        companyId: session.user.companyId!,
        invoiceId,
        uuid: `NC-${invoice.uuid}`,
        folio: invoice.folio,
        serie: invoice.serie,
        fecha: new Date().toISOString(),
        subtotal: invoice.subtotal,
        taxAmount: invoice.taxAmount ?? 0,
        total: invoice.total,
        currency: invoice.currency ?? "MXN",
        reason: reason ?? "Nota de crédito generada desde conciliación",
        xmlContent: null,
      }).returning();

      return { kind: "created" as const, data: note };
    });

    if (outcome.kind === "not_found") {
      return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
    }
    if (outcome.kind === "existing") {
      return NextResponse.json({ success: true, data: outcome.data, message: "Ya existe una nota de crédito para esta factura" });
    }

    return NextResponse.json({ success: true, data: outcome.data }, { status: 201 });
  } catch (error) {
    console.error("[CreditNotes] Error creating:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
