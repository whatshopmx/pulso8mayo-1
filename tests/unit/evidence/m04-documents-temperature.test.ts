import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { ApiError } from "@/lib/api/error";
import { GET } from "@/app/api/documents/route";
import { EmployeeDocumentService } from "@/lib/services/employee-document-service";
import {
  assertDocumentInScope,
  requireDocumentActor,
} from "@/lib/documents/document-access";
import {
  validarContratoDePaso,
  WorkflowStepContractError,
} from "@/lib/workflows/step-contract-policy";

vi.mock("@/lib/services/employee-document-service", () => ({
  EmployeeDocumentService: {
    getDocument: vi.fn(),
    getDocumentsByType: vi.fn(),
    getEmployeeDocuments: vi.fn(),
  },
}));

vi.mock("@/lib/documents/document-access", () => ({
  requireDocumentActor: vi.fn(),
  assertDocumentInScope: vi.fn(),
  assertCanReadTeamDocuments: vi.fn(),
  assertCanManageDocuments: vi.fn(),
  assertTargetUserInDocumentScope: vi.fn(),
  isCorporateDocumentRole: vi.fn(() => false),
  resolveDocumentBranchFilter: vi.fn(async () => null),
}));

describe("M04 04.02 — Aislamiento de documentos por ID entre empresas y sucursales", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("devuelve 404 cuando otra empresa intenta leer un documento por ID (cero fuga de existencia)", async () => {
    vi.mocked(requireDocumentActor).mockResolvedValue({
      userId: "u-b",
      companyId: "comp-b",
      branchId: "branch-b1",
      role: "ADMIN",
    } as never);
    vi.mocked(EmployeeDocumentService.getDocument).mockResolvedValue(null);

    const res = await GET(new NextRequest("http://localhost/api/documents?documentId=doc-comp-a"));

    expect(res.status).toBe(404);
    expect(EmployeeDocumentService.getDocument).toHaveBeenCalledWith("doc-comp-a", "comp-b");
  });

  it("devuelve 403 cuando un GERENTE intenta leer un documento de otra sucursal de su empresa", async () => {
    const docOtherBranch = { id: "doc-a2", companyId: "comp-a", branchId: "branch-a2", userId: "emp-a2" };
    vi.mocked(requireDocumentActor).mockResolvedValue({
      userId: "mgr-a1",
      companyId: "comp-a",
      branchId: "branch-a1",
      role: "GERENTE",
    } as never);
    vi.mocked(EmployeeDocumentService.getDocument).mockResolvedValue(docOtherBranch as never);
    vi.mocked(assertDocumentInScope).mockRejectedValue(
      ApiError.forbidden("No puedes consultar documentos de otra sucursal."),
    );

    const res = await GET(new NextRequest("http://localhost/api/documents?documentId=doc-a2"));

    expect(res.status).toBe(403);
    expect(assertDocumentInScope).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: "comp-a", branchId: "branch-a1" }),
      docOtherBranch,
      "read",
    );
  });

  it("devuelve 200 con el documento cuando pertenece a la empresa y sucursal del actor", async () => {
    const docOwn = { id: "doc-a1", companyId: "comp-a", branchId: "branch-a1", documentName: "INE.pdf" };
    vi.mocked(requireDocumentActor).mockResolvedValue({
      userId: "mgr-a1",
      companyId: "comp-a",
      branchId: "branch-a1",
      role: "GERENTE",
    } as never);
    vi.mocked(EmployeeDocumentService.getDocument).mockResolvedValue(docOwn as never);
    vi.mocked(assertDocumentInScope).mockResolvedValue(undefined);

    const res = await GET(new NextRequest("http://localhost/api/documents?documentId=doc-a1"));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.document).toEqual(docOwn);
  });
});

describe("M04 04.04 — Validación exacta de temperatura numérica y límites NOM-251", () => {
  const tempStep = {
    id: "temp-camara",
    type: "NUMBER",
    required: true,
    validation: { min: 0, max: 4 },
  };
  const instance = { id: "inst-1", status: "IN_PROGRESS", workflowTemplateId: "tpl-temp" };
  const ctx = {
    kind: "session" as const,
    performedBy: "u-1",
    actor: { userId: "u-1", role: "EMPLEADO" as const, companyId: "comp-a", branchId: "branch-a1" },
  };

  it("acepta lectura numérica válida 3.5 dentro del rango [0, 4]", () => {
    expect(() =>
      validarContratoDePaso({
        stepDef: tempStep,
        data: { value: "3.5", status: "COMPLETED" },
        instance,
        ctx,
      }),
    ).not.toThrow();
  });

  it("rechaza placeholder no numérico ('OK') con INVALID_VALUE_TYPE", () => {
    expect(() =>
      validarContratoDePaso({
        stepDef: tempStep,
        data: { value: "OK", status: "COMPLETED" },
        instance,
        ctx,
      }),
    ).toThrow(WorkflowStepContractError);
  });

  it("rechaza lectura fuera de rango (9.5 > 4) con VALUE_OUT_OF_BOUNDS", () => {
    try {
      validarContratoDePaso({
        stepDef: tempStep,
        data: { value: 9.5, status: "COMPLETED" },
        instance,
        ctx,
      });
      expect.unreachable("Debió lanzar VALUE_OUT_OF_BOUNDS");
    } catch (err) {
      expect(err).toBeInstanceOf(WorkflowStepContractError);
      expect((err as WorkflowStepContractError).code).toBe("VALUE_OUT_OF_BOUNDS");
    }
  });
});
