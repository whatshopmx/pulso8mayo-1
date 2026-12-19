import { NextResponse } from "next/server";
import { z } from "zod";
import { isApiError } from "@/lib/api/error";
import { requireExecutionAccess } from "@/lib/workflows/execution-access";

function isSafeHttpsEvidenceUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      host === "[::1]" ||
      host === "0.0.0.0" ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

const detectRequestSchema = z.object({
  photoUrl: z
    .string()
    .url("Invalid photo URL")
    .refine(isSafeHttpsEvidenceUrl, "Photo URL must be a public HTTPS URL"),
  object: z.string().min(1, "Object to detect is required"),
});

export async function POST(req: Request) {
  try {
    await requireExecutionAccess("update");

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const { photoUrl, object } = detectRequestSchema.parse(body);

    const { MoondreamProvider } = await import("@/lib/ai/providers/moondream");

    const apiKey = process.env.MOONDREAM_API_KEY;
    if (!apiKey) {
      return new NextResponse(JSON.stringify({ error: "Moondream API key not configured" }), { status: 500 });
    }

    const provider = new MoondreamProvider({ apiKey });
    const result = await provider.detect(photoUrl, object);

    return NextResponse.json({
      detected: result.count > 0,
      count: result.count,
      objects: result.objects,
    });
  } catch (error: unknown) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }

    console.error("[AI Detect] Error:", error);

    if (error instanceof z.ZodError) {
      return new NextResponse(JSON.stringify({
        error: "Invalid request",
        details: error.issues,
      }), { status: 400 });
    }

    return new NextResponse(JSON.stringify({
      error: "Detection failed",
      message: error instanceof Error ? error.message : "Unknown error",
    }), { status: 500 });
  }
}

export async function GET() {
  return new NextResponse("Method not allowed", { status: 405 });
}
