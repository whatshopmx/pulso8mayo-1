import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * QSR-04 — contención de P0-01 en transferencias.
 *
 * P0-01: enviar pierde lote/caducidad/costo y recibir crea un solo lote sin
 * costo. Mientras QSR-08/09 persisten la asignación por lote, las dos escrituras
 * que mueven stock deben fallar en servidor (no sólo en la UI) y la API debe
 * publicar ese estado para que la pantalla no ofrezca botones que no funcionan.
 *
 * Lo que se comprueba aquí es el comportamiento seguro: 503 accionable antes de
 * tocar la transferencia, servicio no invocado, lectura/aprobación intactas y
 * habilitación explícita cuando la corrección esté lista.
 */

const COMPANY = "aaaaaaaa-0000-4000-8000-000000000001";
const ORIGEN = "aaaaaaaa-0000-4000-8000-000000000011";
const DESTINO = "aaaaaaaa-0000-4000-8000-000000000012";
const TRANSFER_ID = "aaaaaaaa-0000-4000-8000-000000000031";

const state = vi.hoisted(() => ({
    user: {
        id: "user-admin",
        role: "ADMIN" as string,
        companyId: "aaaaaaaa-0000-4000-8000-000000000001",
        branchId: "aaaaaaaa-0000-4000-8000-000000000011" as string | null,
        email: "admin@example.test",
    },
    transfer: {
        id: "aaaaaaaa-0000-4000-8000-000000000031",
        transferNumber: "TRF-QSR",
        fromBranchId: "aaaaaaaa-0000-4000-8000-000000000011",
        toBranchId: "aaaaaaaa-0000-4000-8000-000000000012",
        status: "APPROVED",
        requestedBy: "user-admin",
    },
}));

vi.mock("@/lib/auth", () => ({
    getSession: async () => ({ user: state.user }),
    auth: { api: { getSession: async () => ({ user: state.user }) } },
}));

// La ruta verifica la pertenencia de la sucursal con una consulta real; aquí no
// se prueba esa guarda (ya tiene su propia suite), sólo la capacidad de escritura.
vi.mock("@/lib/branch-scope", async () => {
    const actual = await vi.importActual<typeof import("@/lib/branch-scope")>("@/lib/branch-scope");
    return { ...actual, assertBranchOfCompany: vi.fn(async () => undefined) };
});

const service = vi.hoisted(() => ({
    getTransfer: vi.fn(),
    getTransfersByBranch: vi.fn(),
    approveTransfer: vi.fn(),
    rejectTransfer: vi.fn(),
    shipTransfer: vi.fn(),
    receiveTransfer: vi.fn(),
}));

vi.mock("@/lib/services/inventory-service", () => ({ InventoryService: service }));

import { GET as listTransfers } from "@/app/api/inventory/transfers/route";
import { PATCH as actOnTransfer } from "@/app/api/inventory/transfers/[id]/route";

function patchRequest(body: unknown) {
    return new NextRequest(`http://localhost/api/inventory/transfers/${TRANSFER_ID}`, {
        method: "PATCH",
        body: JSON.stringify(body),
    });
}

function patchContext() {
    return { params: Promise.resolve({ id: TRANSFER_ID }) };
}

beforeEach(() => {
    vi.stubEnv("PULSO_INVENTORY_TRANSFER_TRACEABILITY", "0");
    state.user.role = "ADMIN";
    state.user.branchId = ORIGEN;
    service.getTransfer.mockReset();
    service.getTransfersByBranch.mockReset().mockResolvedValue([]);
    service.approveTransfer.mockReset().mockResolvedValue({ ...state.transfer, status: "APPROVED" });
    service.rejectTransfer.mockReset().mockResolvedValue({ ...state.transfer, status: "REJECTED" });
    service.shipTransfer.mockReset().mockResolvedValue({ ...state.transfer, status: "IN_TRANSIT" });
    service.receiveTransfer.mockReset().mockResolvedValue({ ...state.transfer, status: "COMPLETED" });
    service.getTransfer.mockResolvedValue({ ...state.transfer });
});

afterEach(() => {
    vi.unstubAllEnvs();
});

