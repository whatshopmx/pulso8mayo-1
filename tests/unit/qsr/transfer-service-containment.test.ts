import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * QSR-04 — la contención vive en el servicio, no sólo en la ruta.
 *
 * Si sólo se cerrara el `PATCH`, cualquier otro llamador de
 * `InventoryService.shipTransfer`/`receiveTransfer` (un job, un script o una
 * ruta futura) seguiría perdiendo lotes y costo. Aquí se comprueba que la
 * guarda corta antes de abrir la transacción.
 */

const dbState = vi.hoisted(() => ({ transactions: 0 }));

vi.mock("@/lib/db", () => ({
    db: {
        transaction: async () => {
            dbState.transactions += 1;
            throw new Error("NO_DEBE_TOCAR_LA_BASE");
        },
        select: () => {
            throw new Error("NO_DEBE_TOCAR_LA_BASE");
        },
    },
}));

import { InventoryService } from "@/lib/services/inventory-service";
import {
    TRANSFER_TRACEABILITY_BLOCKED_CODE,
    TRANSFER_TRACEABILITY_FLAG,
    assertTransferWriteEnabled,
    getTransferCapability,
} from "@/lib/inventory/transfer-capability";

const COMPANY = "aaaaaaaa-0000-4000-8000-000000000001";
const TRANSFER_ID = "aaaaaaaa-0000-4000-8000-000000000031";

beforeEach(() => {
    dbState.transactions = 0;
    vi.stubEnv(TRANSFER_TRACEABILITY_FLAG, "0");
});

afterEach(() => {
    vi.unstubAllEnvs();
});

describe("QSR-04: estado de la capacidad", () => {
    it.each(["0", "false"])(
        "el kill-switch cierra con el valor %s",
        value => {
            const capability = getTransferCapability({ [TRANSFER_TRACEABILITY_FLAG]: value });
            expect(capability.enabled).toBe(false);
            expect(capability.blockedActions).toEqual(["ship", "receive"]);
            expect(capability.code).toBe(TRANSFER_TRACEABILITY_BLOCKED_CODE);
            expect(capability.reason.length).toBeGreaterThan(0);
        },
    );

    it.each([undefined, "", "no", "1", "true", "TRUE"])("permanece habilitado sin kill-switch con %s", value => {
        const capability = getTransferCapability({ [TRANSFER_TRACEABILITY_FLAG]: value });
        expect(capability.enabled).toBe(true);
        expect(capability.blockedActions).toEqual([]);
    });
});

describe("QSR-04: el servicio no abre transacción con la capacidad cerrada", () => {
    it("shipTransfer rechaza con 503 y no toca la base", async () => {
        await expect(InventoryService.shipTransfer(TRANSFER_ID, COMPANY, "actor")).rejects.toMatchObject({
            statusCode: 503,
            details: { code: TRANSFER_TRACEABILITY_BLOCKED_CODE, action: "ship" },
        });
        expect(dbState.transactions).toBe(0);
    });

    it("receiveTransfer rechaza con 503 y no toca la base", async () => {
        await expect(
            InventoryService.receiveTransfer(TRANSFER_ID, COMPANY, "actor", [
                { id: "aaaaaaaa-0000-4000-8000-000000000041", receivedQuantity: 1 },
            ]),
        ).rejects.toMatchObject({
            statusCode: 503,
            details: { code: TRANSFER_TRACEABILITY_BLOCKED_CODE, action: "receive" },
        });
        expect(dbState.transactions).toBe(0);
    });

    it("la guarda nombra la acción bloqueada para cualquier llamador", () => {
        expect(() => assertTransferWriteEnabled("ship")).toThrowError(/configuración del servidor/i);
        expect(() => assertTransferWriteEnabled("receive")).toThrowError(/configuración del servidor/i);
    });

    it("aprobar no está contenido: llega a la transacción", async () => {
        await expect(InventoryService.approveTransfer(TRANSFER_ID, COMPANY, "actor")).rejects.toThrow(
            "NO_DEBE_TOCAR_LA_BASE",
        );
        expect(dbState.transactions).toBe(1);
    });

    it("rechazar no está contenido: llega a la transacción", async () => {
        await expect(InventoryService.rejectTransfer(TRANSFER_ID, COMPANY, "actor", "motivo")).rejects.toThrow(
            "NO_DEBE_TOCAR_LA_BASE",
        );
        expect(dbState.transactions).toBe(1);
    });

    it("con la corrección habilitada, shipTransfer ya intenta la transacción real", async () => {
        vi.stubEnv(TRANSFER_TRACEABILITY_FLAG, "1");
        await expect(InventoryService.shipTransfer(TRANSFER_ID, COMPANY, "actor")).rejects.toThrow(
            "NO_DEBE_TOCAR_LA_BASE",
        );
        expect(dbState.transactions).toBe(1);
    });
});
