import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ branch: vi.fn(), employees: vi.fn(), surveys: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { query: {
  branches: { findFirst: mocks.branch }, users: { findMany: mocks.employees },
  psychosocialSurveys: { findMany: mocks.surveys },
} } }));
import { ComplianceReportService } from "@/lib/services/ComplianceReportService";

const service = new ComplianceReportService();
const filters = { companyId: "company", branchId: "branch", startDate: new Date("2026-12-01Z"), endDate: new Date("2026-12-10Z") };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.branch.mockResolvedValue({ companyId: "company", name: "Sucursal", address: "Dirección" });
  mocks.employees.mockResolvedValue([{ id: "employee", name: "Ana" }]);
  mocks.surveys.mockResolvedValue([]);
});

it("returns structured SIN_DATOS recommendations and renders a PDF without fabricated evaluations", async () => {
  const report = await service.generateNOM035Report(filters);
  expect(report.employeeEvaluations).toEqual([]);
  expect(report.summary.totalSurveys).toBe(0);
  expect(report.recommendations.general).toEqual([expect.stringContaining("SIN_DATOS:")]);
  expect(report.recommendations.priorityActions).toEqual([]);
  expect(report.recommendations.byRiskLevel).toEqual({ MINIMO: [], BAJO: [], MEDIO: [], ALTO: [], MUY_ALTO: [] });
  const pdf = await service.generateNOM035PDF(report);
  expect(Buffer.from(pdf).subarray(0, 5).toString()).toBe("%PDF-");
});

it("keeps the populated report recommendation contract", async () => {
  mocks.surveys.mockResolvedValue([{ overallScore: 90, entornoOrganizacional: 90, cargasTrabajo: 90,
    liderazgo: 90, comunicacion: 90, desarrolloProfesional: 90, climaLaboral: 90, completedAt: new Date("2026-12-05Z") }]);
  const report = await service.generateNOM035Report(filters);
  expect(report.employeeEvaluations).toHaveLength(1);
  expect(report.recommendations.general.length).toBeGreaterThan(0);
  expect(report.recommendations.general.join()).not.toContain("SIN_DATOS");
  expect(Object.keys(report.recommendations.byRiskLevel)).toHaveLength(5);
  expect(Array.isArray(report.recommendations.priorityActions)).toBe(true);
});
