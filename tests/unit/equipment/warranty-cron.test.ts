import { describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ generate: vi.fn().mockResolvedValue({ created: 1 }), create: vi.fn((config, handler) => ({ config, handler })) }));
vi.mock("@/lib/inngest/client", () => ({ inngest: { createFunction: mocks.create } }));
vi.mock("@/lib/services/equipment-warranty-service", () => ({ generateWarrantyExpirationAlerts: mocks.generate }));
import "@/lib/inngest/functions/cron-equipment-warranties";
describe("Warranty expiry cron registration", () => {
  it("runs the hourly detector through a durable step", async () => {
    const [config, handler] = mocks.create.mock.calls[0];
    expect(config).toMatchObject({ id: "cron-equipment-warranties", triggers: [{ cron: "0 * * * *" }], retries: 3 });
    const run = vi.fn(async (_name, callback) => callback());
    expect(await handler({ step: { run } })).toEqual({ created: 1 });
    expect(mocks.generate).toHaveBeenCalledOnce();
  });
});
