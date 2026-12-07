"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import {
  Clock,
  Receipt,
  CreditCard,
  TrendingUp,
  BarChart3,
  ShieldCheck,
  Settings,
  ChevronDown,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { useSession } from "@/hooks/use-session";
import { hasAccess, type UserRole } from "@/lib/rbac/permissions";

interface SubTab {
  name: string;
  href: string;
  exact?: boolean;
}

interface NavTab {
  name: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  exact?: boolean;
  aliases?: string[];
  children?: SubTab[];
}

const FINANCE_CONFIG_ITEMS = [
  { href: "/dashboard/finance/payees", label: "Proveedores y beneficiarios", group: "primary" },
  { href: "/dashboard/finance/settings/bank-accounts", label: "Cuentas de origen (propias)", group: "primary" },
  { href: "/dashboard/finance/settings/terminals", label: "Terminales TPV", group: "primary" },
  { href: "/dashboard/finance/settings/accounting", label: "Preparar contabilidad", group: "primary" },
  { href: "/dashboard/budgets", label: "Presupuestos operativos", group: "secondary" },
  { href: "/dashboard/company/operating-config", label: "Objetivos y semáforos de costo", group: "secondary" },
] as const;

const FINANCE_TABS: NavTab[] = [
  {
    name: "Hoy",
    href: "/dashboard/finance",
    icon: Clock,
    exact: true,
    aliases: ["/dashboard/finance/approvals"],
  },
  {
    name: "Gastos",
    href: "/dashboard/finance/expenses",
    icon: Receipt,
    aliases: ["/dashboard/finance/petty-cash"],
    children: [
      { name: "Gastos Operativos", href: "/dashboard/finance/expenses", exact: true },
      { name: "Caja Chica", href: "/dashboard/finance/petty-cash" },
    ],
  },
  {
    name: "Pagos",
    href: "/dashboard/finance/payables",
    icon: CreditCard,
    aliases: ["/dashboard/finance/treasury", "/dashboard/finance/bank-reconciliation"],
    children: [
      { name: "Cuentas por Pagar", href: "/dashboard/finance/payables", exact: true },
      { name: "Corridas de Pago", href: "/dashboard/finance/treasury" },
      { name: "Conciliación Bancaria", href: "/dashboard/finance/bank-reconciliation" },
    ],
  },
  {
    name: "Caja y cobros",
    href: "/dashboard/finance/cash-flow",
    icon: TrendingUp,
    children: [
      { name: "Flujo de Efectivo", href: "/dashboard/finance/cash-flow", exact: true },
      { name: "Conciliación TPV / Apps", href: "/dashboard/finance/cash-flow/reconciliation" },
    ],
  },
  {
    name: "Resultados",
    href: "/dashboard/finance/results",
    icon: BarChart3,
    aliases: ["/dashboard/finance/labor-cost", "/dashboard/finance/commissions"],
    children: [
      { name: "P&L Operativo", href: "/dashboard/finance/results", exact: true },
      { name: "Contabilidad", href: "/dashboard/finance/results/accounting" },
      { name: "Costo Laboral", href: "/dashboard/finance/labor-cost" },
      { name: "Comisiones", href: "/dashboard/finance/commissions" },
    ],
  },
  {
    name: "Cierre y control",
    href: "/dashboard/finance/control-interno",
    icon: ShieldCheck,
    aliases: ["/dashboard/finance/fiscal"],
    children: [
      { name: "Control Interno", href: "/dashboard/finance/control-interno", exact: true },
      { name: "Pólizas Contables", href: "/dashboard/finance/control-interno/polizas" },
      { name: "Fiscal (CFDI)", href: "/dashboard/finance/fiscal" },
    ],
  },
];

const ACCOUNTING_OPT_IN_ROUTES = new Set([
  "/dashboard/finance/results/accounting",
  "/dashboard/finance/control-interno/polizas",
]);

