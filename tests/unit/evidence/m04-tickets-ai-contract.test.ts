import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as verifyAiPost, GET as verifyAiGet } from "@/app/api/ai/verify/route";
import { requireExecutionAccess } from "@/lib/workflows/execution-access";
import { AIService } from "@/lib/services/ai-service";
import { buildEvidenceStorageKey, validateEvidenceStorageKey } from "@/lib/services/evidence-subject-service";

vi.mock("@/lib/workflows/execution-access", () => ({
  requireExecutionAccess: vi.fn(),
}));

vi.mock("@/lib/services/ai-service", () => ({
  AIService: {
    verifyPhoto: vi.fn(),
  },
}));

describe("M04 04.03 — Claves canónicas de evidencia para tickets/referencias financieras", () => {
  const companyId = "a1000000-0000-4000-8000-000000000001";
  const branchId = "b1000000-0000-4000-8000-000000000001";
  const paymentId = "c1000000-0000-4000-8000-000000000001";

  it("construye y valida clave jerárquica aislada por empresa/sucursal/entidad sin path traversal", () => {
    const evidenceId = "d1000000-0000-4000-8000-000000000001";
    const key = buildEvidenceStorageKey({
      companyId,
      branchId,
      subjectType: "PAYMENT",
      entityId: paymentId,
      evidenceId,
      fileName: "ticket-proveedor-01.jpg",
    });

    const expected = { companyId, branchId, subjectType: "PAYMENT" as const, entityId: paymentId };
    expect(key).toContain(companyId);
    expect(key).toContain(paymentId);
    expect(validateEvidenceStorageKey(key, expected)).toBe(true);
    expect(validateEvidenceStorageKey(`../${companyId}/evil.jpg`, expected)).toBe(false);
    expect(
      validateEvidenceStorageKey(key, {
        ...expected,
        companyId: "a1000000-0000-4000-8000-000000000099",
      }),
    ).toBe(false);
  });
});

describe("M04 04.06 — Contrato de verificación IA (/api/ai/verify)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireExecutionAccess).mockResolvedValue({
      userId: "u-1",
      companyId: "comp-1",
      branchId: "branch-1",
      role: "EMPLEADO",
    } as never);
  });

  it("rechaza GET con 405 y rechaza URLs privadas/internas (protección SSRF) con 400", async () => {
    const getRes = await verifyAiGet();
    expect(getRes.status).toBe(405);

    for (const unsafeUrl of [
      "http://cdn.example.com/foto.jpg",
      "https://localhost/internal.jpg",
      "https://127.0.0.1/secret.jpg",
      "https://169.254.169.254/latest/meta-data",
      "https://10.0.0.5/private.jpg",
    ]) {
      const res = await verifyAiPost(
        new Request("http://localhost/api/ai/verify", {
          method: "POST",
          body: JSON.stringify({ photoUrl: unsafeUrl, prompt: "Verifica termómetro" }),
        }),
      );
      expect(res.status).toBe(400);
      expect(AIService.verifyPhoto).not.toHaveBeenCalled();
    }
  });

  it("invoca AIService.verifyPhoto con URL HTTPS pública y devuelve veredicto estructurado", async () => {
    vi.mocked(AIService.verifyPhoto).mockResolvedValue({
      passed: true,
      reason: "Termómetro visible en 3.2°C dentro de rango NOM-251.",
      details: { confidence: 0.94, provider: "cloudflare" },
    } as never);

    const res = await verifyAiPost(
      new Request("http://localhost/api/ai/verify", {
        method: "POST",
        body: JSON.stringify({
          photoUrl: "https://cdn.pulso-test.example/evidencia-01.jpg",
          prompt: "Verifica que el termómetro marque entre 0 y 4°C",
          provider: "cloudflare",
        }),
      }),
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      success: true,
      passed: true,
      details: { confidence: 0.94, provider: "cloudflare" },
    });
    expect(AIService.verifyPhoto).toHaveBeenCalledWith(
      "https://cdn.pulso-test.example/evidencia-01.jpg",
      "Verifica que el termómetro marque entre 0 y 4°C",
      expect.objectContaining({ provider: "cloudflare", useFallback: true }),
    );
  });
});
