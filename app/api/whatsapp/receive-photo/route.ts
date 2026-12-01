import { NextResponse } from "next/server";

/**
 * POST /api/whatsapp/receive-photo
 *
 * Deshabilitado por seguridad: este endpoint legacy aceptaba webhooks sin
 * firma ni token y seleccionaba instancias sin filtrar estado.
 *
 * Toda recepción de mensajes y fotos de WhatsApp debe pasar por el webhook
 * autenticado `/api/whatsapp/webhook/[token]`.
 */
export async function POST() {
  return NextResponse.json(
    {
      error: "Endpoint deshabilitado. Usa el webhook autenticado /api/whatsapp/webhook/[token].",
    },
    { status: 410 }
  );
}
