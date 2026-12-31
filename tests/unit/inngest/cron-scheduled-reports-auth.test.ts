import { afterEach, describe, expect, it } from "vitest";
import {
  buildInternalCronHeaders,
  INTERNAL_CRON_COMPANY_HEADER,
  INTERNAL_CRON_SECRET_HEADER,
  verifyInternalCronRequest,
} from "@/lib/inngest/internal-cron-auth";

describe("internal-cron-auth (scheduled reports server-to-server auth)", () => {
  const originalCronSecret = process.env.CRON_SECRET;
  const originalInngestKey = process.env.INNGEST_SIGNING_KEY;

  afterEach(() => {
    if (originalCronSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = originalCronSecret;

    if (originalInngestKey === undefined) delete process.env.INNGEST_SIGNING_KEY;
    else process.env.INNGEST_SIGNING_KEY = originalInngestKey;
  });

  it("fails closed when no secret is configured", () => {
    delete process.env.CRON_SECRET;
    delete process.env.INNGEST_SIGNING_KEY;

    expect(buildInternalCronHeaders("comp-1")).toEqual({});
    const headers = new Headers({
      [INTERNAL_CRON_SECRET_HEADER]: "anything",
      [INTERNAL_CRON_COMPANY_HEADER]: "comp-1",
    });
    expect(verifyInternalCronRequest(headers)).toEqual({ ok: false });
  });

  it("rejects mismatched secrets or missing companyId", () => {
    process.env.CRON_SECRET = "super-secret-token";

    expect(
      verifyInternalCronRequest(
        new Headers({
          [INTERNAL_CRON_SECRET_HEADER]: "wrong-secret",
          [INTERNAL_CRON_COMPANY_HEADER]: "comp-1",
        }),
      ),
    ).toEqual({ ok: false });

    expect(
      verifyInternalCronRequest(
        new Headers({
          [INTERNAL_CRON_SECRET_HEADER]: "super-secret-token",
        }),
      ),
    ).toEqual({ ok: false });
  });

  it("round-trips valid headers built for a tenant company", () => {
    process.env.CRON_SECRET = "super-secret-token";

    const built = buildInternalCronHeaders("comp-42");
    const verified = verifyInternalCronRequest(new Headers(built));
    expect(verified).toEqual({ ok: true, companyId: "comp-42" });
  });
});
