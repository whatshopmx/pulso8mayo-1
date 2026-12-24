import { NextRequest, NextResponse } from "next/server";
import { requireTenantAuth } from "@/lib/api/with-auth";
import { isApiError } from "@/lib/api/error";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import { hasFunctionalActorPermission, hasPermission, type Role } from "@/lib/permissions";
import { CFDIParserService } from "@/lib/services/cfdi-parser";
import { InvoiceMatchingService } from "@/lib/services/invoice-matching-service";
import { resolveInvoiceDueDate } from "@/lib/services/invoice-due-date";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { suppliers, inventoryItems, purchaseOrders, invoices, invoiceLines, receivingReports } from "@/lib/db/schema";
import { eq, and, or, ilike, sql, inArray } from "drizzle-orm";

/**
 * Esta entrada es exclusivamente de compras de inventario. Los CFDI de gasto
 * operativo se capturan y documentan desde Finanzas: exigir el destino evita
 * que un servicio entre al circuito de mercancía por el solo hecho de que el
 * mismo emisor también venda insumos.
 */
const INVENTORY_CAPTURE_DESTINATION = "INVENTORY_PURCHASE";

export async function POST(req: NextRequest) {
    try {
        const { user, tenantId } = await requireTenantAuth();
        const role = user.role as Role;

        const canCreate =
            role === "ADMIN" && user.functionalProfile !== undefined
                ? hasFunctionalActorPermission(
                      { role, functionalProfile: user.functionalProfile },
                      "invoices-ap",
                      "create",
                  )
                : hasPermission(role, "inventory", "create");

        if (!canCreate) {
            return NextResponse.json(
                { error: "No tienes permisos para cargar facturas de compras" },
                { status: 403 }
            );
        }

        const session = { user: { ...user, companyId: tenantId } };

        const formData = await req.formData();
        const file = formData.get("file") as File;
        if (!file) {
            return NextResponse.json(
                { error: "No file uploaded" },
                { status: 400 }
            );
        }

        const requestedBranchId = ((formData.get("branchId") as string | null) ?? "").trim() || null;
        const scope = resolveBranchScope(role, session.user.branchId, requestedBranchId);
        if (scope.kind === "NONE") {
            return NextResponse.json(
                { error: "No tienes una sucursal asignada" },
                { status: 403 }
            );
        }
        if (scope.kind === "BRANCH" && requestedBranchId && requestedBranchId !== scope.branchId) {
            return NextResponse.json(
                { error: "No tienes acceso a esta sucursal" },
                { status: 403 }
            );
        }
        const branchId = scope.kind === "BRANCH" ? scope.branchId : null;
        if (branchId && requestedBranchId) {
            await assertBranchOfCompany(tenantId, branchId);
        }

        // El destino lo declara el cliente de forma explícita y este endpoint
        // solo admite compras de inventario.
        const destination = (formData.get("destination") as string | null) ?? null;
        if (destination !== INVENTORY_CAPTURE_DESTINATION) {
            return NextResponse.json(
                { error: "Esta captura registra compras de inventario. Los CFDI de gasto operativo se cargan y documentan desde Finanzas." },
                { status: 400 }
            );
        }

        const requestedDueDateRaw = formData.get("dueDate");
        const requestedDueDate =
            typeof requestedDueDateRaw === "string" && requestedDueDateRaw.trim()
                ? requestedDueDateRaw.trim()
                : null;

        const xmlText = await file.text();
        const parsedCFDI = CFDIParserService.parse(xmlText);

        if (!parsedCFDI.uuid) {
            return NextResponse.json(
                { error: "El archivo XML no contiene un Folio Fiscal (UUID) válido" },
                { status: 400 }
            );
        }

        const uploadResult = await withCompanyContext(
            { companyId: session.user.companyId, branchId: branchId ?? null, actorId: session.user.id },
            async (tx) => {
                // Unicidad fiscal: el índice global es insensible a mayúsculas, así que
                // la comprobación también lo es. Un CFDI de otra empresa se rechaza
                // sin revelar su UUID ni sus datos.
                const [existingInvoice] = await tx.select({
                    id: invoices.id,
                    companyId: invoices.companyId,
                    destination: invoices.destination,
                })
                    .from(invoices)
                    .where(sql`upper(${invoices.uuid}) = upper(${parsedCFDI.uuid})`)
                    .limit(1);

                if (existingInvoice) {
                    if (existingInvoice.companyId !== session.user.companyId) {
                        return { error: "Este CFDI ya fue registrado en otra empresa.", status: 400 as const };
                    }
                    if (existingInvoice.destination === "OPERATING_EXPENSE") {
                        return { error: "Este CFDI ya está registrado como gasto operativo. Documenta el gasto desde Finanzas.", status: 400 as const };
                    }
                    if (existingInvoice.destination === "SERVICE_ORDER") {
                        return { error: "Este CFDI ya está registrado en una orden de servicio. Consúltalo desde Órdenes de Servicio o Finanzas.", status: 400 as const };
                    }
                    return { error: `Esta factura ya fue registrada anteriormente (UUID: ${parsedCFDI.uuid})`, status: 400 as const };
                }

                // 1. Supplier Matching by RFC (taxId)
                let matchedSupplier = null;
                if (parsedCFDI.rfcEmisor) {
                    const supplierMatches = await tx.select()
                        .from(suppliers)
                        .where(
                            and(
                                eq(suppliers.companyId, session.user.companyId),
                                eq(suppliers.taxId, parsedCFDI.rfcEmisor)
                            )
                        );

                    if (supplierMatches.length > 0) {
                        matchedSupplier = supplierMatches[0];
                    } else {
                        const nameMatches = await tx.select()
                            .from(suppliers)
                            .where(
                                and(
                                    eq(suppliers.companyId, session.user.companyId),
                                    ilike(suppliers.name, `%${parsedCFDI.nombreEmisor}%`)
                                )
                            );
                        if (nameMatches.length > 0) {
                            matchedSupplier = nameMatches[0];
                        }
                    }
                }

                // 2. Fetch active purchase orders for this supplier if matched
                let matchingPOs: Array<{ id: string; poNumber: string; status: string; total: number | null }> = [];
                if (matchedSupplier) {
                    const pos = await tx.select()
                        .from(purchaseOrders)
                        .where(
                            and(
                                eq(purchaseOrders.companyId, session.user.companyId),
                                eq(purchaseOrders.supplierId, matchedSupplier.id),
                                or(
                                    eq(purchaseOrders.status, 'APPROVED'),
                                    eq(purchaseOrders.status, 'SENT'),
                                    eq(purchaseOrders.status, 'PARTIALLY_RECEIVED')
                                )
                            )
                        );
                    matchingPOs = pos.map(po => ({
                        id: po.id,
                        poNumber: po.poNumber,
                        status: po.status,
                        total: po.totalAmount,
                    }));
                }

                const requestedPOId = (formData.get("purchaseOrderId") as string | null) ?? null;
                let linkedPOId: string | null = null;
                let purchaseOrderMatch: "NONE" | "UNIQUE" | "AMBIGUOUS" | "CONFIRMED" = "NONE";
                if (matchingPOs.length === 1) {
                    linkedPOId = matchingPOs[0].id;
                    purchaseOrderMatch = "UNIQUE";
                } else if (matchingPOs.length > 1) {
                    purchaseOrderMatch = "AMBIGUOUS";
                }
                if (requestedPOId) {
                    const confirmed = matchingPOs.find(po => po.id === requestedPOId);
                    if (!confirmed) {
                        return { error: "La orden de compra indicada no está disponible para este proveedor.", status: 400 as const };
                    }
                    linkedPOId = confirmed.id;
                    purchaseOrderMatch = "CONFIRMED";
                }

                // 3. Item Matching for each Concepto
                const matchedItems = [];
                for (const concepto of parsedCFDI.conceptos) {
                    let matchedItem = null;

                    if (concepto.noIdentificacion) {
                        const skuMatches = await tx.select()
                            .from(inventoryItems)
                            .where(
                                and(
                                    eq(inventoryItems.companyId, session.user.companyId),
                                    or(
                                        eq(inventoryItems.sku, concepto.noIdentificacion),
                                        eq(inventoryItems.barcode, concepto.noIdentificacion)
                                    )
                                )
                            );
                        if (skuMatches.length > 0) {
                            matchedItem = skuMatches[0];
                        }
                    }

                    if (!matchedItem && concepto.descripcion) {
                        const cleanDesc = concepto.descripcion.trim();
                        const descMatches = await tx.select()
                            .from(inventoryItems)
                            .where(
                                and(
                                    eq(inventoryItems.companyId, session.user.companyId),
                                    or(
                                        ilike(inventoryItems.name, `%${cleanDesc}%`),
                                        sql`${cleanDesc} ILIKE '%' || ${inventoryItems.name} || '%'`
                                    )
                                )
                            );
                        if (descMatches.length > 0) {
                            matchedItem = descMatches[0];
                        }
                    }

                    matchedItems.push({
                        concepto,
                        matchedItemId: matchedItem ? matchedItem.id : null,
                        matchedItemName: matchedItem ? matchedItem.name : null,
                        matchedItemSku: matchedItem ? matchedItem.sku : null,
                        matchStatus: matchedItem ? 'MATCHED' : 'UNMATCHED',
                    });
                }

                const resolvedDueDate = resolveInvoiceDueDate({
                    invoiceDateIso: parsedCFDI.fecha,
                    explicitDueDate: requestedDueDate,
                    supplierPaymentTermsDays: matchedSupplier?.paymentTermsDays ?? null,
                });

                // 4. Save Invoice and Lines in DB
                const [inv] = await tx.insert(invoices).values({
                    companyId: session.user.companyId || "",
                    branchId: branchId ?? null,
                    supplierId: matchedSupplier ? matchedSupplier.id : null,
                    purchaseOrderId: linkedPOId,
                    serviceOrderId: null,
                    recurringContractId: null,
                    destination: INVENTORY_CAPTURE_DESTINATION,
                    classifiedAt: new Date(),
                    classifiedBy: session.user.id,
                    classificationReason: "CFDI de compra de inventario capturado desde Inventario",
                    classificationSource: "CAPTURE",
                    uuid: parsedCFDI.uuid!,
                    folio: parsedCFDI.folio || null,
                    serie: parsedCFDI.serie || null,
                    fecha: parsedCFDI.fecha,
                    dueDate: resolvedDueDate,
                    subtotal: Math.round(parsedCFDI.subTotal * 100),
                    taxAmount: Math.round((parsedCFDI.total - parsedCFDI.subTotal) * 100),
                    total: Math.round(parsedCFDI.total * 100),
                    currency: parsedCFDI.moneda || 'MXN',
                    rfcEmisor: parsedCFDI.rfcEmisor,
                    nombreEmisor: parsedCFDI.nombreEmisor || null,
                    rfcReceptor: parsedCFDI.rfcReceptor,
                    nombreReceptor: parsedCFDI.nombreReceptor || null,
                    xmlContent: xmlText,
                }).returning();

                for (const item of matchedItems) {
                    await tx.insert(invoiceLines).values({
                        invoiceId: inv.id,
                        itemId: item.matchedItemId,
                        claveProdServ: item.concepto.claveProdServ,
                        noIdentificacion: item.concepto.noIdentificacion || null,
                        cantidad: item.concepto.cantidad.toFixed(4),
                        claveUnidad: item.concepto.claveUnidad,
                        unidad: item.concepto.unidad || null,
                        descripcion: item.concepto.descripcion,
                        valorUnitario: Math.round(item.concepto.valorUnitario * 100),
                        importe: Math.round(item.concepto.importe * 100),
                    });
                }

                let candidateReceivingId: string | null = null;
                if (parsedCFDI.folio) {
                    const folioVariants = [parsedCFDI.folio];
                    if (parsedCFDI.serie) folioVariants.push(`${parsedCFDI.serie}-${parsedCFDI.folio}`, `${parsedCFDI.serie}${parsedCFDI.folio}`);

                    const [candidate] = await tx.select({ id: receivingReports.id })
                        .from(receivingReports)
                        .where(
                            and(
                                eq(receivingReports.companyId, session.user.companyId),
                                ...(matchedSupplier ? [eq(receivingReports.supplierId, matchedSupplier.id)] : []),
                                inArray(receivingReports.invoiceNumber, folioVariants),
                                sql`NOT EXISTS (SELECT 1 FROM ${invoices} i WHERE i.receiving_report_id = ${receivingReports.id})`
                            )
                        )
                        .orderBy(sql`${receivingReports.receivedAt} DESC`)
                        .limit(1);
                    candidateReceivingId = candidate?.id ?? null;
                }

                return {
                    error: null,
                    invoiceRecord: inv,
                    matchedSupplier,
                    matchingPOs,
                    purchaseOrderMatch,
                    linkedPOId,
                    matchedItems,
                    candidateReceivingId,
                };
            }
        );

        if (uploadResult.error) {
            return NextResponse.json({ error: uploadResult.error }, { status: uploadResult.status });
        }

        const {
            invoiceRecord,
            matchedSupplier,
            matchingPOs,
            purchaseOrderMatch,
            linkedPOId,
            matchedItems,
            candidateReceivingId,
        } = uploadResult;

        // 5. Auto-reconciliación
        let autoMatch: { receivingReportId: string; matched: boolean; isPerfectMatch?: boolean } | null = null;
        if (candidateReceivingId) {
            try {
                const matchDetail = await InvoiceMatchingService.associateToReceiving(
                    invoiceRecord.id,
                    candidateReceivingId,
                    invoiceRecord.purchaseOrderId,
                );
                autoMatch = {
                    receivingReportId: candidateReceivingId,
                    matched: true,
                    isPerfectMatch: matchDetail.matchDetails?.isPerfectMatch ?? false,
                };
            } catch (matchError) {
                console.error("Auto-match by folio failed:", matchError);
            }
        }

        return NextResponse.json({
            success: true,
            invoice: {
                id: invoiceRecord.id,
                uuid: invoiceRecord.uuid,
                folio: invoiceRecord.folio,
                serie: invoiceRecord.serie,
                fecha: invoiceRecord.fecha,
                dueDate: invoiceRecord.dueDate,
                subTotal: parsedCFDI.subTotal,
                total: parsedCFDI.total,
                moneda: parsedCFDI.moneda,
                rfcEmisor: parsedCFDI.rfcEmisor,
                nombreEmisor: parsedCFDI.nombreEmisor,
                rfcReceptor: parsedCFDI.rfcReceptor,
                nombreReceptor: parsedCFDI.nombreReceptor,
            },
            supplier: matchedSupplier ? {
                id: matchedSupplier.id,
                name: matchedSupplier.name,
                taxId: matchedSupplier.taxId,
            } : null,
            purchaseOrders: matchingPOs,
            purchaseOrderMatch,
            purchaseOrderId: linkedPOId,
            destination: INVENTORY_CAPTURE_DESTINATION,
            items: matchedItems,
            autoMatch,
        });

    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Invoice upload/parse error:", error);
        return NextResponse.json(
            { error: error instanceof Error ? error.message : "Failed to upload and parse invoice XML" },
            { status: 500 }
        );
    }
}
