/**
 * QSR-INV-07 (Tasks 12 & 13) — Motor puro de ajuste de demanda teórica por
 * Modificadores POS (`ADD` | `REMOVE` | `REPLACE`) y Reglas de Empaque por Canal
 * (`DINE_IN` | `TAKEOUT` | `UBER` | `RAPPI` | `DIDI` | `OTHER`).
 *
 * Sin DB a propósito para ser reutilizado por `sale-consumption-snapshot`,
 * reportes de varianza/COGS y pruebas unitarias deterministas.
 */
import type {
  PackagingChannel,
  PackagingRuleScope,
  RecipeModifierAction,
} from "@/lib/db/schema/channel-integrations";
import {
  resolveUnitConversionFactor,
  type UnitConversionEdge,
} from "./recipe-cost-engine";

const EPS = 0.00005;
const r4 = (n: number) => Math.round(n * 10_000) / 10_000;

export interface DemandLine {
  itemId: string;
  unit: string;
  quantity: number;
}

export interface RecipeModifierRule {
  externalCode: string;
  action: RecipeModifierAction;
  itemId: string;
  replaceItemId?: string | null;
  quantity: number;
  unit: string;
}

export interface AppliedModifierInput {
  externalCode: string;
  /** Veces que se aplicó el modificador en el periodo/venta (default 1). */
  count?: number;
}

export interface ChannelPackagingRuleInput {
  channel: PackagingChannel;
  scope: PackagingRuleScope;
  recipeId?: string | null;
  category?: string | null;
  itemId: string;
  quantity: number;
  unit: string;
  active?: boolean;
}

/**
 * Aplica modificadores POS (`ADD` / `REMOVE` / `REPLACE`) sobre la demanda base
 * de ingredientes, convirtiendo a la unidad base de cada insumo y asegurando
 * que ningún ingrediente quede con demanda negativa (`max(0, base + delta)`).
 */
export function applyRecipeModifiersToDemand(params: {
  baseDemand: DemandLine[];
  appliedModifiers: AppliedModifierInput[];
  modifierCatalog: RecipeModifierRule[];
  itemBaseUnits: Map<string, string>;
  conversions?: UnitConversionEdge[];
}): DemandLine[] {
  const conversions = params.conversions ?? [];
  const totals = new Map<string, { unit: string; quantity: number }>();

  for (const row of params.baseDemand) {
    const prev = totals.get(row.itemId);
    totals.set(row.itemId, {
      unit: prev?.unit ?? row.unit,
      quantity: (prev?.quantity ?? 0) + row.quantity,
    });
  }

  const catalogByCode = new Map(
    params.modifierCatalog.map((m) => [m.externalCode.trim().toLowerCase(), m]),
  );

  for (const applied of params.appliedModifiers) {
    const count = applied.count ?? 1;
    if (!Number.isFinite(count) || count <= 0) continue;

    const rule = catalogByCode.get(applied.externalCode.trim().toLowerCase());
    if (!rule || !Number.isFinite(rule.quantity) || rule.quantity <= 0) continue;

    const addDelta = (targetItemId: string, sign: 1 | -1) => {
      const baseUnit =
        params.itemBaseUnits.get(targetItemId) ??
        totals.get(targetItemId)?.unit ??
        rule.unit;
      const { factor } = resolveUnitConversionFactor(rule.unit, baseUnit, conversions, targetItemId);
      const delta = sign * rule.quantity * count * factor;
      const current = totals.get(targetItemId)?.quantity ?? 0;
      const next = Math.max(0, current + delta);
      totals.set(targetItemId, { unit: baseUnit, quantity: next });
    };

    if (rule.action === "ADD") {
      addDelta(rule.itemId, 1);
    } else if (rule.action === "REMOVE") {
      addDelta(rule.itemId, -1);
    } else if (rule.action === "REPLACE") {
      if (rule.replaceItemId) {
        addDelta(rule.replaceItemId, -1);
      }
      addDelta(rule.itemId, 1);
    }
  }

  return [...totals.entries()]
    .map(([itemId, val]) => ({ itemId, unit: val.unit, quantity: r4(val.quantity) }))
    .filter((row) => row.quantity > EPS)
    .sort((a, b) => a.itemId.localeCompare(b.itemId));
}

/**
 * Agrega demanda de empaques/desechables correspondiente al canal de venta
 * (`DINE_IN`, `TAKEOUT`, `UBER`, `RAPPI`, `DIDI`, `OTHER`) sin duplicar recetas.
 */
export function applyChannelPackagingToDemand(params: {
  baseDemand: DemandLine[];
  channel: PackagingChannel;
  recipeId?: string | null;
  category?: string | null;
  quantitySold: number;
  orderCount?: number;
  packagingRules: ChannelPackagingRuleInput[];
  itemBaseUnits: Map<string, string>;
  conversions?: UnitConversionEdge[];
}): DemandLine[] {
  const conversions = params.conversions ?? [];
  const totals = new Map<string, { unit: string; quantity: number }>();

  for (const row of params.baseDemand) {
    const prev = totals.get(row.itemId);
    totals.set(row.itemId, {
      unit: prev?.unit ?? row.unit,
      quantity: (prev?.quantity ?? 0) + row.quantity,
    });
  }

  const normCat = params.category?.trim().toLowerCase() || null;

  for (const rule of params.packagingRules) {
    if (rule.active === false) continue;
    if (rule.channel !== params.channel) continue;
    if (!Number.isFinite(rule.quantity) || rule.quantity <= 0) continue;

    let multiplier = 0;
    if (rule.scope === "PER_ORDER") {
      multiplier = Math.max(0, params.orderCount ?? 0);
    } else if (rule.scope === "PER_RECIPE") {
      if (!rule.recipeId || rule.recipeId === params.recipeId) {
        multiplier = Math.max(0, params.quantitySold);
      }
    } else if (rule.scope === "PER_CATEGORY") {
      const ruleCat = rule.category?.trim().toLowerCase() || null;
      if (ruleCat && normCat && ruleCat === normCat) {
        multiplier = Math.max(0, params.quantitySold);
      }
    }

    if (multiplier <= 0) continue;

    const baseUnit =
      params.itemBaseUnits.get(rule.itemId) ??
      totals.get(rule.itemId)?.unit ??
      rule.unit;
    const { factor } = resolveUnitConversionFactor(rule.unit, baseUnit, conversions, rule.itemId);
    const added = rule.quantity * multiplier * factor;
    const current = totals.get(rule.itemId)?.quantity ?? 0;
    totals.set(rule.itemId, { unit: baseUnit, quantity: current + added });
  }

  return [...totals.entries()]
    .map(([itemId, val]) => ({ itemId, unit: val.unit, quantity: r4(val.quantity) }))
    .filter((row) => row.quantity > EPS)
    .sort((a, b) => a.itemId.localeCompare(b.itemId));
}
