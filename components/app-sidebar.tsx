"use client"

import * as React from "react"
import {
  Building2,
  Users,
  Layout,
  ShieldCheck,
  Package,
  TrendingUp,
  Wrench,
  BarChart3,
  FileText,
  Coins,
  Wallet,
  Receipt,
  Calendar,
  Settings2,
  Flame,
  Crown,
  Shield,
  Landmark,
  PiggyBank,
  Gauge,
  AlertTriangle,
  Clock,
} from "lucide-react"

import { NavMain } from "@/components/nav-main"
import { filterSidebarSections } from "@/lib/ui/sidebar-visibility"
import type { UserRole } from "@/lib/rbac/permissions"

import { NavUser } from "@/components/nav-user"
import { NavCompany } from "@/components/nav-company"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarRail,
} from "@/components/ui/sidebar"

export const APP_SIDEBAR_NAV = [
  {
    // Antes "Tablero": es el primer contacto del dueño con el sistema, así
    // que aquí vive todo lo que compara sucursales o junta excepciones de
    // varias áreas — no un módulo de dominio más. Ver tasks/plan.md ("Consejo
    // del Grupo"). El resto de secciones (Inventario, Personal...) son para
    // "operar" un dominio, no para el primer vistazo del grupo.
    title: "Comando de Red",
    url: "/dashboard",
    icon: Crown,
    items: [
      {
        title: "En Vivo",
        url: "/dashboard",
        icon: Clock,
      },
      {
        title: "Excepciones & Riesgos",
        url: "/dashboard/exceptions",
        icon: AlertTriangle,
      },
      {
        title: "Liga de Sucursales",
        url: "/dashboard/branches",
        icon: BarChart3,
      },
      {
        title: "Dirección & P&L",
        url: "/dashboard/executive",
        icon: TrendingUp,
      },
    ],
  },
  {
    title: "Flujos de Trabajo",
    url: "/dashboard/workflows",
    icon: Layout,
    items: [
      {
        title: "Dashboard",
        url: "/dashboard/workflows",
      },
      {
        title: "Operación de Turno",
        url: "/dashboard/operations",
      },
      {
        title: "Mis Tareas",
        url: "/dashboard/my-tasks",
      },
      {
        title: "Ejecución Rápida",
        url: "/dashboard/execute",
      },
      {
        title: "Constructor",
        url: "/dashboard/builder",
      },
      {
        title: "Plantillas",
        url: "/dashboard/builder/templates",
      },
      {
        title: "Historial",
        url: "/dashboard/workflows/history",
      },
      {
        title: "Incidentes",
        url: "/dashboard/incidents",
      },
      {
        title: "Evidencias",
        url: "/dashboard/evidence",
      },
    ],
  },
  {
    title: "Inventario",
    url: "/dashboard/inventory",
    collapseGroups: true,
    icon: Package,
    items: [
      {
        title: "Panel de Inventario",
        url: "/dashboard/inventory",
      },
      {
        title: "Catálogo de Productos",
        url: "/dashboard/inventory/products",
      },
      { groupLabel: "Operar" },
      {
        title: "Recepción",
        url: "/dashboard/inventory/receiving",
      },
      {
        title: "Conteo de Inventario",
        url: "/dashboard/inventory/stock-count",
      },
      {
        title: "Mermas",
        url: "/dashboard/inventory/waste",
      },
      {
        title: "Transferencias",
        url: "/dashboard/inventory/transfers",
      },
      {
        title: "Producción",
        url: "/dashboard/inventory/production",
      },
      { groupLabel: "Comprar" },
      {
        title: "Órdenes de Compra",
        url: "/dashboard/inventory/purchase-orders",
      },
      {
        title: "Órdenes Sugeridas",
        url: "/dashboard/inventory/suggested-orders",
      },
      {
        title: "Proveedores",
        url: "/dashboard/inventory/suppliers",
      },
      {
        title: "Facturas (XML)",
        url: "/dashboard/inventory/invoices",
      },
      {
        title: "Reclamos",
        url: "/dashboard/inventory/claims",
      },
      { groupLabel: "Analizar" },
      {
        title: "Alertas de Stock",
        url: "/dashboard/inventory/alerts",
      },
      {
        title: "Vencimientos",
        url: "/dashboard/inventory/expirations",
      },
      // Vista operativa FEFO: stock por lote ordenado por vencimiento
      // (/api/inventory/batches reutilizado; Task abierta del plan loteprod).
      {
        title: "Lotes",
        url: "/dashboard/inventory/lotes",
      },
      {
        title: "Movimientos",
        url: "/dashboard/inventory/movements",
      },
      {
        title: "Auditoría",
        url: "/dashboard/inventory/audit",
      },
      {
        title: "Reportes",
        url: "/dashboard/inventory/reports",
      },
      {
        title: "Dashboard Ejecutivo",
        url: "/dashboard/inventory/reports/executive",
      },
      {
        title: "Ingeniería de Menú",
        url: "/dashboard/inventory/menu-engineering",
      },
      {
        title: "Costeo",
        url: "/dashboard/inventory/costing",
      },
      {
        title: "Pulso Intelligence",
        url: "/dashboard/inventory/intelligence",
      },
      { groupLabel: "Configurar" },
      {
        title: "Recetas y Costeo",
        url: "/dashboard/inventory/recipes",
      },
      {
        title: "Ubicaciones",
        url: "/dashboard/inventory/locations",
      },
    ],
  },
  {
    title: "Equipos",
    url: "/dashboard/equipment",
    icon: Wrench,
    items: [
      {
        title: "Dashboard",
        url: "/dashboard/equipment",
      },
      {
        title: "Catálogo",
        url: "/dashboard/equipment/catalog",
      },
      {
        title: "Mantenimientos",
        url: "/dashboard/equipment/maintenance",
      },
      {
        title: "Servicios Normativos",
        url: "/dashboard/compliance/services",
      },
      // Las OS nacen aquí (desde Servicios Normativos) y su control gerencial
      // vive en Finanzas › Control Interno — sin sección "Control" suelta.
      {
        title: "Órdenes de Servicio",
        url: "/dashboard/equipment/compliance/service-orders",
      },
      {
        title: "Proveedores",
        url: "/dashboard/equipment/providers",
      },
    ],
  },
  {
    title: "Cumplimiento",
    url: "/dashboard/compliance",
    icon: ShieldCheck,
    items: [
      {
        title: "Dashboard",
        url: "/dashboard/compliance",
      },
      {
        title: "Auditoría",
        url: "/dashboard/audit",
      },
      {
        title: "Protección Civil",
        url: "/dashboard/civil-protection",
        icon: Flame,
      },
      {
        title: "Servicios Normativos",
        url: "/dashboard/compliance/services",
        icon: ShieldCheck,
      },
      {
        title: "Reportes",
        url: "/dashboard/reports",
      },
      {
        title: "Constructor de Reportes",
        url: "/dashboard/reports/custom",
        icon: FileText,
      },
      {
        title: "Verificaciones IA",
        url: "/dashboard/ai-verifications",
      },
      { groupLabel: "Registros" },
      {
        title: "IMSS",
        url: "/dashboard/compliance/imss",
      },
      {
        title: "SAT",
        url: "/dashboard/compliance/sat",
      },
      {
        title: "Expediente",
        url: "/dashboard/compliance/expediente",
      },
      {
        title: "Horarios",
        url: "/dashboard/compliance/schedules",
      },
      {
        title: "Nómina",
        url: "/dashboard/compliance/payroll",
      },
    ],
  },
  {
    title: "Personal",
    url: "/dashboard/labor",
    icon: Users,
    items: [
      {
        title: "Dashboard",
        url: "/dashboard/labor",
      },
      {
        title: "Directorio",
        url: "/dashboard/employees",
      },
      {
        title: "Asistencia",
        url: "/dashboard/labor/attendance",
      },
      {
        title: "Turnos",
        url: "/dashboard/labor/shifts",
      },
      {
        title: "Cambios de Turno",
        url: "/dashboard/labor/shift-changes",
      },
      {
        title: "Distribución de Propinas",
        url: "/dashboard/labor/propinas",
        icon: Coins,
      },
      {
        title: "Horas Extras",
        url: "/dashboard/labor/overtime",
      },
      {
        title: "Aprobaciones",
        url: "/dashboard/labor/approvals",
      },
      {
        title: "Breaks",
        url: "/dashboard/labor/breaks",
      },
      {
        title: "Vacaciones",
        url: "/dashboard/labor/vacations",
      },
      {
        title: "Permisos y Ausencias",
        url: "/dashboard/labor/leave",
      },
      {
        title: "Días Festivos",
        url: "/dashboard/labor/holidays",
      },
      {
        title: "Expediente Digital",
        url: "/dashboard/labor/documents",
      },
      {
        title: "Violaciones LFT",
        url: "/dashboard/labor/violations",
      },
      {
        title: "Nómina y CFDI",
        url: "/dashboard/labor/payroll",
      },
    ],
  },
  {
    title: "Desempeño",
    url: "/dashboard/performance",
    icon: TrendingUp,
    items: [
      {
        title: "Dashboard",
        url: "/dashboard/performance",
      },
      {
        title: "Evaluaciones",
        url: "/dashboard/performance/reviews",
      },
      {
        title: "Objetivos",
        url: "/dashboard/performance/goals",
      },
    ],
  },
  {
    title: "Finanzas",
    url: "/dashboard/finance",
    icon: Coins,
    items: [
      {
        title: "Hoy (Pendientes)",
        url: "/dashboard/finance",
        icon: Clock,
      },
      {
        title: "Gastos",
        url: "/dashboard/finance/expenses",
        icon: Receipt,
      },
      {
        title: "Pagos y Cuentas",
        url: "/dashboard/finance/payables",
        icon: FileText,
      },
      {
        title: "Caja y Cobros",
        url: "/dashboard/finance/cash-flow",
        icon: Calendar,
      },
      {
        title: "Resultados (P&L)",
        url: "/dashboard/finance/results",
        icon: BarChart3,
      },
      {
        title: "Cierre y Control",
        url: "/dashboard/finance/control-interno",
        icon: Shield,
      },
      { groupLabel: "Operación y Cuentas" },
      {
        title: "Caja Chica",
        url: "/dashboard/finance/petty-cash",
        icon: Wallet,
      },
      {
        title: "Tesorería y Corridas",
        url: "/dashboard/finance/treasury",
        icon: Landmark,
      },
      {
        title: "Cortes de Ventas",
        url: "/dashboard/sales",
        icon: Coins,
      },
      {
        title: "Presupuestos",
        url: "/dashboard/budgets",
        icon: PiggyBank,
      },
    ],
  },
  {
    title: "Organización",
    url: "/dashboard/company",
    icon: Building2,
    items: [
      {
        title: "Sucursales",
        url: "/dashboard/company/branches",
      },
      {
        title: "Modelo Operativo",
        url: "/dashboard/company/operating-config",
        icon: Settings2,
      },
      {
        title: "Playbooks del Grupo",
        url: "/dashboard/company/playbooks",
      },
      {
        title: "Plan y Capacidades",
        url: "/dashboard/company/subscription",
      },
      {
        title: "Equipo",
        url: "/dashboard/team",
      },
      {
        title: "WhatsApp Bot",
        url: "/dashboard/company/whatsapp",
      },
      {
        title: "Comunicaciones",
        url: "/dashboard/company/communications",
      },
    ],
  },
]

export interface AppSidebarProps extends React.ComponentProps<typeof Sidebar> {
  user: {
    name: string;
    email: string;
    avatar: string;
    role?: UserRole;
    branchId?: string;
    functionalProfile?: string | null;
  },
  company: {
    name: string;
    plan: string;
  },
  branches: {
    id: string;
    name: string;
  }[],
  currentBranchId?: string;
}

export function AppSidebar({ user, company, branches, currentBranchId, ...props }: AppSidebarProps) {
  // Filter navigation sections and items strictly from ROUTE_PERMISSIONS
  const userRole: UserRole = user.role || 'EMPLEADO';
  const filteredNavMain = filterSidebarSections(userRole, APP_SIDEBAR_NAV, user.functionalProfile);

  return (
    <Sidebar collapsible="icon" {...props}>
      <SidebarHeader>
        <NavCompany
          company={company}
          branches={branches}
          currentBranchId={currentBranchId}
          userRole={user.role}
          userBranchId={user.branchId}
        />
      </SidebarHeader>
      <SidebarContent>
        <NavMain items={filteredNavMain as any} />
      </SidebarContent>
      <SidebarFooter>
        <NavUser user={user} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
