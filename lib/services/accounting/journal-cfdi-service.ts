import { and, asc, eq, inArray } from "drizzle-orm";
import { accountingJournalCfdis } from "@/lib/db/schema";
import type { withCompanyContext } from "@/lib/db/tenant-context";
import { MAX_CENTS } from "./amounts";

type Tx = Parameters<Parameters<typeof withCompanyContext>[1]>[0];

export const CFDI_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface JournalCfdiInput {
  cfdiUuid: string | null | undefined;
  rfcEmisor?: string | null;
  rfcReceptor?: string | null;
  totalCents: number;
  currency?: string | null;
  sourceTable: string;
  sourceRecordId: string;
}

export interface NormalizedJournalCfdi {
  cfdiUuid: string;
  rfcEmisor: string | null;
  rfcReceptor: string | null;
  totalCents: number;
  currency: string;
  sourceTable: string;
  sourceRecordId: string;
}

export function normalizeCfdiUuid(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  if (!CFDI_UUID_REGEX.test(trimmed)) return null;
  return trimmed;
}

/**
 * Normalizes and deduplicates CFDI references by lowercase UUID before writing.
 * Invalid/missing UUIDs are safely skipped so non-CFDI documents never break posting.
 */
export function normalizeJournalCfdis(items: readonly JournalCfdiInput[]): NormalizedJournalCfdi[] {
  const byUuid = new Map<string, NormalizedJournalCfdi>();
  for (const item of items) {
    const cfdiUuid = normalizeCfdiUuid(item.cfdiUuid);
    if (!cfdiUuid || byUuid.has(cfdiUuid)) continue;
    const totalCents =
      Number.isSafeInteger(item.totalCents) && item.totalCents >= 0 && item.totalCents <= MAX_CENTS
        ? item.totalCents
        : 0;
    const rawCurrency = (item.currency ?? "MXN").trim().toUpperCase();
    const currency = rawCurrency.length === 3 ? rawCurrency : "MXN";
    const sourceTable = item.sourceTable.trim().slice(0, 80);
    const sourceRecordId = item.sourceRecordId.trim().slice(0, 120);
    if (!sourceTable || !sourceRecordId) continue;

    byUuid.set(cfdiUuid, {
      cfdiUuid,
      rfcEmisor: item.rfcEmisor?.trim().toUpperCase() || null,
      rfcReceptor: item.rfcReceptor?.trim().toUpperCase() || null,
      totalCents,
      currency,
      sourceTable,
      sourceRecordId,
    });
  }
  return [...byUuid.values()].sort((a, b) => a.cfdiUuid.localeCompare(b.cfdiUuid));
}

/** Idempotent transactional attachment of one or more CFDIs to an accounting journal. */
export async function attachJournalCfdisIn(
  tx: Tx,
  companyId: string,
  journalId: string,
  items: readonly JournalCfdiInput[],
): Promise<number> {
  const normalized = normalizeJournalCfdis(items);
  if (normalized.length === 0) return 0;

  await tx
    .insert(accountingJournalCfdis)
    .values(
      normalized.map(item => ({
        companyId,
        journalId,
        cfdiUuid: item.cfdiUuid,
        rfcEmisor: item.rfcEmisor,
        rfcReceptor: item.rfcReceptor,
        totalCents: item.totalCents,
        currency: item.currency,
        sourceTable: item.sourceTable,
        sourceRecordId: item.sourceRecordId,
      })),
    )
    .onConflictDoNothing({
      target: [
        accountingJournalCfdis.companyId,
        accountingJournalCfdis.journalId,
        accountingJournalCfdis.cfdiUuid,
      ],
    });

  return normalized.length;
}

export interface JournalCfdiRecord {
  journalId: string;
  cfdiUuid: string;
  rfcEmisor: string | null;
  rfcReceptor: string | null;
  totalCents: number;
  currency: string;
  sourceTable: string;
  sourceRecordId: string;
}

export async function listJournalCfdisByJournalsIn(
  tx: Tx,
  companyId: string,
  journalIds: readonly string[],
): Promise<Map<string, JournalCfdiRecord[]>> {
  const map = new Map<string, JournalCfdiRecord[]>();
  const uniqueIds = [...new Set(journalIds)];
  if (uniqueIds.length === 0) return map;

  const rows = await tx
    .select({
      journalId: accountingJournalCfdis.journalId,
      cfdiUuid: accountingJournalCfdis.cfdiUuid,
      rfcEmisor: accountingJournalCfdis.rfcEmisor,
      rfcReceptor: accountingJournalCfdis.rfcReceptor,
      totalCents: accountingJournalCfdis.totalCents,
      currency: accountingJournalCfdis.currency,
      sourceTable: accountingJournalCfdis.sourceTable,
      sourceRecordId: accountingJournalCfdis.sourceRecordId,
    })
    .from(accountingJournalCfdis)
    .where(
      and(
        eq(accountingJournalCfdis.companyId, companyId),
        inArray(accountingJournalCfdis.journalId, uniqueIds),
      ),
    )
    .orderBy(asc(accountingJournalCfdis.cfdiUuid));

  for (const row of rows) {
    const list = map.get(row.journalId) ?? [];
    list.push(row);
    map.set(row.journalId, list);
  }
  return map;
}
