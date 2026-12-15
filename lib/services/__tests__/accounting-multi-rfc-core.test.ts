import { describe, expect, it } from "vitest";
import { journalDraftSchema, journalUpdateSchema } from "@/lib/services/accounting/journal-service";
import { openingSchema } from "@/lib/services/accounting/opening-service";
import { annualCloseInputSchema } from "@/lib/services/accounting/close-service";
import { validateBranchAndLegalEntityIn } from "@/lib/services/accounting/legal-entity-service";

const UUID_A = "11111111-1111-4111-8111-111111111111";
const UUID_B = "22222222-2222-4222-8222-222222222222";
const UUID_BRANCH = "33333333-3333-4333-8333-333333333333";
const UUID_ACC1 = "44444444-4444-4444-8444-444444444444";
const UUID_ACC2 = "55555555-5555-4555-8555-555555555555";

function mockTx(responses: unknown[][]) {
  let idx = 0;
  return {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => responses[idx++] ?? [],
        }),
      }),
    }),
    insert: () => ({ values: () => ({ returning: async () => [] }) }),
    update: () => ({ set: () => ({ where: () => ({ returning: async () => [] }) }) }),
    execute: async () => ({ rows: [] }),
  } as unknown as Parameters<typeof validateBranchAndLegalEntityIn>[0];
}

describe("Multi-RFC core schemas & branch-entity validation (Task 30)", () => {
  it("accepts legalEntityId and isIntercompanyElimination in journalDraftSchema and journalUpdateSchema", () => {
    const draft = journalDraftSchema.parse({
      accountingDate: "2026-06-15",
      description: "Venta intercompañía CEDIS -> Sucursal",
      legalEntityId: UUID_A,
      isIntercompanyElimination: true,
      lines: [
        { accountId: UUID_ACC1, debitCents: 10000, creditCents: 0 },
        { accountId: UUID_ACC2, debitCents: 0, creditCents: 10000 },
      ],
    });
    expect(draft.legalEntityId).toBe(UUID_A);
    expect(draft.isIntercompanyElimination).toBe(true);

    const upd = journalUpdateSchema.parse({
      ...draft,
      expectedVersion: 1,
    });
    expect(upd.isIntercompanyElimination).toBe(true);
  });

  it("keeps single-RFC callers backward-compatible when legalEntityId is omitted", () => {
    const opening = openingSchema.parse({
      openingDate: "2026-01-01",
      reason: "Apertura inicial verificada",
      lines: [
        { accountId: UUID_ACC1, debitCents: 50000, creditCents: 0 },
        { accountId: UUID_ACC2, debitCents: 0, creditCents: 50000 },
      ],
      documents: [{ label: "Balanza inicial", reference: "BAL-2026-01" }],
    });
    expect(opening.legalEntityId).toBeUndefined();

    const annual = annualCloseInputSchema.parse({
      year: 2026,
      retainedEarningsAccountId: UUID_ACC1,
      dryRun: true,
    });
    expect(annual.legalEntityId).toBeUndefined();
  });

  it("rejects HTTP 409 when branch belongs to a different legal entity than requested", async () => {
    const tx = mockTx([
      [{ id: UUID_A, active: true }], // requested legal entity exists & active
      [{ id: UUID_BRANCH, legalEntityId: UUID_B }], // branch belongs to UUID_B
    ]);
    await expect(
      validateBranchAndLegalEntityIn(tx, UUID_ACC1, UUID_BRANCH, UUID_A),
    ).rejects.toThrow(/razón social.*distinta/i);
  });

  it("derives legalEntityId from branch when requestedLegalEntityId is omitted", async () => {
    const tx = mockTx([
      [{ id: UUID_BRANCH, legalEntityId: UUID_B }],
    ]);
    const resolved = await validateBranchAndLegalEntityIn(tx, UUID_ACC1, UUID_BRANCH, null);
    expect(resolved).toBe(UUID_B);
  });
});
