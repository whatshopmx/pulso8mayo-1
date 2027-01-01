import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { enforceBranchScope, assertBranchOfCompany } from "@/lib/branch-scope";
import { isApiError } from "@/lib/api/error";
import { hasPermission, type Role } from "@/lib/permissions";
import { SuggestedOrderService } from "@/lib/services/suggested-order-service";
import {
  computeSuggestedOrderQty,
  listBranchParConfigs,
  resolveEffectiveParLevel,
  type BranchParConfigDto,
  type ParDayKey,
} from "@/lib/services/branch-par-config-service";

const PAR_DAY_KEYS = new Set<ParDayKey>(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]);

function resolveTargetDayParam(raw: string | null): ParDayKey {
  if (raw && PAR_DAY_KEYS.has(raw.toLowerCase() as ParDayKey)) {
    return raw.toLowerCase() as ParDayKey;
  }
  // Por defecto: mañana en CDMX (el gerente pide hoy para el par level del día siguiente)
  const tomorrow = new Date(Date.now() + 86_400_000);
  const weekday = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Mexico_City",
    weekday: "short",
  })
    .format(tomorrow)
    .toLowerCase()
    .slice(0, 3) as ParDayKey;
  return PAR_DAY_KEYS.has(weekday) ? weekday : "mon";
}

export async function GET(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session?.user?.id || !session?.user?.companyId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const role = (session.user as { role?: Role }).role ?? "EMPLEADO";
    if (!hasPermission(role, "inventory", "read")) {
      return NextResponse.json({ error: "No tienes permisos para consultar sugerencias" }, { status: 403 });
    }
    const branchId = enforceBranchScope(
      role,
      session.user.branchId,
      req.nextUrl.searchParams.get("branchId")
    );
    if (!branchId) {
      return NextResponse.json(
        { error: "Selecciona una sucursal para calcular sugerencias" },
        { status: 400 }
      );
    }

    await assertBranchOfCompany(session.user.companyId, branchId);

    const targetDay = resolveTargetDayParam(req.nextUrl.searchParams.get("targetDay"));

    const [baseSuggestions, parConfigs] = await Promise.all([
      SuggestedOrderService.calculate(session.user.companyId, branchId),
      listBranchParConfigs({ companyId: session.user.companyId, branchId }).catch(
        (): BranchParConfigDto[] => [],
      ),
    ]);

    const parByItemId = new Map<string, BranchParConfigDto>(
      parConfigs.map((cfg): [string, BranchParConfigDto] => [cfg.itemId, cfg]),
    );
    const suggestions = baseSuggestions.map((s) => {
      const cfg = parByItemId.get(s.itemId);
      if (!cfg) return s;
      const effectiveParLevel = resolveEffectiveParLevel(cfg, targetDay);
      const parSuggestedQty = computeSuggestedOrderQty(cfg, s.currentStock, targetDay);
      return {
        ...s,
        targetDay,
        effectiveParLevel,
        parSuggestedQty,
        ...(cfg.parByDay?.[targetDay] !== undefined ? { suggestedQty: parSuggestedQty } : {}),
      };
    });

    return NextResponse.json({ suggestions, targetDay });
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error("Suggested orders error:", error);
    return NextResponse.json(
      { error: "Failed to calculate suggested orders" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session?.user?.id || !session?.user?.companyId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const { items, branchId: requestedBranchId } = body as {
      items: Array<{ itemId: string; suggestedQty: number }>;
      branchId?: string;
    };

    if (!items || !Array.isArray(items) || items.length === 0) {
      return NextResponse.json({ error: "No items provided" }, { status: 400 });
    }

    const role = (session.user as { role?: Role }).role ?? "EMPLEADO";
    if (!hasPermission(role, "inventory", "create")) {
      return NextResponse.json({ error: "No tienes permisos para generar órdenes de compra" }, { status: 403 });
    }
    const branchId = enforceBranchScope(role, session.user.branchId, requestedBranchId ?? null);
    if (!branchId) {
      return NextResponse.json(
        { error: "Selecciona una sucursal para generar órdenes de compra" },
        { status: 400 }
      );
    }

    await assertBranchOfCompany(session.user.companyId, branchId);

    const orders = await SuggestedOrderService.generatePurchaseOrders(
      session.user.companyId,
      branchId,
      items,
      session.user.id,
      // El rol viaja para que el control de solicitud de C16.2 decida igual
      // que en la pantalla de órdenes, en vez de assuming que aquí puede.
      role,
    );

    return NextResponse.json({ orders, count: orders.length });
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error("Generate POs from suggested orders error:", error);
    return NextResponse.json(
      { error: "Failed to generate purchase orders" },
      { status: 500 }
    );
  }
}
