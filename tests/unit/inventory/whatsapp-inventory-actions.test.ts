import { describe, it, expect, vi, beforeEach } from "vitest";

const {
  mockSelectQueue,
  mockTxUpdateSetCalls,
  mockTxInsertValuesCalls,
  mockTxSelectQueue,
  mockApprovePO,
  mockRejectPO,
  mockLogCritical,
  mockGetOperatingConfig,
} = vi.hoisted(() => ({
  mockSelectQueue: [] as unknown[],
  mockTxUpdateSetCalls: [] as unknown[],
  mockTxInsertValuesCalls: [] as unknown[],
  mockTxSelectQueue: [] as unknown[],
  mockApprovePO: vi.fn(),
  mockRejectPO: vi.fn(),
  mockLogCritical: vi.fn(),
  mockGetOperatingConfig: vi.fn(),
}));

vi.mock("@/lib/db", () => {
  const makeSelect = (queue: unknown[]) => () => ({
    from: () => ({
      where: () => {
        const result = Promise.resolve(queue.shift() ?? []);
        return Object.assign(result, {
          limit: () => result,
          for: () => ({ limit: () => result }),
        });
      },
    }),
  });

  const tx = {
    select: makeSelect(mockTxSelectQueue),
    update: () => ({
      set: (payload: unknown) => {
        mockTxUpdateSetCalls.push(payload);
        return { where: () => Promise.resolve([]) };
      },
    }),
    insert: () => ({
      values: (payload: unknown) => {
        mockTxInsertValuesCalls.push(payload);
        return Promise.resolve([]);
      },
    }),
  };

  return {
    db: {
      select: makeSelect(mockSelectQueue),
      transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    },
  };
});

vi.mock("@/lib/services/tenant-config-service", () => ({
  getTenantOperatingConfig: (...args: unknown[]) => mockGetOperatingConfig(...args),
}));

vi.mock("@/lib/services/purchase-order-service", () => ({
  PurchaseOrderService: {
    approvePO: (...args: unknown[]) => mockApprovePO(...args),
    rejectPO: (...args: unknown[]) => mockRejectPO(...args),
  },
}));

vi.mock("@/lib/services/audit-service", () => ({
  AuditService: {
    logCriticalInventoryAction: (...args: unknown[]) => mockLogCritical(...args),
  },
}));

import {
  parseInventoryWhatsAppCommand,
  canActorApproveByOperatingConfig,
  isUuidString,
  tryHandleInventoryWhatsAppCommand,
} from "@/lib/whatsapp/inventory-approval-handler";

