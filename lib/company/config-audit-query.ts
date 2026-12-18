import { and, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { configChangeLogs, users } from "@/lib/db/schema";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { ApiError } from "@/lib/api/error";

export const CONFIG_AUDIT_SOURCES = [
  "COMPANY_PROFILE",
  "OPERATING_CONFIG",
  "BRANCHES",
  "IMSS",
  "MEMBERSHIP_INVITE",
  "COSTING",
  "BLIND_STOCK_COUNT",
  "SUBSCRIPTION_SIMULATED",
  "OTHER",
] as const;

export type ConfigAuditSource = (typeof CONFIG_AUDIT_SOURCES)[number];

const OPERATING_CONFIG_FIELDS = new Set([
  "purchasingStructure",
  "managerAuthLimitCents",
  "pettyCashLimitCents",
  "foodCostTargetPercent",
  "vatRatePercent",
  "payrollStateTaxPercent",
  "laborBurdenFactorPercent",
  "laborOverrides",
  "saleShortfallPolicy",
  "salesMixCadence",
  "courtesyWasteMonthlyCapCents",
]);

const REDACTED_KEYS = new Set([
  "inviteToken",
  "managerInviteToken",
  "password",
  "token",
  "secret",
]);

export function classifyConfigAuditSource(fieldName: string): ConfigAuditSource {
  if (fieldName === "company.name" || fieldName === "company.taxId") {
    return "COMPANY_PROFILE";
  }
  if (OPERATING_CONFIG_FIELDS.has(fieldName)) {
    return "OPERATING_CONFIG";
  }
  if (/^branch:[0-9a-f-]{36}:(CREATE|UPDATE|DEACTIVATE)$/i.test(fieldName)) {
    return "BRANCHES";
  }
  if (fieldName === "branches.imssRegistroPatronal") {
    return "IMSS";
  }
  if (fieldName === "user.branch_assignment" || fieldName === "branches.manager_invite_issued") {
    return "MEMBERSHIP_INVITE";
  }
  if (fieldName === "branches.costingMethod") {
    return "COSTING";
  }
  if (fieldName === "blind_stock_count") {
    return "BLIND_STOCK_COUNT";
  }
  if (fieldName === "company.subscription_plan") {
    return "SUBSCRIPTION_SIMULATED";
  }
  return "OTHER";
}

function sanitizeAuditPayload(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object") return value;
  if (depth > 4) return null;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeAuditPayload(item, depth + 1));
  }
  const source = value as Record<string, unknown>;
  const cleaned: Record<string, unknown> = {};
  for (const key of Object.keys(source)) {
    if (REDACTED_KEYS.has(key)) continue;
    cleaned[key] = sanitizeAuditPayload(source[key], depth + 1);
  }
  return cleaned;
}

const cursorSchema = z.object({
  performedAt: z.string().datetime(),
  id: z.string().uuid(),
});

export function encodeAuditCursor(performedAt: Date, id: string): string {
  return Buffer.from(
    JSON.stringify({ performedAt: performedAt.toISOString(), id }),
    "utf8",
  ).toString("base64url");
}

export function decodeAuditCursor(raw: string): { performedAt: Date; id: string } {
  try {
    const json = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    const parsed = cursorSchema.parse(json);
    return { performedAt: new Date(parsed.performedAt), id: parsed.id };
  } catch {
    throw ApiError.badRequest("Cursor de paginación inválido.");
  }
}

export interface IntegratedConfigAuditEntry {
  id: string;
  source: ConfigAuditSource;
  fieldName: string;
  performedAt: string;
  reason: string | null;
  actor: {
    id: string;
    name: string | null;
    resolved: boolean;
  };
  before: {
    recorded: boolean;
    value: unknown;
  };
  after: {
    recorded: boolean;
    value: unknown;
  };
}

export interface IntegratedConfigAuditResult {
  entries: IntegratedConfigAuditEntry[];
  pageInfo: {
    limit: number;
    hasMore: boolean;
    nextCursor: string | null;
  };
  scope: {
    table: "config_change_logs";
    aud02FinancialDomainsIncluded: false;
    note: string;
  };
}

