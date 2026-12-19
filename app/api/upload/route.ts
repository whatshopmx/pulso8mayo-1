import { NextRequest, NextResponse } from "next/server";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { isApiError } from "@/lib/api/error";
import { requireExecutionAccess } from "@/lib/workflows/execution-access";

const ALLOWED_UPLOAD_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "application/pdf",
  "audio/webm",
  "audio/mpeg",
  "audio/ogg",
  "audio/mp4",
  "video/mp4",
  "video/webm",
]);

function sanitizeUploadFileName(raw: string): string | null {
  const base = raw.split(/[\\/]/).pop()?.trim() ?? "";
  const safe = base.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^\.+/, "");
  if (!safe || safe.length > 120) return null;
  return safe;
}

const s3Client = new S3Client({
  region: process.env.R2_REGION || "auto",
  endpoint: process.env.R2_ENDPOINT,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID || "",
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || "",
  },
});

export async function POST(request: NextRequest) {
  try {
    const actor = await requireExecutionAccess("update");

    let body: { fileName?: unknown; fileType?: unknown };
    try {
      body = (await request.json()) as { fileName?: unknown; fileType?: unknown };
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const fileName = typeof body.fileName === "string" ? body.fileName : "";
    const fileType = typeof body.fileType === "string" ? body.fileType.trim().toLowerCase() : "";

    if (!fileName || !fileType) {
      return NextResponse.json({ error: "Missing fileName or fileType" }, { status: 400 });
    }

    if (!ALLOWED_UPLOAD_MIME_TYPES.has(fileType)) {
      return NextResponse.json({ error: "Unsupported fileType" }, { status: 400 });
    }

    const safeFileName = sanitizeUploadFileName(fileName);
    if (!safeFileName) {
      return NextResponse.json({ error: "Invalid fileName" }, { status: 400 });
    }

    if (
      !process.env.R2_BUCKET_NAME ||
      !process.env.R2_ENDPOINT ||
      !process.env.R2_ACCESS_KEY_ID ||
      !process.env.R2_SECRET_ACCESS_KEY
    ) {
      return NextResponse.json({ error: "Upload storage not configured" }, { status: 503 });
    }

    const key = `uploads/${actor.companyId}/${actor.userId}/${Date.now()}-${safeFileName}`;

    const command = new PutObjectCommand({
      Bucket: process.env.R2_BUCKET_NAME,
      Key: key,
      ContentType: fileType,
    });

    const signedUrl = await getSignedUrl(s3Client, command, { expiresIn: 3600 });

    return NextResponse.json({
      uploadUrl: signedUrl,
      key,
      fileUrl: `${process.env.R2_PUBLIC_URL}/${key}`,
    });
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error("Error generating upload URL:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