describe("INV-REM-15: comandos WhatsApp de inventario gobernados por tenantOperatingConfig", () => {
  beforeEach(() => {
    mockSelectQueue.length = 0;
    mockTxUpdateSetCalls.length = 0;
    mockTxInsertValuesCalls.length = 0;
    mockTxSelectQueue.length = 0;
    vi.clearAllMocks();
    mockGetOperatingConfig.mockResolvedValue({
      managerAutonomy: "MEDIA",
      managerAuthLimitCents: 100000,
      doubleApprovalThresholdCents: 1000000,
    });
  });

  it("parsea comandos APROBAR/RECHAZAR para OC y MERMA con motivo opcional y distingue UUID", () => {
    expect(parseInventoryWhatsAppCommand("APROBAR OC OC-ROM-2026-001")).toEqual({
      kind: "PO",
      action: "APPROVE",
      target: "OC-ROM-2026-001",
      reason: undefined,
    });
    expect(parseInventoryWhatsAppCommand("rechazar merma abc-123 Precio fuera de presupuesto")).toEqual({
      kind: "WASTE",
      action: "REJECT",
      target: "abc-123",
      reason: "Precio fuera de presupuesto",
    });
    expect(parseInventoryWhatsAppCommand("Hola buenos días")).toBeNull();
    expect(isUuidString("OC-ROM-2026-001")).toBe(false);
    expect(isUuidString("11111111-2222-3333-4444-555555555555")).toBe(true);
  });

  it("respeta managerAutonomy, managerAuthLimitCents y doubleApprovalThresholdCents", () => {
    const mediaConfig = {
      managerAutonomy: "MEDIA",
      managerAuthLimitCents: 100000, // $1,000
      doubleApprovalThresholdCents: 1000000, // $10,000
    };

    expect(
      canActorApproveByOperatingConfig({ role: "EMPLEADO", amountCents: 5000, config: mediaConfig }).allowed,
    ).toBe(false);

    expect(
      canActorApproveByOperatingConfig({ role: "GERENTE", amountCents: 80000, config: mediaConfig }).allowed,
    ).toBe(true);

    expect(
      canActorApproveByOperatingConfig({ role: "GERENTE", amountCents: 150000, config: mediaConfig }).allowed,
    ).toBe(false);

    expect(
      canActorApproveByOperatingConfig({
        role: "GERENTE",
        amountCents: 5000,
        config: { ...mediaConfig, managerAutonomy: "BAJA" },
      }).allowed,
    ).toBe(false);

    expect(
      canActorApproveByOperatingConfig({ role: "ADMIN", amountCents: 2500000, config: mediaConfig }).allowed,
    ).toBe(true);
  });

  it("es idempotente cuando la OC ya está aprobada", async () => {
    mockSelectQueue.push(
      [{ id: "u-1", role: "ADMIN", companyId: "co-1", branchId: null, name: "Ana" }],
      [{ id: "po-1", poNumber: "OC-ROM-2026-001", branchId: "b-1", status: "APPROVED", totalAmount: 50000 }],
    );

    const res = await tryHandleInventoryWhatsAppCommand({
      from: "5215512345678",
      text: "APROBAR OC OC-ROM-2026-001",
    });

    expect(res.handled).toBe(true);
    expect(res.reply).toContain("ya estaba aprobada");
    expect(mockApprovePO).not.toHaveBeenCalled();
  });

  it("al aprobar merma pendiente descuenta lote, registra movimiento y audita atómicamente (AUD-02)", async () => {
    const wasteId = "11111111-2222-3333-4444-555555555555";
    mockSelectQueue.push(
      [{ id: "u-mgr", role: "GERENTE", companyId: "co-1", branchId: "b-1", name: "Luis" }],
      [
        {
          id: wasteId,
          companyId: "co-1",
          branchId: "b-1",
          itemId: "item-1",
          batchId: "batch-1",
          quantity: "2.5",
          unit: "KG",
          reason: "STAFF",
          totalLoss: 25000,
          approvalStatus: "PENDING_APPROVAL",
        },
      ],
      [{ capCents: 500000 }],
      [{ approvedCents: "10000" }],
    );
    mockTxSelectQueue.push([{ id: "batch-1", currentQuantity: "2.5", status: "AVAILABLE" }]);

    const res = await tryHandleInventoryWhatsAppCommand({
      from: "5215512345678",
      text: `APROBAR MERMA ${wasteId}`,
    });

    expect(res.handled).toBe(true);
    expect(res.reply).toContain("aprobada y descontada");
    // Batch updated to 0 -> DEPLETED
    expect(mockTxUpdateSetCalls[0]).toMatchObject({ currentQuantity: "0", status: "DEPLETED" });
    // Movement inserted
    expect(mockTxInsertValuesCalls[0]).toMatchObject({
      batchId: "batch-1",
      type: "USAGE",
      quantityChange: "-2.5",
    });
    // Waste marked APPROVED
    expect(mockTxUpdateSetCalls[1]).toMatchObject({ approvalStatus: "APPROVED", approvedBy: "u-mgr" });
    // Atomic critical audit invoked with tx
    expect(mockLogCritical).toHaveBeenCalledTimes(1);
    expect(mockLogCritical.mock.calls[0][1]).toBeDefined();
  });
});
