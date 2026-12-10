import { NextRequest, NextResponse } from "next/server";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  branches,
  companies,
  users,
  employeeProfiles,
  civilProtectionDrills,
  extinguisherInspections,
  exitChecklistItems,
} from "@/lib/db/schema";
import { withTenantAuth } from "@/lib/api/with-auth";
import { assertBranchOfCompany, enforceBranchScope } from "@/lib/branch-scope";
import { isApiError } from "@/lib/api/error";
import { complianceReportService } from "@/lib/services/ComplianceReportService";
import type { Role } from "@/lib/permissions";

const DOSSIER_ALLOWED_ROLES: ReadonlySet<Role> = new Set([
  "SUPER_ADMIN",
  "OWNER",
  "ADMIN",
  "GERENTE",
  "SUPERVISOR",
  "READONLY",
]);

/**
 * GET /api/compliance/audit-dossier?branchId=...&startDate=...&endDate=...&format=pdf|json
 * Dossier de Auditoría 1-clic por sucursal integrando:
 * 1. NOM-251 (COFEPRIS) + bitácora térmica `temperature_logs`
 * 2. NOM-035 (STPS)
 * 3. Protección Civil (extintores, simulacros, salidas de emergencia)
 * 4. IMSS (cobertura de NSS/RFC/CURP del personal activo)
 */
