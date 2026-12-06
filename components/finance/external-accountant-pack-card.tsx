"use client";

import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Briefcase, FileText, BarChart3, Landmark, Users, Settings } from "lucide-react";

const DELIVERABLES = [
  {
    href: "/dashboard/finance/fiscal",
    label: "Buzón CFDI y Validación SAT",
    detail: "Facturas emitidas/recibidas y timbrado de nómina.",
    icon: FileText,
  },
  {
    href: "/dashboard/finance/results",
    label: "P&L Operativo (Export CSV)",
    detail: "Ventas netas, food cost, merma, nómina y gastos por sucursal.",
    icon: BarChart3,
  },
  {
    href: "/dashboard/finance/bank-reconciliation",
    label: "Conciliación Bancaria",
    detail: "Movimientos bancarios cruzados contra corridas de pago y TPV.",
    icon: Landmark,
  },
  {
    href: "/dashboard/compliance/payroll",
    label: "Export de Nómina e IMSS",
    detail: "Resúmenes de nómina, incidencias y obligaciones patronales.",
    icon: Users,
  },
] as const;

export function ExternalAccountantPackCard() {
  return (
    <Card className="border-border">
      <CardHeader className="pb-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <CardTitle className="text-sm font-bold flex items-center gap-2">
            <Briefcase className="w-4 h-4 text-primary" />
            Paquete Mensual para Despacho Contable Externo
          </CardTitle>
          <CardDescription className="text-xs mt-0.5">
            Accesos directos a los insumos que tu contador necesita cada cierre mensual sin requerir contabilidad interna en Pulso.
          </CardDescription>
        </div>
        <Button variant="ghost" size="sm" asChild className="h-8 text-xs text-muted-foreground gap-1.5 self-start sm:self-auto">
          <Link href="/dashboard/finance/settings/accounting">
            <Settings className="w-3.5 h-3.5" /> Activar contabilidad interna (opcional)
          </Link>
        </Button>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {DELIVERABLES.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className="group rounded-md border border-border bg-card p-3 hover:border-primary/40 hover:bg-muted/30 transition-colors flex flex-col gap-1"
              >
                <span className="text-xs font-semibold text-foreground group-hover:text-primary flex items-center gap-1.5">
                  <Icon className="w-3.5 h-3.5 text-primary shrink-0" />
                  {item.label}
                </span>
                <span className="text-[11px] text-muted-foreground leading-snug">
                  {item.detail}
                </span>
              </Link>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