export function FinanceSubnav() {
  const pathname = usePathname();
  const { session } = useSession();
  const userRole = (session?.user?.role ?? "EMPLEADO") as UserRole;
  const [accountingEnabled, setAccountingEnabled] = useState(false);

  const canSeeCorporateAccounting =
    userRole === "SUPER_ADMIN" || userRole === "OWNER" || userRole === "ADMIN";

  useEffect(() => {
    if (!canSeeCorporateAccounting) return;
    let cancelled = false;
    fetch("/api/finance/accounting/mode")
      .then((res) => (res.ok ? res.json().catch(() => null) : null))
      .then((json) => {
        if (cancelled) return;
        const mode = json?.data?.mode;
        const uiVisible = json?.data?.uiVisible;
        setAccountingEnabled(
          typeof uiVisible === "boolean"
            ? uiVisible
            : mode === "COMPARISON" || mode === "ACTIVE",
        );
      })
      .catch(() => {
        // Fallback conservador: si falla la lectura, se mantiene oculto hasta confirmar activación.
      });
    return () => {
      cancelled = true;
    };
  }, [canSeeCorporateAccounting]);

  const visibleTabs = FINANCE_TABS.filter((tab) => hasAccess(userRole, tab.href));
  const primaryConfigItems = FINANCE_CONFIG_ITEMS.filter(
    (item) => item.group === "primary" && hasAccess(userRole, item.href),
  );
  const secondaryConfigItems = FINANCE_CONFIG_ITEMS.filter(
    (item) => item.group === "secondary" && hasAccess(userRole, item.href),
  );
  const hasAnyConfig = primaryConfigItems.length > 0 || secondaryConfigItems.length > 0;

  const isConfigActive =
    pathname.startsWith("/dashboard/finance/payees") ||
    pathname.startsWith("/dashboard/finance/payee-bank-accounts") ||
    pathname.startsWith("/dashboard/finance/supplier-bank-accounts") ||
    pathname.startsWith("/dashboard/finance/settings") ||
    pathname.startsWith("/dashboard/budgets") ||
    pathname.startsWith("/dashboard/company/operating-config");

  if (visibleTabs.length === 0 && !hasAnyConfig) {
    return null;
  }

  const isTabActive = (tab: NavTab) =>
    tab.exact
      ? pathname === tab.href ||
        Boolean(tab.aliases?.some((a) => pathname === a || pathname.startsWith(`${a}/`)))
      : pathname === tab.href ||
        pathname.startsWith(`${tab.href}/`) ||
        Boolean(tab.aliases?.some((a) => pathname === a || pathname.startsWith(`${a}/`)));

  const activeParentTab = visibleTabs.find((tab) => isTabActive(tab));
  const visibleSubTabs = (activeParentTab?.children ?? []).filter(
    (sub) =>
      hasAccess(userRole, sub.href) &&
      (accountingEnabled || !ACCOUNTING_OPT_IN_ROUTES.has(sub.href)),
  );

  return (
    <div className="border-b border-border bg-card sticky top-0 z-20">
      <div className="container mx-auto px-4 sm:px-6 flex items-center justify-between overflow-x-auto no-scrollbar">
        <nav className="flex items-center gap-1 sm:gap-2 py-2" aria-label="Espacios de Finanzas">
          {visibleTabs.map((tab) => {
            const isActive = isTabActive(tab);

            const Icon = tab.icon;

            return (
              <Link
                key={tab.href}
                href={tab.href}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "flex items-center gap-2 min-h-11 sm:min-h-9 px-3 py-1.5 rounded-md text-xs sm:text-sm font-medium transition-colors whitespace-nowrap",
                  isActive
                    ? "bg-primary/10 text-primary font-semibold"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                )}
              >
                <Icon className={cn("w-4 h-4", isActive ? "text-primary" : "text-muted-foreground")} />
                <span>{tab.name}</span>
              </Link>
            );
          })}
        </nav>

        {hasAnyConfig && (
          <div className="py-2 pl-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant={isConfigActive ? "secondary" : "ghost"}
                  size="sm"
                  aria-label="Configuración de finanzas"
                  className={cn(
                    "min-h-11 sm:min-h-8 text-xs font-medium gap-1.5 text-muted-foreground hover:text-foreground",
                    isConfigActive && "bg-secondary text-secondary-foreground font-semibold"
                  )}
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Configuración</span>
                  <ChevronDown className="w-3 h-3 opacity-60" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel className="text-xs text-muted-foreground">
                  Configuración del dinero
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                {primaryConfigItems.map((item) => (
                  <DropdownMenuItem key={item.href} asChild>
                    <Link href={item.href} className="cursor-pointer">
                      {item.label}
                    </Link>
                  </DropdownMenuItem>
                ))}
                {primaryConfigItems.length > 0 && secondaryConfigItems.length > 0 && (
                  <DropdownMenuSeparator />
                )}
                {secondaryConfigItems.map((item) => (
                  <DropdownMenuItem key={item.href} asChild>
                    <Link href={item.href} className="cursor-pointer">
                      {item.label}
                    </Link>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </div>

      {visibleSubTabs.length > 1 && (
        <div className="border-t border-border/60 bg-muted/25">
          <nav
            className="container mx-auto px-4 sm:px-6 flex items-center gap-1 py-1.5 overflow-x-auto no-scrollbar"
            aria-label={`Vistas de ${activeParentTab?.name ?? "Finanzas"}`}
          >
            {visibleSubTabs.map((sub) => {
              const isSubActive = sub.exact
                ? pathname === sub.href
                : pathname === sub.href || pathname.startsWith(`${sub.href}/`);
              return (
                <Link
                  key={sub.href}
                  href={sub.href}
                  aria-current={isSubActive ? "page" : undefined}
                  className={cn(
                    "inline-flex items-center min-h-11 sm:min-h-8 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap",
                    isSubActive
                      ? "bg-background text-foreground border border-border/80 font-semibold"
                      : "text-muted-foreground hover:text-foreground hover:bg-muted/60"
                  )}
                >
                  {sub.name}
                </Link>
              );
            })}
          </nav>
        </div>
      )}
    </div>
  );
}