export const GET = withTenantAuth(async (req: NextRequest, { auth }) => {
  try {
    const userRole = auth.user.role as Role;
    if (!DOSSIER_ALLOWED_ROLES.has(userRole)) {
      return NextResponse.json({ error: "No tienes permisos para generar el dossier de auditoría." }, { status: 403 });
    }

    const { searchParams } = req.nextUrl;
    const requestedBranchId = searchParams.get("branchId") || auth.branchId;
    const format = (searchParams.get("format") || "pdf").toLowerCase();
    const endDate = searchParams.get("endDate") ? new Date(searchParams.get("endDate")!) : new Date();
    const startDate = searchParams.get("startDate")
      ? new Date(searchParams.get("startDate")!)
      : new Date(endDate.getTime() - 30 * 24 * 60 * 60 * 1000);

    if (!requestedBranchId) {
      return NextResponse.json({ error: "branchId es requerido." }, { status: 400 });
    }

    const effectiveBranchId = enforceBranchScope(userRole, auth.branchId, requestedBranchId);
    if (!effectiveBranchId || effectiveBranchId !== requestedBranchId) {
      return NextResponse.json({ error: "No tienes acceso a esta sucursal." }, { status: 403 });
    }
    await assertBranchOfCompany(auth.tenantId, effectiveBranchId);

    const [[company], [branch], nom251, nom035, drills, extinguishers, exits, branchStaff] =
      await Promise.all([
        db.select({ id: companies.id, name: companies.name, taxId: companies.taxId }).from(companies).where(eq(companies.id, auth.tenantId)).limit(1),
        db.select({ id: branches.id, name: branches.name, address: branches.address }).from(branches).where(and(eq(branches.id, effectiveBranchId), eq(branches.companyId, auth.tenantId))).limit(1),
        complianceReportService.generateNOM251Report({ startDate, endDate, branchId: effectiveBranchId, companyId: auth.tenantId }),
        complianceReportService.generateNOM035Report({ startDate, endDate, branchId: effectiveBranchId, companyId: auth.tenantId }),
        db.select({ id: civilProtectionDrills.id }).from(civilProtectionDrills).where(and(eq(civilProtectionDrills.companyId, auth.tenantId), eq(civilProtectionDrills.branchId, effectiveBranchId))),
        db.select({ generalStatus: extinguisherInspections.generalStatus }).from(extinguisherInspections).where(and(eq(extinguisherInspections.companyId, auth.tenantId), eq(extinguisherInspections.branchId, effectiveBranchId))),
        db.select({ isClear: exitChecklistItems.isClear }).from(exitChecklistItems).where(and(eq(exitChecklistItems.companyId, auth.tenantId), eq(exitChecklistItems.branchId, effectiveBranchId))),
        db
          .select({
            id: users.id,
            nss: employeeProfiles.nss,
            rfc: employeeProfiles.rfc,
            curp: employeeProfiles.curp,
          })
          .from(users)
          .leftJoin(employeeProfiles, eq(users.id, employeeProfiles.userId))
          .where(and(eq(users.companyId, auth.tenantId), eq(users.branchId, effectiveBranchId), isNull(users.deletedAt))),
      ]);

    const imssSummary = {
      totalStaff: branchStaff.length,
      withNss: branchStaff.filter((s) => Boolean(s.nss)).length,
      withRfc: branchStaff.filter((s) => Boolean(s.rfc)).length,
      withCurp: branchStaff.filter((s) => Boolean(s.curp)).length,
    };

    const civilProtectionSummary = {
      drillsCount: drills.length,
      extinguishersCount: extinguishers.length,
      extinguishersOptimal: extinguishers.filter((e) => e.generalStatus === "OPTIMO" || e.generalStatus === "ACEPTABLE").length,
      exitsCount: exits.length,
      exitsClear: exits.filter((e) => e.isClear === true).length,
    };

    const dossier = {
      generatedAt: new Date().toISOString(),
      company: { name: company?.name || "Empresa", taxId: company?.taxId || null },
      branch: { id: branch?.id || effectiveBranchId, name: branch?.name || "Sucursal", address: branch?.address || null },
      period: { startDate: startDate.toISOString().slice(0, 10), endDate: endDate.toISOString().slice(0, 10) },
      nom251: {
        summary: nom251.summary,
        temperatureSummary: nom251.temperatureSummary,
      },
      nom035: {
        summary: nom035.summary,
        recommendations: nom035.recommendations,
      },
      civilProtection: civilProtectionSummary,
      imss: imssSummary,
    };

    if (format === "json") {
      return NextResponse.json({ success: true, dossier });
    }

    // Generate consolidated 1-click Audit Dossier PDF
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    doc.setFontSize(14);
    doc.text("DOSSIER DE AUDITORÍA NORMATIVA — PULSO HORECA", 14, 18);
    doc.setFontSize(10);
    doc.text(`Empresa: ${dossier.company.name}${dossier.company.taxId ? ` (${dossier.company.taxId})` : ""}`, 14, 26);
    doc.text(`Sucursal: ${dossier.branch.name}`, 14, 32);
    doc.text(`Periodo: ${dossier.period.startDate} a ${dossier.period.endDate}`, 14, 38);

    autoTable(doc, {
      startY: 45,
      head: [["Pilar Normativo", "Indicador Clave", "Estado / Cobertura"]],
      body: [
        [
          "NOM-251 (COFEPRIS)",
          `Inspecciones: ${nom251.summary.completedInspections}/${nom251.summary.totalInspections} (${nom251.summary.complianceRate}%)`,
          `Cadena de frío: ${nom251.temperatureSummary?.compliantReadings ?? 0}/${nom251.temperatureSummary?.totalReadings ?? 0} lecturas (${nom251.temperatureSummary?.complianceRate ?? 0}%)`,
        ],
        [
          "NOM-035 (STPS)",
          `Encuestas completadas: ${nom035.summary.completedSurveys}`,
          nom035.summary.totalSurveys === 0 ? "SIN_DATOS" : `Score promedio: ${nom035.summary.averageScore}`,
        ],
        [
          "Protección Civil",
          `Extintores óptimos: ${civilProtectionSummary.extinguishersOptimal}/${civilProtectionSummary.extinguishersCount}`,
          `Simulacros: ${civilProtectionSummary.drillsCount} · Salidas despejadas: ${civilProtectionSummary.exitsClear}/${civilProtectionSummary.exitsCount}`,
        ],
        [
          "IMSS / Expediente",
          `Personal activo: ${imssSummary.totalStaff}`,
          `NSS: ${imssSummary.withNss} · RFC: ${imssSummary.withRfc} · CURP: ${imssSummary.withCurp}`,
        ],
      ],
    });

    const pdfBuffer = Buffer.from(doc.output("arraybuffer"));
    const safeBranch = (dossier.branch.name || "sucursal").replace(/[^a-zA-Z0-9_-]/g, "_");
    return new NextResponse(pdfBuffer, {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="Dossier_Auditoria_${safeBranch}_${dossier.period.endDate}.pdf"`,
        "Content-Length": String(pdfBuffer.length),
      },
    });
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error("[Audit Dossier API] Error:", error);
    return NextResponse.json({ error: "Error al generar el dossier de auditoría." }, { status: 500 });
  }
});
