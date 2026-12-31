import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { inngest } from "@/lib/inngest/client";
import { POST } from "@/app/api/whatsapp/webhook/[token]/route";
import { normalizePayload } from "@/lib/inngest/functions/whatsapp-router";

vi.mock("@/lib/inngest/client", () => ({
  inngest: {
    send: vi.fn(),
    createFunction: vi.fn((_opts, handler) => handler),
  },
}));

vi.mock("@/lib/db", () => ({
  db: { update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn() })) })) },
}));

describe("P1-1 — WHAPI webhook channel_id propagation & native media normalization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("WHAPI_WEBHOOK_TOKEN", "0123456789abcdef0123456789abcdef");
  });

  it("propagates root channel_id as sessionId to Inngest whatsapp/message.received", async () => {
    const payload = {
      channel_id: "chan-tenant-abc",
      event: { type: "messages", event: "post" },
      messages: [
        {
          id: "msg-1",
          from_me: false,
          type: "image",
          chat_id: "5215512345678@s.whatsapp.net",
          timestamp: 1735600000,
          image: { link: "https://media.whapi.cloud/photo.jpg", caption: "Termómetro 3°C" },
        },
      ],
    };

    const req = new NextRequest("http://localhost/api/whatsapp/webhook/0123456789abcdef0123456789abcdef", {
      method: "POST",
      body: JSON.stringify(payload),
    });

    const res = await POST(req, {
      params: Promise.resolve({ token: "0123456789abcdef0123456789abcdef" }),
    });

    expect(res.status).toBe(200);
    expect(inngest.send).toHaveBeenCalledWith({
      name: "whatsapp/message.received",
      id: "msg-1",
      data: {
        message: payload.messages[0],
        sessionId: "chan-tenant-abc",
      },
    });
  });

  it("extracts mediaUrl and caption from native WHAPI image/document objects", () => {
    const img = normalizePayload(
      {
        id: "msg-img",
        from_me: false,
        type: "image",
        chat_id: "5215512345678@s.whatsapp.net",
        timestamp: 1735600000,
        image: { link: "https://media.whapi.cloud/photo.jpg", caption: "Evidencia cocina" },
      },
      "chan-tenant-abc",
    );
    expect(img.sessionId).toBe("chan-tenant-abc");
    expect(img.mediaUrl).toBe("https://media.whapi.cloud/photo.jpg");
    expect(img.message).toBe("Evidencia cocina");

    const doc = normalizePayload({
      id: "msg-doc",
      from_me: false,
      type: "document",
      chat_id: "5215512345678@s.whatsapp.net",
      timestamp: 1735600000,
      document: { link: "https://media.whapi.cloud/factura.pdf", caption: "Factura" },
    });
    expect(doc.mediaUrl).toBe("https://media.whapi.cloud/factura.pdf");
    expect(doc.message).toBe("Factura");
  });
});
