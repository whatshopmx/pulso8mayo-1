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

const verifyRequestSchema = z.object({
  photoUrl: z
    .string()
    .url("Invalid photo URL")
    .refine(isSafeHttpsEvidenceUrl, "Photo URL must be a public HTTPS URL"),
  prompt: z.string().min(1, "Prompt is required"),
  provider: z.enum(['moondream', 'openai', 'cloudflare']).optional(),
  fallbackProvider: z.enum(['moondream', 'openai', 'cloudflare', 'none']).nullable().optional(),
  maxRetries: z.number().int().min(0).max(5).optional(),
  useFallback: z.boolean().optional().default(true),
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

    const { photoUrl, prompt, provider, fallbackProvider, maxRetries, useFallback } = verifyRequestSchema.parse(body);

    // Import AI service
    const { AIService } = await import("@/lib/services/ai-service");

    // Perform verification
    const result = await AIService.verifyPhoto(photoUrl, prompt, {
      provider,
      fallbackProvider,
      maxRetries,
      useFallback,
    });

    return NextResponse.json({
      success: result.passed,
      passed: result.passed,
      reason: result.reason,
      details: result.details,
      timestamp: new Date().toISOString(),
    });
  } catch (error: unknown) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }

    console.error("[AI Verification] Error:", error);

    if (error instanceof z.ZodError) {
      return new NextResponse(JSON.stringify({
        error: "Invalid request",
        details: error.issues,
      }), { status: 400 });
    }

    return new NextResponse(JSON.stringify({
      error: "Internal server error",
      message: error instanceof Error ? error.message : "Verification failed",
    }), { status: 500 });
  }
}

export async function GET() {
  return new NextResponse("Method not allowed", { status: 405 });
}
