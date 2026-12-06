import type { Role } from "@/lib/permissions";

export interface InventoryNavItem {
  href: string;
  label: string;
  badge?: string;
}

export interface InventoryNavGroup {
  id: "daily" | "procurement" | "control";
  title: string;
  items: InventoryNavItem[];
}

export type FoodCostStatus = "HEALTHY" | "WARNING" | "CRITICAL";

/**
 * INV-REM-16: agrupa las rutas de inventario en 3 bloques claros (≤ 6 ítems
 * por grupo) adaptados al rol y al modelo operativo del tenant
 * (`purchasingStructure` y `foodProduction`).
 */
export function getInventoryNavigationGroups(params: {
  role: Role;
  purchasingStructure?: string | null;
  foodProduction?: string | null;
}): InventoryNavGroup[] {
  const isCorporate =
    params.role === "SUPER_ADMIN" || params.role === "OWNER" || params.role === "ADMIN";
  const isManagerOrUp = isCorporate || params.role === "GERENTE";
  const hasCentralKitchen =
    params.foodProduction === "COCINA_CENTRAL" || params.foodProduction === "MIXTO";
  const isCentralizedBuying = params.purchasingStructure !== "POR_SUCURSAL";

  const groups: InventoryNavGroup[] = [
    {
      id: "daily",
      title: "Operación Diaria",
      items: [
        { href: "/dashboard/inventory", label: "Panel" },
        { href: "/dashboard/inventory/receiving", label: "Recepción" },
        { href: "/dashboard/inventory/stock-count", label: "Conteo Físico" },
        { href: "/dashboard/inventory/waste", label: "Mermas" },
        { href: "/dashboard/inventory/lotes", label: "Lotes y Caducidades" },
        {
          href: "/dashboard/inventory/production",
          label: hasCentralKitchen ? "Producción / Comisariato" : "Producción y Prep",
          badge: hasCentralKitchen ? "Comisariato" : undefined,
        },
      ],
    },
  ];

  if (isManagerOrUp) {
    groups.push({
      id: "procurement",
      title: "Abastecimiento",
      items: [
        {
          href: "/dashboard/inventory/suggested-orders",
          label: isCorporate && isCentralizedBuying ? "Sugeridos Consolidados" : "Sugeridos de Compra",
        },
        { href: "/dashboard/inventory/purchase-orders", label: "Órdenes de Compra" },
        { href: "/dashboard/inventory/transfers", label: "Transferencias" },
        { href: "/dashboard/inventory/suppliers", label: "Proveedores" },
        { href: "/dashboard/inventory/invoices", label: "Facturas y Reclamos" },
      ],
    });
  }

  if (isCorporate) {
    groups.push({
      id: "control",
      title: "Control y Cadena",
      items: [
        { href: "/dashboard/inventory/recipes", label: "Recetas y Costeo" },
        { href: "/dashboard/inventory/menu-engineering", label: "Ingeniería de Menú" },
        { href: "/dashboard/inventory/sales-entry", label: "Ventas POS" },
        { href: "/dashboard/inventory/reports", label: "Varianza (AvT)" },
        { href: "/dashboard/inventory/reports/executive", label: "Reporte Ejecutivo" },
        { href: "/dashboard/inventory/audit", label: "Auditoría" },
      ],
    });
  } else if (params.role === "GERENTE") {
    groups.push({
      id: "control",
      title: "Control de Sucursal",
      items: [
        { href: "/dashboard/inventory/recipes", label: "Recetas" },
        { href: "/dashboard/inventory/sales-entry", label: "Ventas POS" },
        { href: "/dashboard/inventory/reports", label: "Varianza (AvT)" },
        { href: "/dashboard/inventory/reports/operational", label: "Reportes Operativos" },
      ],
    });
  }

  return groups;
}

/**
 * INV-REM-16: semáforo de Food Cost % gobernado por `tenantOperatingConfig`
 * (`foodCostTargetPercent` default 30%, `foodCostWarnPercent` default 35%).
 */
export function evaluateFoodCostStatus(
  foodCostPercent: number,
  targets?: {
    foodCostTargetPercent?: string | number | null;
    foodCostWarnPercent?: string | number | null;
  },
): FoodCostStatus {
  const target = Number(targets?.foodCostTargetPercent ?? 30);
  const warn = Number(targets?.foodCostWarnPercent ?? 35);
  const safeTarget = Number.isFinite(target) && target > 0 ? target : 30;
  const safeWarn = Number.isFinite(warn) && warn >= safeTarget ? warn : Math.max(safeTarget + 5, 35);

  if (foodCostPercent <= safeTarget) return "HEALTHY";
  if (foodCostPercent <= safeWarn) return "WARNING";
  return "CRITICAL";
}