describe("QSR-04: el listado publica la capacidad efectiva", () => {
    it("con el kill-switch cerrado, envío y recepción quedan bloqueados", async () => {
        const response = await listTransfers(
            new NextRequest(`http://localhost/api/inventory/transfers?branchId=${ORIGEN}`),
        );
        expect(response.status).toBe(200);
        const body = await response.json();
        expect(body.capabilities).toMatchObject({
            enabled: false,
            blockedActions: ["ship", "receive"],
            code: "INVENTORY_TRANSFER_TRACEABILITY_PENDING",
        });
        expect(body.capabilities.reason).toContain("configuración del servidor");
    });

    it("con la corrección habilitada, la API deja de anunciar el bloqueo", async () => {
        vi.stubEnv("PULSO_INVENTORY_TRANSFER_TRACEABILITY", "1");
        const response = await listTransfers(
            new NextRequest(`http://localhost/api/inventory/transfers?branchId=${ORIGEN}`),
        );
        const body = await response.json();
        expect(body.capabilities).toMatchObject({ enabled: true, blockedActions: [] });
    });
});

describe("QSR-04: bypass por API cerrado antes de leer o mover stock", () => {
    it("PATCH ship responde 503 accionable y no invoca el servicio", async () => {
        const response = await actOnTransfer(patchRequest({ action: "ship" }), patchContext());

        expect(response.status).toBe(503);
        const body = await response.json();
        expect(body).toMatchObject({
            code: "INVENTORY_TRANSFER_TRACEABILITY_PENDING",
            action: "ship",
            blockedActions: ["ship", "receive"],
        });
        expect(body.error).toContain("configuración del servidor");

        expect(service.shipTransfer).not.toHaveBeenCalled();
        // Se rechaza antes de leer la transferencia: ni siquiera se consulta.
        expect(service.getTransfer).not.toHaveBeenCalled();
    });

    it("PATCH receive responde 503 y no invoca el servicio", async () => {
        state.user.role = "GERENTE";
        state.user.branchId = DESTINO;
        const response = await actOnTransfer(
            patchRequest({
                action: "receive",
                items: [{ id: "aaaaaaaa-0000-4000-8000-000000000041", receivedQuantity: 1 }],
            }),
            patchContext(),
        );

        expect(response.status).toBe(503);
        expect((await response.json()).action).toBe("receive");
        expect(service.receiveTransfer).not.toHaveBeenCalled();
    });

    it("un EMPLEADO sigue recibiendo 403 de permiso, no 503 de capacidad", async () => {
        state.user.role = "EMPLEADO";
        const response = await actOnTransfer(patchRequest({ action: "ship" }), patchContext());
        expect(response.status).toBe(403);
        expect(service.shipTransfer).not.toHaveBeenCalled();
    });
});

describe("QSR-04: la lectura y las transiciones que no mueven stock siguen disponibles", () => {
    it("GET del detalle conserva acceso", async () => {
        const { GET: getDetail } = await import("@/app/api/inventory/transfers/[id]/route");
        const response = await getDetail(
            new NextRequest(`http://localhost/api/inventory/transfers/${TRANSFER_ID}`),
            patchContext(),
        );
        expect(response.status).toBe(200);
        expect((await response.json()).transfer.id).toBe(TRANSFER_ID);
    });

    it("PATCH approve sigue ejecutándose (no mueve inventario)", async () => {
        const response = await actOnTransfer(patchRequest({ action: "approve" }), patchContext());
        expect(response.status).toBe(200);
        expect(service.approveTransfer).toHaveBeenCalledTimes(1);
    });

    it("PATCH reject sigue ejecutándose con su motivo", async () => {
        const response = await actOnTransfer(
            patchRequest({ action: "reject", reason: "Sin espacio en destino" }),
            patchContext(),
        );
        expect(response.status).toBe(200);
        expect(service.rejectTransfer).toHaveBeenCalledTimes(1);
    });

    it("con la corrección habilitada, PATCH ship delega en el servicio", async () => {
        vi.stubEnv("PULSO_INVENTORY_TRANSFER_TRACEABILITY", "1");
        const response = await actOnTransfer(patchRequest({ action: "ship" }), patchContext());
        expect(response.status).toBe(200);
        expect(service.shipTransfer).toHaveBeenCalledWith(TRANSFER_ID, COMPANY, "user-admin");
    });
});
