"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { Building2, Handshake, Landmark } from "lucide-react";

const TABS = [
  {
    href: "/dashboard/finance/payees",
    label: "Directorio de beneficiarios",
    icon: Handshake,
  },
  {
    href: "/dashboard/finance/supplier-bank-accounts",
    label: "Cuentas de proveedores",
    icon: Building2,
  },
  {
    href: "/dashboard/finance/payee-bank-accounts",
    label: "Cuentas de beneficiarios",
    icon: Landmark,
  },
] as const;

export function CounterpartiesNavTabs() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Vistas de proveedores y beneficiarios"
      className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-border"
    >
      {TABS.map((tab) => {
        const active = pathname === tab.href || pathname.startsWith(`${tab.href}/`);
        const Icon = tab.icon;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-t-md border-b-2 transition-colors whitespace-nowrap",
              active
                ? "border-primary text-primary font-semibold bg-primary/5"
                : "border-transparent text-muted-foreground hover:text-foreground hover:bg-muted/40"
            )}
          >
            <Icon className="w-3.5 h-3.5" />
            <span>{tab.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
