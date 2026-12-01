import { NextResponse } from "next/server";
import { withRoleAuth } from "@/lib/api/with-auth";

/**
 * Endpoint legacy de Socket.IO (sin dependencia instalada ni uso activo en
 * despliegues serverless). GET queda restringido a dirección; POST se
 * deshabilita (410) para evitar emisión pública sin autenticación.
 */
export const GET = withRoleAuth(["SUPER_ADMIN", "OWNER", "ADMIN"], async () => {
  return NextResponse.json({
    status: "deprecated",
    initialized: false,
    connectedClients: 0,
    message: "Socket.IO legacy endpoint deprecated in favor of SSE/polling.",
  });
});

export async function POST() {
  return NextResponse.json(
    { error: "Endpoint deshabilitado." },
    { status: 410 }
  );
}
