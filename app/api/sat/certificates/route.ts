import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { requireTenant } from "@/lib/tenant-context";
import { db } from "@/lib/db";
import { users, employeeProfiles, companies, payrollItems, payrollRuns } from "@/lib/db/schema";
import { eq, and, isNull, gte, lte, sql } from "drizzle-orm";
import { jsPDF } from "jspdf";
import { enforceBranchScope } from "@/lib/branch-scope";
import { isApiError } from "@/lib/api/error";
import type { Role } from "@/lib/permissions";

const SAT_CERT_ALLOWED_ROLES: Role[] = ["SUPER_ADMIN", "OWNER", "ADMIN", "GERENTE"];

export interface SalaryCertificate {
    userId: string;
    userName: string;
    employeeNumber: string | null;
    rfc: string | null;
    curp: string | null;
    year: number;
    totalIncome: number;
    totalTaxWithheld: number;
    employerName: string;
    employerRFC: string;
}

function formatCurrency(cents: number): string {
    return new Intl.NumberFormat("es-MX", {
        style: "currency",
        currency: "MXN",
    }).format(cents / 100);
}

function toWords(num: number): string {
  const unidades = ["", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve"];
  const decenas = ["", "", "veinte", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa"];
  const cientos = ["", "ciento", "doscientos", "trescientos", "cuatrocientos", "quinientos", "seiscientos", "setecientos", "ochocientos", "novecientos"];
    
    if (num === 0) return "cero pesos 00/100 M.N.";
    if (num < 10) return unidades[num];
    if (num < 100) {
        const d = Math.floor(num / 10);
        const u = num % 10;
        return (d === 2 ? "veinti" : decenas[d]) + (u > 0 ? " y " + unidades[u] : "");
    }
    if (num < 1000) {
        const c = Math.floor(num / 100);
        const d = Math.floor((num % 100) / 10);
        const u = num % 10;
        return cientos[c] + (d > 0 ? " " + (d === 2 ? "veinti" : decenas[d]) : "") + (u > 0 ? " y " + unidades[u] : "");
    }
    return num.toString();
}

/**
 * GET /api/sat/certificates
 * List salary certificates
 */
export async function GET(req: NextRequest) {
    try {
        const session = await auth.api.getSession({ headers: req.headers });
        if (!session?.user?.id) {
            return NextResponse.json({ error: "No autorizado" }, { status: 401 });
        }

        const userRole = ((session.user as any).role || "EMPLEADO") as Role;
        if (!SAT_CERT_ALLOWED_ROLES.includes(userRole)) {
            return NextResponse.json({ error: "No tienes permiso para consultar constancias SAT" }, { status: 403 });
        }

        const tenant = await requireTenant();
        if (!tenant.id) {
            return NextResponse.json({ error: "Empresa no asignada" }, { status: 403 });
        }

        const effectiveBranchId = enforceBranchScope(
            userRole,
            (session.user as any).branchId,
            tenant.branchId
        );

        const { searchParams } = new URL(req.url);
        const year = searchParams.get("year") ? parseInt(searchParams.get("year")!) : new Date().getFullYear() - 1;

        // Get employees with RFC scoped to companyId (+ branch for GERENTE)
        const empConditions = [
            eq(users.companyId, tenant.id),
            isNull(users.deletedAt),
        ];
        if (effectiveBranchId) {
            empConditions.push(eq(users.branchId, effectiveBranchId));
        }

        const employees = await db
            .select({
                id: users.id,
                name: users.name,
                rfc: employeeProfiles.rfc,
                curp: employeeProfiles.curp,
                employeeNumber: employeeProfiles.employeeNumber,
            })
            .from(users)
            .leftJoin(employeeProfiles, eq(users.id, employeeProfiles.userId))
            .where(and(...empConditions));

        const valid = employees.filter(e => e.rfc && e.rfc.length >= 12);
        const pending = employees.filter(e => !e.rfc || e.rfc.length < 12);

        return NextResponse.json({
            year,
            generated: valid.length,
            pending: pending.length,
            employees: employees.map(e => ({
                userId: e.id,
                name: e.name || "Sin nombre",
                rfc: e.rfc || null,
                hasRFC: !!(e.rfc && e.rfc.length >= 12),
                employeeNumber: e.employeeNumber || null,
            })),
        });
    } catch (error) {
        console.error("Error fetching certificates:", error);
        return NextResponse.json({ error: "Error interno" }, { status: 500 });
    }
}

/**
 * POST /api/sat/certificates
 * Generate/download salary certificate PDF
 */
export async function POST(req: NextRequest) {
    try {
        const session = await auth.api.getSession({ headers: req.headers });
        if (!session?.user?.id) {
            return NextResponse.json({ error: "No autorizado" }, { status: 401 });
        }

        const userRole = ((session.user as any).role || "EMPLEADO") as Role;
        if (!SAT_CERT_ALLOWED_ROLES.includes(userRole)) {
            return NextResponse.json({ error: "No tienes permiso para emitir constancias SAT" }, { status: 403 });
        }

        const tenant = await requireTenant();
        if (!tenant.id) {
            return NextResponse.json({ error: "Empresa no asignada" }, { status: 403 });
        }

        const body = await req.json();
        const userId = body.userId;
        const year = Number(body.year) || new Date().getFullYear() - 1;

        if (!userId) {
            return NextResponse.json({ error: "userId requerido" }, { status: 400 });
        }

        // Get employee strictly scoped to tenant.id (+ branch scope for GERENTE)
        const employee = await db.query.users.findFirst({
            where: and(
                eq(users.id, userId),
                eq(users.companyId, tenant.id),
                isNull(users.deletedAt)
            ),
        });

        if (!employee) {
            return NextResponse.json({ error: "Empleado no encontrado" }, { status: 404 });
        }

        const effectiveBranchId = enforceBranchScope(
            userRole,
            (session.user as any).branchId,
            employee.branchId
        );
        if (effectiveBranchId && employee.branchId && effectiveBranchId !== employee.branchId) {
            return NextResponse.json({ error: "No tienes permiso sobre empleados de otra sucursal" }, { status: 403 });
        }

        const profile = await db.query.employeeProfiles.findFirst({
            where: eq(employeeProfiles.userId, userId),
        });

        const rfc = profile?.rfc || "XAXX000101EXX";
        const curp = profile?.curp || "XEXX000101HDFXXR00";
        const employeeNumber = profile?.employeeNumber || "N/A";
        const name = employee.name || "Sin nombre";
        const company = await db.query.companies.findFirst({
            where: eq(companies.id, tenant.id),
        });

        // Aggregate real annual payroll amounts for this employee in this company
        const yearStart = new Date(Date.UTC(year, 0, 1, 0, 0, 0));
        const yearEnd = new Date(Date.UTC(year, 11, 31, 23, 59, 59));
        let totalIncomeCents = 0;
        let totalIsrWithheldCents = 0;
        let totalNetPayCents = 0;
        try {
            const [totals] = await db
                .select({
                    totalGross: sql<number>`coalesce(sum(${payrollItems.grossPay}), 0)`,
                    totalIsr: sql<number>`coalesce(sum(${payrollItems.isrTax}), 0)`,
                    totalNet: sql<number>`coalesce(sum(${payrollItems.netPay}), 0)`,
                })
                .from(payrollItems)
                .innerJoin(payrollRuns, eq(payrollItems.payrollRunId, payrollRuns.id))
                .where(
                    and(
                        eq(payrollRuns.companyId, tenant.id),
                        eq(payrollItems.userId, userId),
                        gte(payrollRuns.periodStart, yearStart),
                        lte(payrollRuns.periodEnd, yearEnd)
                    )
                );
            totalIncomeCents = Number(totals?.totalGross || 0);
            totalIsrWithheldCents = Number(totals?.totalIsr || 0);
            totalNetPayCents = Number(totals?.totalNet || 0);
        } catch {
            // Leave at 0 if no payroll records exist for the selected year
        }

        // Generate PDF
        const doc = new jsPDF();
        
        doc.setFontSize(10);
        doc.text("CONSTANCIA DE RETENCIONES E INFORMACIÓN", 105, 15, { align: "center" });
        doc.text("DE NÓMINA (ART. 76 FRACC. IX LISR)", 105, 21, { align: "center" });

        doc.setFontSize(9);
        doc.text(`Año fiscal: ${year}`, 15, 35);
        doc.text(`Fecha de emisión: ${new Date().toLocaleDateString("es-MX")}`, 15, 42);

        doc.setFontSize(10);
        doc.text("DATOS DEL CONTRIBUYENTE", 15, 55);
        doc.text(`RFC: ${rfc}`, 15, 62);
        doc.text(`CURP: ${curp}`, 15, 69);
        doc.text(`Nombre: ${name}`, 15, 76);
        doc.text(`No. Empleado: ${employeeNumber}`, 15, 83);

        doc.text("DATOS DEL PATRÓN", 15, 95);
        doc.text(`RFC: ${company?.taxId || "XAXX000101EXX"}`, 15, 102);
        doc.text(`Nombre o Denominación: ${company?.name || "Empresa"}`, 15, 109);

        doc.text("RESUMEN DE PERCEPCIONES Y RETENCIONES", 15, 121);
        doc.setFontSize(9);
        doc.text(`Total de ingresos gravados y exentos: ${formatCurrency(totalIncomeCents)}`, 15, 129);
        doc.text(`Total de ISR retenido: ${formatCurrency(totalIsrWithheldCents)}`, 15, 136);
        doc.text(`Total neto pagado: ${formatCurrency(totalNetPayCents)}`, 15, 143);

        doc.setFontSize(10);
        doc.text("DECLARACIÓN", 15, 156);
        doc.setFontSize(9);
        doc.text(`El que suscribe declara bajo protesta de decir verdad que la información contenida en este documento`, 15, 164);
        doc.text(`es correcta y veraz, y que las cantidades fueron determinadas de conformidad con lo dispuesto en los`, 15, 171);
        doc.text(`artículos 76 fracción IX y 99 de la Ley del Impuesto sobre la Renta.`, 15, 178);

        const safeFileName = name.replace(/[^a-zA-Z0-9_-]/g, "_");
        const pdfBuffer = Buffer.from(doc.output("arraybuffer"));
        const blob = new Blob([pdfBuffer], { type: "application/pdf" });

        return new Response(blob, {
            headers: {
                "Content-Type": "application/pdf",
                "Content-Disposition": `attachment; filename="Constancia_${year}_${safeFileName}.pdf"`,
            },
        });
    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Error generating certificate:", error);
        return NextResponse.json({ error: "Error interno" }, { status: 500 });
    }
}