import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db", () => {
  return {
    db: {
      select: vi.fn(),
    },
  };
});

import { db } from "@/lib/db";
import {
    getAccountAnchorStatus,
    getComputedAccountBalances,
    getReconciledAccountBalancesWithInTransit,
} from "../company-bank-account-service";

/**
 * Invariantes aritméticos del saldo computado por cuenta (Fase D):
 * sin servidor ni navegador. La firma del monto ya trae el signo — here the
 * only job is apertura + SUM desde el ancla, y excluir cuentas sin ancla en
 * lugar de inventarles un cero.
 */

const accountsRows = [
    { id: "acc-1", openingBalanceCents: 100000, openingAsOfDate: "2026-01-01" },
    { id: "acc-2", openingBalanceCents: -5000, openingAsOfDate: "2026-02-01" },
    { id: "acc-3", openingBalanceCents: null, openingAsOfDate: null },
];

describe("getComputedAccountBalances", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("saldo computado = apertura + SUM(firmado) desde el ancla; cuenta sin ancla no aparece", async () => {
        const accountsChain = {
            from: vi.fn().mockReturnValue({
                where: vi.fn().mockResolvedValueOnce(
                    accountsRows.filter((a) => a.openingBalanceCents !== null)
                ),
            }),
        };
        const sumsChain = {
            from: vi.fn().mockReturnValue({
                where: vi.fn().mockReturnValue({
                    groupBy: vi.fn().mockResolvedValueOnce([
                        { accountId: "acc-1", netCents: 25000 },
                        { accountId: "acc-2", netCents: -3000 },
                    ]),
                }),
            }),
        };

        vi.mocked(db.select)
            .mockReturnValueOnce(accountsChain as never)
            .mockReturnValueOnce(sumsChain as never);

        const result = await getComputedAccountBalances("comp-1");

        expect(result.get("acc-1")).toEqual({
            balanceCents: 125000,
            asOfDate: "2026-01-01",
            openingBalanceCents: 100000,
        });
        // Sobregiro: apertura negativa + salidas = más rojo, no un absurdo.
        expect(result.get("acc-2")).toEqual({
            balanceCents: -8000,
            asOfDate: "2026-02-01",
            openingBalanceCents: -5000,
        });
        // La cuenta sin ancla NO existe en el mapa: cero no se inventa.
        expect(result.has("acc-3")).toBe(false);
    });

    it("catálogo sin anclas devuelve mapa vacío sin tocar bank_transactions", async () => {
        const accountsChain = {
            from: vi.fn().mockReturnValue({
                where: vi.fn().mockResolvedValueOnce([]),
            }),
        };
        vi.mocked(db.select).mockReturnValueOnce(accountsChain as never);

        const result = await getComputedAccountBalances("comp-1");

        expect(result.size).toBe(0);
        // Segunda select no ocurre: no hay nada que sumar.
        expect(vi.mocked(db.select)).toHaveBeenCalledTimes(1);
    });
});

describe("getAccountAnchorStatus (interruptor del cash-flow)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("100% anclado activa la conmutación; 1 cuenta sin ancla la aborta", async () => {
        const fullChain = {
            from: vi.fn().mockReturnValue({
                where: vi.fn().mockResolvedValueOnce([{ activeCount: 3, anchoredCount: 3 }]),
            }),
        };
        vi.mocked(db.select).mockReturnValueOnce(fullChain as never);
        expect(await getAccountAnchorStatus("comp-1")).toEqual({
            activeCount: 3,
            anchoredCount: 3,
        });

        const partialChain = {
            from: vi.fn().mockReturnValue({
                where: vi.fn().mockResolvedValueOnce([{ activeCount: 4, anchoredCount: 3 }]),
            }),
        };
        vi.mocked(db.select).mockReturnValueOnce(partialChain as never);
        const partial = await getAccountAnchorStatus("comp-1");
        // 4 activas, 3 ancladas: el fallback resta y debe nombrar el 1 faltante.
        expect(partial.activeCount - partial.anchoredCount).toBe(1);
    });
});

describe("getReconciledAccountBalancesWithInTransit (ecuación de 3 saldos)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("calcula conciliado, estado de cuenta y disponible tras descontar pagos en tránsito", async () => {
        const accountsChain = {
            from: vi.fn().mockReturnValue({
                where: vi.fn().mockResolvedValueOnce([
                    {
                        id: "acc-1",
                        label: "BBVA Operativa",
                        bankName: "BBVA",
                        accountLastFour: "1917",
                        openingBalanceCents: 15_000_000,
                        openingAsOfDate: "2026-01-01",
                    },
                ]),
            }),
        };
        const sumsChain = {
            from: vi.fn().mockReturnValue({
                where: vi.fn().mockReturnValue({
                    groupBy: vi.fn().mockResolvedValueOnce([
                        {
                            accountId: "acc-1",
                            matchedNetCents: -189_900,
                            unmatchedNetCents: -7_320_431,
                            unmatchedCount: 13,
                            latestMatchedDate: "2026-11-27",
                        },
                    ]),
                }),
            }),
        };
        const inTransitChain = {
            from: vi.fn().mockReturnValue({
                innerJoin: vi.fn().mockReturnValue({
                    where: vi.fn().mockReturnValue({
                        groupBy: vi.fn().mockResolvedValueOnce([
                            {
                                accountId: "acc-1",
                                totalCents: 500_000,
                                count: 2,
                            },
                        ]),
                    }),
                }),
            }),
        };

        vi.mocked(db.select)
            .mockReturnValueOnce(accountsChain as never)
            .mockReturnValueOnce(sumsChain as never)
            .mockReturnValueOnce(inTransitChain as never);

        const res = await getReconciledAccountBalancesWithInTransit("comp-1");
        expect(res).toHaveLength(1);
        expect(res[0]).toMatchObject({
            reconciledBalanceCents: 14_810_100,
            statementBalanceCents: 7_489_669,
            unmatchedDeltaCents: -7_320_431,
            inTransitOutflowsCents: 500_000,
            inTransitCount: 2,
            availableEstimatedBalanceCents: 14_310_100,
        });
        expect(res[0].reconciledBalanceCents! + res[0].unmatchedDeltaCents!).toBe(
            res[0].statementBalanceCents
        );
    });
});
