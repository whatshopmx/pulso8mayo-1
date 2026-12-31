import { COMPANY_ID as DEMO_COMPANY_ID } from "@/scripts/seed-constants";
import { DEMO_SCENARIO_VERSION, DEMO_TIME_ZONE } from "@/scripts/seed-demo-contract";
import { localDateString } from "@/lib/workflows/today";

export interface DemoDataStatus {
  isDemo: true;
  scenarioVersion: string;
  todayBusinessDate: string;
  latestDataDate: string | null;
  isStale: boolean;
  loadStatus: "COMPLETE" | "INCOMPLETE";
  suggestedPeriod: {
    label: string;
    dateFrom: string;
    dateTo: string;
  } | null;
}

/**
 * SA-18 (AUD-07): Resuelve en servidor la vigencia y período con datos de la
 * demo. Devuelve `null` para cualquier cliente real (nunca expone indicadores
 * demo fuera del tenant/entorno demo).
 */
export function resolveDemoDataStatus(params: {
  companyId: string | null | undefined;
  latestDataDate: string | null;
  loadStatus?: "COMPLETE" | "INCOMPLETE";
  now?: Date;
  isDemoEnvironment?: boolean;
}): DemoDataStatus | null {
  const isDemoEnv =
    params.isDemoEnvironment ??
    (process.env.DEMO_MODE === "true" || process.env.NODE_ENV !== "production");

  if (!isDemoEnv || !params.companyId || params.companyId !== DEMO_COMPANY_ID) {
    return null;
  }

  const todayBusinessDate = localDateString(params.now ?? new Date(), DEMO_TIME_ZONE);
  const latestDataDate = params.latestDataDate;
  const isStale = !latestDataDate || latestDataDate < todayBusinessDate;

  let suggestedPeriod: DemoDataStatus["suggestedPeriod"] = null;
  if (latestDataDate) {
    const yearMonth = latestDataDate.slice(0, 7);
    const [yearStr, monthStr] = yearMonth.split("-");
    const year = Number(yearStr);
    const month = Number(monthStr);
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    suggestedPeriod = {
      label: `Ver período con datos (${yearMonth})`,
      dateFrom: `${yearMonth}-01`,
      dateTo: `${yearMonth}-${String(lastDay).padStart(2, "0")}`,
    };
  }

  return {
    isDemo: true,
    scenarioVersion: DEMO_SCENARIO_VERSION,
    todayBusinessDate,
    latestDataDate,
    isStale,
    loadStatus: params.loadStatus ?? "COMPLETE",
    suggestedPeriod,
  };
}
