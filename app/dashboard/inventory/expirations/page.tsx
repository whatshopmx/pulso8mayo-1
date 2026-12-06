import { getSession } from "@/lib/auth";
import { redirect } from "next/navigation";

/**
 * QSR-INV-10 (Task 17): `/expirations` redirige a la vista canónica unificada
 * de Lotes y Caducidades (`/dashboard/inventory/lotes?tab=expirations`),
 * preservando compatibilidad con enlaces en notificaciones, emails y WhatsApp.
 */
export default async function ExpirationsPage() {
  const session = await getSession();
  if (!session?.user) {
    redirect("/sign-in");
  }
  redirect("/dashboard/inventory/lotes?tab=expirations");
}
