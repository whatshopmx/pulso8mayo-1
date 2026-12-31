import { eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { dailySalesCuts } from "@/lib/db/schema";
import { COMPANY_ID as DEMO_COMPANY_ID } from "@/scripts/seed-constants";
import { resolveDemoDataStatus, type DemoDataStatus } from "./demo-status";

/**
 * Resuelve en servidor el estado de vigencia demo para `companyId`.
 * Cero consultas a BD para clientes reales o fuera de entorno demo.
 */
export async function getDemoDataStatusForCompany(
  companyId: string | null | undefined,
): Promise<DemoDataStatus | null> {
  const isDemoEnv = process.env.DEMO_MODE === "true" || process.env.NODE_ENV !== "production";
  if (!isDemoEnv || !companyId || companyId !== DEMO_COMPANY_ID) {
    return null;
  }

  try {
    const [row] = await db
      .select({ latest: sql<string | null>`max(${dailySalesCuts.businessDate})` })
      .from(dailySalesCuts)
      .where(eq(dailySalesCuts.companyId, companyId))
      .limit(1);

    return resolveDemoDataStatus({
      companyId,
      latestDataDate: row?.latest ?? null,
      isDemoEnvironment: true,
    });
  } catch {
    return resolveDemoDataStatus({
      companyId,
      latestDataDate: null,
      loadStatus: "INCOMPLETE",
      isDemoEnvironment: true,
    });
  }
}
