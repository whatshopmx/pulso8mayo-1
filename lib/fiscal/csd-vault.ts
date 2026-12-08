import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { ApiError } from "@/lib/api/error";

export interface TenantCsdCredentials {
  cerBase64: string;
  keyBase64: string;
  password: string;
}

export interface TenantFiscalIdentity {
  companyId: string;
  tin: string;
  legalName: string;
  taxRegimeCode: string;
  zipCode: string;
  employerRegistration?: string | null;
  csd: TenantCsdCredentials;
}

function resolveMasterKey(): Buffer {
  const raw =
    process.env.FISCAL_CSD_ENCRYPTION_KEY?.trim() ||
    process.env.BETTER_AUTH_SECRET?.trim();
  if (!raw || raw.length < 16) {
    throw ApiError.internal(
      "Falta configurar FISCAL_CSD_ENCRYPTION_KEY (o BETTER_AUTH_SECRET) para cifrar credenciales CSD/FIEL."
    );
  }
  return createHash("sha256").update(raw, "utf8").digest();
}

/**
 * Cifra credenciales CSD/FIEL en formato compacto AES-256-GCM (`v1:<iv>:<tag>:<ciphertext>`)
 * para persistencia segura en Postgres (Neon) sin depender de disco local ni R2 sin cifrar.
 */
export function encryptCsdCredentials(creds: TenantCsdCredentials): string {
  const key = resolveMasterKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const plaintext = Buffer.from(JSON.stringify(creds), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString("base64")}:${authTag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptCsdCredentials(envelope: string): TenantCsdCredentials {
  const parts = envelope.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw ApiError.badRequest("Formato de credencial CSD cifrada inválido.");
  }
  const [, ivB64, tagB64, dataB64] = parts;
  const key = resolveMasterKey();
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64")),
    decipher.final(),
  ]);
  const parsed = JSON.parse(decrypted.toString("utf8")) as TenantCsdCredentials;
  if (!parsed?.cerBase64 || !parsed?.keyBase64 || !parsed?.password) {
    throw ApiError.badRequest("Credenciales CSD incompletas tras descifrado.");
  }
  return parsed;
}