function sourceFilterCondition(source: ConfigAuditSource) {
  switch (source) {
    case "COMPANY_PROFILE":
      return inArray(configChangeLogs.fieldName, ["company.name", "company.taxId"]);
    case "OPERATING_CONFIG":
      return inArray(configChangeLogs.fieldName, [...OPERATING_CONFIG_FIELDS]);
    case "BRANCHES":
      return sql`${configChangeLogs.fieldName} LIKE 'branch:%'`;
    case "IMSS":
      return eq(configChangeLogs.fieldName, "branches.imssRegistroPatronal");
    case "MEMBERSHIP_INVITE":
      return inArray(configChangeLogs.fieldName, [
        "user.branch_assignment",
        "branches.manager_invite_issued",
      ]);
    case "COSTING":
      return eq(configChangeLogs.fieldName, "branches.costingMethod");
    case "BLIND_STOCK_COUNT":
      return eq(configChangeLogs.fieldName, "blind_stock_count");
    case "SUBSCRIPTION_SIMULATED":
      return eq(configChangeLogs.fieldName, "company.subscription_plan");
    case "OTHER":
      return sql`NOT (
        ${configChangeLogs.fieldName} IN (
          'company.name', 'company.taxId',
          'branches.imssRegistroPatronal',
          'user.branch_assignment', 'branches.manager_invite_issued',
          'branches.costingMethod', 'blind_stock_count', 'company.subscription_plan',
          'purchasingStructure', 'managerAuthLimitCents', 'pettyCashLimitCents',
          'foodCostTargetPercent', 'vatRatePercent', 'payrollStateTaxPercent',
          'laborBurdenFactorPercent', 'laborOverrides', 'saleShortfallPolicy',
          'salesMixCadence', 'courtesyWasteMonthlyCapCents'
        )
        OR ${configChangeLogs.fieldName} LIKE 'branch:%'
      )`;
  }
}

export async function queryIntegratedConfigAudit(params: {
  companyId: string;
  actorId: string;
  limit: number;
  cursor?: string;
  source?: ConfigAuditSource;
  fieldName?: string;
}): Promise<IntegratedConfigAuditResult> {
  const decodedCursor = params.cursor ? decodeAuditCursor(params.cursor) : null;

  return withCompanyContext({ companyId: params.companyId, actorId: params.actorId }, async (tx) => {
    const conditions = [eq(configChangeLogs.companyId, params.companyId)];

    if (params.source) {
      conditions.push(sourceFilterCondition(params.source));
    }
    if (params.fieldName) {
      conditions.push(eq(configChangeLogs.fieldName, params.fieldName));
    }
    if (decodedCursor) {
      conditions.push(
        or(
          lt(configChangeLogs.performedAt, decodedCursor.performedAt),
          and(
            eq(configChangeLogs.performedAt, decodedCursor.performedAt),
            lt(configChangeLogs.id, decodedCursor.id),
          ),
        )!,
      );
    }

    const rows = await tx
      .select({
        id: configChangeLogs.id,
        fieldName: configChangeLogs.fieldName,
        oldValue: configChangeLogs.oldValue,
        newValue: configChangeLogs.newValue,
        reason: configChangeLogs.reason,
        performedAt: configChangeLogs.performedAt,
        userId: configChangeLogs.userId,
        userName: users.name,
      })
      .from(configChangeLogs)
      .leftJoin(
        users,
        and(eq(users.id, configChangeLogs.userId), eq(users.companyId, params.companyId)),
      )
      .where(and(...conditions))
      .orderBy(desc(configChangeLogs.performedAt), desc(configChangeLogs.id))
      .limit(params.limit + 1);

    const hasMore = rows.length > params.limit;
    const pageRows = rows.slice(0, params.limit);
    const lastRow = pageRows[pageRows.length - 1];

    const entries: IntegratedConfigAuditEntry[] = pageRows.map((row) => ({
      id: row.id,
      source: classifyConfigAuditSource(row.fieldName),
      fieldName: row.fieldName,
      performedAt: row.performedAt.toISOString(),
      reason: row.reason ?? null,
      actor: {
        id: row.userId,
        name: row.userName ?? null,
        resolved: row.userName !== null && row.userName !== undefined,
      },
      before: {
        recorded: row.oldValue !== null && row.oldValue !== undefined,
        value: sanitizeAuditPayload(row.oldValue),
      },
      after: {
        recorded: row.newValue !== null && row.newValue !== undefined,
        value: sanitizeAuditPayload(row.newValue),
      },
    }));

    return {
      entries,
      pageInfo: {
        limit: params.limit,
        hasMore,
        nextCursor: hasMore && lastRow ? encodeAuditCursor(lastRow.performedAt, lastRow.id) : null,
      },
      scope: {
        table: "config_change_logs",
        aud02FinancialDomainsIncluded: false,
        note: "Historial de configuración organizativa y controles operativos; los movimientos contables, de tesorería y de stock críticos de AUD-02 se consultan en sus bitácoras dedicadas.",
      },
    };
  });
}
