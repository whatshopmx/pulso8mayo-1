import type { AccountCashFlowRole } from "../account-service";

export const HORECA_MX_NIF_TEMPLATE_ID = "horeca_mx_nif_v1" as const;

export interface TemplateAccountDef {
  code: string;
  name: string;
  kind: "ASSET" | "LIABILITY" | "EQUITY" | "INCOME" | "EXPENSE";
  normalBalance: "DEBIT" | "CREDIT";
  satGroupCode: string;
  cashFlowRole: AccountCashFlowRole;
  parentCode: string | null;
  postable: boolean;
}

export interface TemplateRuleEntryDef {
  role: string;
  accountCode: string;
  required: boolean;
}

export interface TemplateRuleDef {
  code: string;
  name: string;
  eventType: string;
  notes: string;
  entries: TemplateRuleEntryDef[];
}

export interface AccountingTemplateDefinition {
  id: string;
  name: string;
  version: string;
  description: string;
  accounts: readonly TemplateAccountDef[];
  rules: readonly TemplateRuleDef[];
}

const accounts: readonly TemplateAccountDef[] = [
  // ── 100 ACTIVO ──
  { code: "101", name: "Caja", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "101", cashFlowRole: "NONE", parentCode: null, postable: false },
  { code: "101.01", name: "Caja sucursales", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "101.01", cashFlowRole: "CASH", parentCode: "101", postable: true },
  { code: "101.02", name: "Fondo fijo de caja chica", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "101.01", cashFlowRole: "CASH", parentCode: "101", postable: true },

  { code: "102", name: "Bancos", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "102", cashFlowRole: "NONE", parentCode: null, postable: false },
  { code: "102.01", name: "Bancos nacionales cuenta operativa", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "102.01", cashFlowRole: "CASH", parentCode: "102", postable: true },
  { code: "102.02", name: "Bancos nacionales cuenta dispersión nómina", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "102.01", cashFlowRole: "CASH", parentCode: "102", postable: true },
  { code: "102.03", name: "Bancos nacionales cuenta recepción TPV y apps", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "102.01", cashFlowRole: "CASH", parentCode: "102", postable: true },

  { code: "105", name: "Cuentas por cobrar y pasarelas", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "105", cashFlowRole: "NONE", parentCode: null, postable: false },
  { code: "105.01", name: "TPV y tarjetas por liquidar", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "105.01", cashFlowRole: "OPERATING", parentCode: "105", postable: true },
  { code: "105.02", name: "Plataformas delivery por liquidar (Uber/Rappi/DiDi)", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "105.01", cashFlowRole: "OPERATING", parentCode: "105", postable: true },
  { code: "105.03", name: "Otros cobros y vales por liquidar", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "105.01", cashFlowRole: "OPERATING", parentCode: "105", postable: true },
  { code: "105.04", name: "Clientes eventos y crédito", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "105.01", cashFlowRole: "OPERATING", parentCode: "105", postable: true },

  { code: "107", name: "Deudores diversos y anticipos", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "107", cashFlowRole: "NONE", parentCode: null, postable: false },
  { code: "107.01", name: "Préstamos y anticipos a colaboradores", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "107.01", cashFlowRole: "OPERATING", parentCode: "107", postable: true },

  { code: "113", name: "Impuestos a favor", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "113", cashFlowRole: "NONE", parentCode: null, postable: false },
  { code: "113.01", name: "IVA a favor", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "113.01", cashFlowRole: "OPERATING", parentCode: "113", postable: true },

  { code: "115", name: "Inventarios", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "115", cashFlowRole: "NONE", parentCode: null, postable: false },
  { code: "115.01", name: "Inventario de alimentos y perecederos", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "115.01", cashFlowRole: "OPERATING", parentCode: "115", postable: true },
  { code: "115.02", name: "Inventario de bebidas y licores", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "115.01", cashFlowRole: "OPERATING", parentCode: "115", postable: true },
  { code: "115.03", name: "Inventario de empaques y desechables", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "115.01", cashFlowRole: "OPERATING", parentCode: "115", postable: true },
  { code: "115.04", name: "Inventario en tránsito (CEDIS / traspasos)", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "115.06", cashFlowRole: "OPERATING", parentCode: "115", postable: true },

  { code: "118", name: "Impuestos acreditables pagados", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "118", cashFlowRole: "NONE", parentCode: null, postable: false },
  { code: "118.01", name: "IVA acreditable pagado", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "118.01", cashFlowRole: "OPERATING", parentCode: "118", postable: true },
  { code: "118.03", name: "IEPS acreditable pagado", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "118.03", cashFlowRole: "OPERATING", parentCode: "118", postable: true },

  { code: "119", name: "Impuestos acreditables por pagar", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "119", cashFlowRole: "NONE", parentCode: null, postable: false },
  { code: "119.01", name: "IVA por acreditar", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "119.01", cashFlowRole: "OPERATING", parentCode: "119", postable: true },
  { code: "119.03", name: "IEPS por acreditar", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "119.03", cashFlowRole: "OPERATING", parentCode: "119", postable: true },

  { code: "155", name: "Activo fijo, equipo y adaptaciones", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "155", cashFlowRole: "NONE", parentCode: null, postable: false },
  { code: "155.01", name: "Mobiliario y equipo de comedor", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "155.01", cashFlowRole: "INVESTING", parentCode: "155", postable: true },
  { code: "156.01", name: "Equipo de cocina y refrigeración", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "153.01", cashFlowRole: "INVESTING", parentCode: "155", postable: true },
  { code: "156.02", name: "Equipo de cómputo y punto de venta (POS)", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "156.01", cashFlowRole: "INVESTING", parentCode: "155", postable: true },
  { code: "158.01", name: "Adaptaciones y mejoras a locales arrendados", kind: "ASSET", normalBalance: "DEBIT", satGroupCode: "158.01", cashFlowRole: "INVESTING", parentCode: "155", postable: true },

  { code: "171", name: "Depreciación y amortización acumulada", kind: "ASSET", normalBalance: "CREDIT", satGroupCode: "171", cashFlowRole: "NONE", parentCode: null, postable: false },
  { code: "171.01", name: "Depreciación acumulada mobiliario y equipo", kind: "ASSET", normalBalance: "CREDIT", satGroupCode: "171.04", cashFlowRole: "NONE", parentCode: "171", postable: true },
  { code: "171.02", name: "Depreciación acumulada equipo de cocina", kind: "ASSET", normalBalance: "CREDIT", satGroupCode: "171.02", cashFlowRole: "NONE", parentCode: "171", postable: true },
  { code: "171.03", name: "Depreciación acumulada equipo de cómputo y POS", kind: "ASSET", normalBalance: "CREDIT", satGroupCode: "171.05", cashFlowRole: "NONE", parentCode: "171", postable: true },
  { code: "171.04", name: "Amortización acumulada mejoras a locales", kind: "ASSET", normalBalance: "CREDIT", satGroupCode: "171.08", cashFlowRole: "NONE", parentCode: "171", postable: true },

  // ── 200 PASIVO ──
  { code: "201", name: "Proveedores y acreedores", kind: "LIABILITY", normalBalance: "CREDIT", satGroupCode: "201", cashFlowRole: "NONE", parentCode: null, postable: false },
  { code: "201.01", name: "Proveedores nacionales insumos y servicios", kind: "LIABILITY", normalBalance: "CREDIT", satGroupCode: "201.01", cashFlowRole: "OPERATING", parentCode: "201", postable: true },
  { code: "201.02", name: "Facturas por recibir (recepciones sin CFDI)", kind: "LIABILITY", normalBalance: "CREDIT", satGroupCode: "201.01", cashFlowRole: "OPERATING", parentCode: "201", postable: true },
  { code: "201.03", name: "Acreedores diversos", kind: "LIABILITY", normalBalance: "CREDIT", satGroupCode: "205.01", cashFlowRole: "OPERATING", parentCode: "201", postable: true },

  { code: "208", name: "Impuestos trasladados cobrados", kind: "LIABILITY", normalBalance: "CREDIT", satGroupCode: "208", cashFlowRole: "NONE", parentCode: null, postable: false },
  { code: "208.01", name: "IVA trasladado cobrado", kind: "LIABILITY", normalBalance: "CREDIT", satGroupCode: "208.01", cashFlowRole: "OPERATING", parentCode: "208", postable: true },
  { code: "208.02", name: "IEPS trasladado cobrado / por pagar", kind: "LIABILITY", normalBalance: "CREDIT", satGroupCode: "208.02", cashFlowRole: "OPERATING", parentCode: "208", postable: true },

  { code: "209", name: "Impuestos trasladados no cobrados", kind: "LIABILITY", normalBalance: "CREDIT", satGroupCode: "209", cashFlowRole: "NONE", parentCode: null, postable: false },
  { code: "209.01", name: "IVA trasladado no cobrado", kind: "LIABILITY", normalBalance: "CREDIT", satGroupCode: "209.01", cashFlowRole: "OPERATING", parentCode: "209", postable: true },

  { code: "210", name: "Nómina y prestaciones por pagar", kind: "LIABILITY", normalBalance: "CREDIT", satGroupCode: "210", cashFlowRole: "NONE", parentCode: null, postable: false },
  { code: "210.01", name: "Nómina por pagar", kind: "LIABILITY", normalBalance: "CREDIT", satGroupCode: "210.01", cashFlowRole: "OPERATING", parentCode: "210", postable: true },
  { code: "210.02", name: "Propinas por pagar a colaboradores", kind: "LIABILITY", normalBalance: "CREDIT", satGroupCode: "205.02", cashFlowRole: "OPERATING", parentCode: "210", postable: true },
  { code: "210.03", name: "Provisión de aguinaldo y vacaciones", kind: "LIABILITY", normalBalance: "CREDIT", satGroupCode: "210.03", cashFlowRole: "OPERATING", parentCode: "210", postable: true },

  { code: "211", name: "Seguridad social e ISN por pagar", kind: "LIABILITY", normalBalance: "CREDIT", satGroupCode: "211", cashFlowRole: "NONE", parentCode: null, postable: false },
  { code: "211.01", name: "IMSS por pagar (cuotas obrero-patronales)", kind: "LIABILITY", normalBalance: "CREDIT", satGroupCode: "211.01", cashFlowRole: "OPERATING", parentCode: "211", postable: true },
  { code: "211.02", name: "RCV e INFONAVIT por pagar", kind: "LIABILITY", normalBalance: "CREDIT", satGroupCode: "211.02", cashFlowRole: "OPERATING", parentCode: "211", postable: true },
  { code: "211.03", name: "Impuesto sobre nómina estatal (ISN) por pagar", kind: "LIABILITY", normalBalance: "CREDIT", satGroupCode: "213.07", cashFlowRole: "OPERATING", parentCode: "211", postable: true },

  { code: "216", name: "Impuestos retenidos por enterar", kind: "LIABILITY", normalBalance: "CREDIT", satGroupCode: "216", cashFlowRole: "NONE", parentCode: null, postable: false },
  { code: "216.01", name: "ISR retenido por sueldos y salarios", kind: "LIABILITY", normalBalance: "CREDIT", satGroupCode: "216.01", cashFlowRole: "OPERATING", parentCode: "216", postable: true },
  { code: "216.02", name: "ISR retenido por arrendamiento", kind: "LIABILITY", normalBalance: "CREDIT", satGroupCode: "216.03", cashFlowRole: "OPERATING", parentCode: "216", postable: true },
  { code: "216.03", name: "ISR retenido por honorarios y RESICO", kind: "LIABILITY", normalBalance: "CREDIT", satGroupCode: "216.04", cashFlowRole: "OPERATING", parentCode: "216", postable: true },
  { code: "216.04", name: "IVA retenido por pagar", kind: "LIABILITY", normalBalance: "CREDIT", satGroupCode: "216.10", cashFlowRole: "OPERATING", parentCode: "216", postable: true },
  { code: "216.05", name: "Retenciones INFONAVIT y otras deducciones de nómina", kind: "LIABILITY", normalBalance: "CREDIT", satGroupCode: "216.11", cashFlowRole: "OPERATING", parentCode: "216", postable: true },

  { code: "252", name: "Pasivo financiero", kind: "LIABILITY", normalBalance: "CREDIT", satGroupCode: "252", cashFlowRole: "NONE", parentCode: null, postable: false },
  { code: "252.01", name: "Préstamos bancarios y créditos", kind: "LIABILITY", normalBalance: "CREDIT", satGroupCode: "252.01", cashFlowRole: "FINANCING", parentCode: "252", postable: true },

  // ── 300 CAPITAL CONTABLE ──
  { code: "301", name: "Capital social", kind: "EQUITY", normalBalance: "CREDIT", satGroupCode: "301", cashFlowRole: "NONE", parentCode: null, postable: false },
  { code: "301.01", name: "Capital social fijo", kind: "EQUITY", normalBalance: "CREDIT", satGroupCode: "301.01", cashFlowRole: "FINANCING", parentCode: "301", postable: true },
  { code: "301.02", name: "Aportaciones para futuros aumentos de capital", kind: "EQUITY", normalBalance: "CREDIT", satGroupCode: "302.01", cashFlowRole: "FINANCING", parentCode: "301", postable: true },

  { code: "304", name: "Resultados acumulados", kind: "EQUITY", normalBalance: "CREDIT", satGroupCode: "304", cashFlowRole: "NONE", parentCode: null, postable: false },
  { code: "304.01", name: "Resultados de ejercicios anteriores", kind: "EQUITY", normalBalance: "CREDIT", satGroupCode: "304.01", cashFlowRole: "NONE", parentCode: "304", postable: true },
  { code: "305.01", name: "Resultado del ejercicio", kind: "EQUITY", normalBalance: "CREDIT", satGroupCode: "305.01", cashFlowRole: "NONE", parentCode: "304", postable: true },

  // ── 400 INGRESOS ──
  { code: "401", name: "Ingresos por ventas", kind: "INCOME", normalBalance: "CREDIT", satGroupCode: "401", cashFlowRole: "NONE", parentCode: null, postable: false },
  { code: "401.01", name: "Ventas alimentos tasa 16%", kind: "INCOME", normalBalance: "CREDIT", satGroupCode: "401.01", cashFlowRole: "OPERATING", parentCode: "401", postable: true },
  { code: "401.02", name: "Ventas bebidas y alcohol", kind: "INCOME", normalBalance: "CREDIT", satGroupCode: "401.01", cashFlowRole: "OPERATING", parentCode: "401", postable: true },
  { code: "401.03", name: "Ventas plataformas delivery", kind: "INCOME", normalBalance: "CREDIT", satGroupCode: "401.01", cashFlowRole: "OPERATING", parentCode: "401", postable: true },
  { code: "401.04", name: "Ventas tasa 0%", kind: "INCOME", normalBalance: "CREDIT", satGroupCode: "401.04", cashFlowRole: "OPERATING", parentCode: "401", postable: true },
  { code: "401.05", name: "Ventas exentas de IVA", kind: "INCOME", normalBalance: "CREDIT", satGroupCode: "401.07", cashFlowRole: "OPERATING", parentCode: "401", postable: true },
  { code: "401.06", name: "Ventas eventos y catering", kind: "INCOME", normalBalance: "CREDIT", satGroupCode: "401.01", cashFlowRole: "OPERATING", parentCode: "401", postable: true },

  // ── 500 COSTO DE VENTAS ──
  { code: "501", name: "Costo de ventas y mermas", kind: "EXPENSE", normalBalance: "DEBIT", satGroupCode: "501", cashFlowRole: "NONE", parentCode: null, postable: false },
  { code: "501.01", name: "Costo de ventas alimentos y bebidas (COGS)", kind: "EXPENSE", normalBalance: "DEBIT", satGroupCode: "501.01", cashFlowRole: "OPERATING", parentCode: "501", postable: true },
  { code: "501.02", name: "Mermas y desperdicios de inventario", kind: "EXPENSE", normalBalance: "DEBIT", satGroupCode: "501.08", cashFlowRole: "OPERATING", parentCode: "501", postable: true },
  { code: "501.03", name: "Variaciones de precio en compras", kind: "EXPENSE", normalBalance: "DEBIT", satGroupCode: "501.08", cashFlowRole: "OPERATING", parentCode: "501", postable: true },
  { code: "501.04", name: "Empaques y desechables de servicio", kind: "EXPENSE", normalBalance: "DEBIT", satGroupCode: "501.08", cashFlowRole: "OPERATING", parentCode: "501", postable: true },

  // ── 600 GASTOS DE OPERACIÓN ──
  { code: "601", name: "Gastos de personal y cargas sociales", kind: "EXPENSE", normalBalance: "DEBIT", satGroupCode: "601", cashFlowRole: "NONE", parentCode: null, postable: false },
  { code: "601.01", name: "Sueldos y salarios", kind: "EXPENSE", normalBalance: "DEBIT", satGroupCode: "601.01", cashFlowRole: "OPERATING", parentCode: "601", postable: true },
  { code: "601.02", name: "Tiempo extra, festivos y aguinaldo", kind: "EXPENSE", normalBalance: "DEBIT", satGroupCode: "601.02", cashFlowRole: "OPERATING", parentCode: "601", postable: true },
  { code: "601.03", name: "Cargas sociales patronales IMSS y RCV", kind: "EXPENSE", normalBalance: "DEBIT", satGroupCode: "601.26", cashFlowRole: "OPERATING", parentCode: "601", postable: true },
  { code: "601.04", name: "Aportaciones patronales INFONAVIT 5%", kind: "EXPENSE", normalBalance: "DEBIT", satGroupCode: "601.27", cashFlowRole: "OPERATING", parentCode: "601", postable: true },
  { code: "601.05", name: "Impuesto sobre nómina estatal (ISN)", kind: "EXPENSE", normalBalance: "DEBIT", satGroupCode: "601.29", cashFlowRole: "OPERATING", parentCode: "601", postable: true },

  { code: "602", name: "Gastos operativos de sucursal y corporativo", kind: "EXPENSE", normalBalance: "DEBIT", satGroupCode: "602", cashFlowRole: "NONE", parentCode: null, postable: false },
  { code: "602.01", name: "Renta de locales y mantenimiento de plaza", kind: "EXPENSE", normalBalance: "DEBIT", satGroupCode: "601.45", cashFlowRole: "OPERATING", parentCode: "602", postable: true },
  { code: "602.02", name: "Energía eléctrica (CFE)", kind: "EXPENSE", normalBalance: "DEBIT", satGroupCode: "601.52", cashFlowRole: "OPERATING", parentCode: "602", postable: true },
  { code: "602.03", name: "Gas LP / Natural y agua", kind: "EXPENSE", normalBalance: "DEBIT", satGroupCode: "601.52", cashFlowRole: "OPERATING", parentCode: "602", postable: true },
  { code: "602.04", name: "Mantenimiento preventivo y correctivo (OS)", kind: "EXPENSE", normalBalance: "DEBIT", satGroupCode: "601.56", cashFlowRole: "OPERATING", parentCode: "602", postable: true },
  { code: "602.05", name: "Limpieza, fumigación y cumplimiento sanitario", kind: "EXPENSE", normalBalance: "DEBIT", satGroupCode: "601.56", cashFlowRole: "OPERATING", parentCode: "602", postable: true },
  { code: "602.06", name: "Comisiones bancarias, TPV y plataformas delivery", kind: "EXPENSE", normalBalance: "DEBIT", satGroupCode: "601.58", cashFlowRole: "OPERATING", parentCode: "602", postable: true },
  { code: "602.07", name: "Honorarios profesionales y servicios externos", kind: "EXPENSE", normalBalance: "DEBIT", satGroupCode: "601.34", cashFlowRole: "OPERATING", parentCode: "602", postable: true },
  { code: "602.08", name: "Telefonía, internet y software POS", kind: "EXPENSE", normalBalance: "DEBIT", satGroupCode: "601.50", cashFlowRole: "OPERATING", parentCode: "602", postable: true },
  { code: "602.09", name: "Publicidad, promociones y marketing", kind: "EXPENSE", normalBalance: "DEBIT", satGroupCode: "601.61", cashFlowRole: "OPERATING", parentCode: "602", postable: true },
  { code: "602.10", name: "Gastos menores y caja chica", kind: "EXPENSE", normalBalance: "DEBIT", satGroupCode: "601.84", cashFlowRole: "OPERATING", parentCode: "602", postable: true },
  { code: "602.11", name: "IEPS no acreditable en compras y gastos", kind: "EXPENSE", normalBalance: "DEBIT", satGroupCode: "601.58", cashFlowRole: "OPERATING", parentCode: "602", postable: true },

  { code: "613", name: "Depreciaciones y amortizaciones", kind: "EXPENSE", normalBalance: "DEBIT", satGroupCode: "613", cashFlowRole: "NONE", parentCode: null, postable: false },
  { code: "613.01", name: "Depreciación de equipo de cocina, mobiliario y POS", kind: "EXPENSE", normalBalance: "DEBIT", satGroupCode: "613.01", cashFlowRole: "NONE", parentCode: "613", postable: true },
  { code: "613.02", name: "Amortización de mejoras a locales arrendados", kind: "EXPENSE", normalBalance: "DEBIT", satGroupCode: "614.01", cashFlowRole: "NONE", parentCode: "613", postable: true },

  { code: "701", name: "Gastos financieros", kind: "EXPENSE", normalBalance: "DEBIT", satGroupCode: "701", cashFlowRole: "NONE", parentCode: null, postable: false },
  { code: "701.01", name: "Intereses y comisiones financieras", kind: "EXPENSE", normalBalance: "DEBIT", satGroupCode: "701.04", cashFlowRole: "FINANCING", parentCode: "701", postable: true },
];

const rules: readonly TemplateRuleDef[] = [
  {
    code: "MX_EXPENSE_RECOGNIZED",
    name: "Reconocer un gasto aprobado",
    eventType: "EXPENSE_RECOGNIZED",
    notes: "Plantilla HORECA MX: gasto operativo con IVA por acreditar y retenciones opcionales.",
    entries: [
      { role: "EXPENSE", accountCode: "602.10", required: false },
      { role: "PAYABLE", accountCode: "201.01", required: true },
      { role: "RECOVERABLE_TAX", accountCode: "119.01", required: false },
      { role: "RECOVERABLE_TAX_PENDING", accountCode: "119.01", required: false },
      { role: "IEPS_EXPENSE", accountCode: "602.11", required: false },
      { role: "ISR_WITHHELD_PAYABLE", accountCode: "216.03", required: false },
      { role: "IVA_WITHHELD_PAYABLE", accountCode: "216.04", required: false },
    ],
  },
  {
    code: "MX_EXPENSE_PAYMENT",
    name: "Confirmar el pago de un gasto",
    eventType: "EXPENSE_PAYMENT",
    notes: "Plantilla HORECA MX: pago de gasto con reclasificación de IVA por acreditar a acreditable.",
    entries: [
      { role: "PAYABLE", accountCode: "201.01", required: true },
      { role: "PAYMENT_SOURCE", accountCode: "102.01", required: false },
      { role: "RECOVERABLE_TAX_PENDING", accountCode: "119.01", required: false },
      { role: "RECOVERABLE_TAX_PAID", accountCode: "118.01", required: false },
    ],
  },
  {
    code: "MX_SALE_RECOGNIZED",
    name: "Registrar una venta del corte",
    eventType: "SALE_RECOGNIZED",
    notes: "Plantilla HORECA MX: ventas efectivo/TPV/delivery con separación de IVA cobrado y no cobrado.",
    entries: [
      { role: "CASH", accountCode: "101.01", required: false },
      { role: "CARD_RECEIVABLE", accountCode: "105.01", required: false },
      { role: "PLATFORM_RECEIVABLE", accountCode: "105.02", required: false },
      { role: "OTHER_RECEIVABLE", accountCode: "105.03", required: false },
      { role: "SALES_REVENUE", accountCode: "401.01", required: true },
      { role: "SALES_REVENUE_ZERO", accountCode: "401.04", required: false },
      { role: "SALES_REVENUE_EXEMPT", accountCode: "401.05", required: false },
      { role: "SALES_TAX", accountCode: "208.01", required: false },
      { role: "SALES_TAX_COLLECTED", accountCode: "208.01", required: false },
      { role: "SALES_TAX_PENDING", accountCode: "209.01", required: false },
      { role: "IEPS_PAYABLE", accountCode: "208.02", required: false },
      { role: "TIPS_PAYABLE", accountCode: "210.02", required: false },
    ],
  },
  {
    code: "MX_SALE_REFUNDED",
    name: "Registrar una devolución vinculada",
    eventType: "SALE_REFUNDED",
    notes: "Plantilla HORECA MX: devolución vinculada con las mismas cuentas de venta.",
    entries: [
      { role: "CASH", accountCode: "101.01", required: false },
      { role: "CARD_RECEIVABLE", accountCode: "105.01", required: false },
      { role: "PLATFORM_RECEIVABLE", accountCode: "105.02", required: false },
      { role: "OTHER_RECEIVABLE", accountCode: "105.03", required: false },
      { role: "SALES_REVENUE", accountCode: "401.01", required: true },
      { role: "SALES_REVENUE_ZERO", accountCode: "401.04", required: false },
      { role: "SALES_REVENUE_EXEMPT", accountCode: "401.05", required: false },
      { role: "SALES_TAX", accountCode: "208.01", required: false },
      { role: "SALES_TAX_COLLECTED", accountCode: "208.01", required: false },
      { role: "SALES_TAX_PENDING", accountCode: "209.01", required: false },
      { role: "IEPS_PAYABLE", accountCode: "208.02", required: false },
      { role: "TIPS_PAYABLE", accountCode: "210.02", required: false },
    ],
  },
  {
    code: "MX_SETTLEMENT_RECOGNIZED",
    name: "Liquidación de terminal / plataforma",
    eventType: "SETTLEMENT_RECOGNIZED",
    notes: "Plantilla HORECA MX: depósito neto, comisión, IVA acreditable pagado y reclasificación IVA trasladado.",
    entries: [
      { role: "RECEPTION_SOURCE", accountCode: "102.03", required: true },
      { role: "CARD_RECEIVABLE", accountCode: "105.01", required: false },
      { role: "PLATFORM_RECEIVABLE", accountCode: "105.02", required: false },
      { role: "OTHER_RECEIVABLE", accountCode: "105.03", required: false },
      { role: "COMMISSION_EXPENSE", accountCode: "602.06", required: false },
      { role: "RECOVERABLE_TAX", accountCode: "118.01", required: false },
      { role: "RECOVERABLE_TAX_PAID", accountCode: "118.01", required: false },
      { role: "SALES_TAX_PENDING", accountCode: "209.01", required: false },
      { role: "SALES_TAX_COLLECTED", accountCode: "208.01", required: false },
    ],
  },
  {
    code: "MX_PURCHASE_RECEIVED",
    name: "Recepción de mercancía (por facturar)",
    eventType: "PURCHASE_RECEIVED",
    notes: "Plantilla HORECA MX: entrada a inventario A&B contra facturas por recibir.",
    entries: [
      { role: "INVENTORY", accountCode: "115.01", required: true },
      { role: "RECEIVING_PENDING", accountCode: "201.02", required: true },
    ],
  },
  {
    code: "MX_PURCHASE_INVOICED",
    name: "Factura de proveedor conciliada",
    eventType: "PURCHASE_INVOICED",
    notes: "Plantilla HORECA MX: cancela facturas por recibir con IVA por acreditar contra proveedores.",
    entries: [
      { role: "RECEIVING_PENDING", accountCode: "201.02", required: true },
      { role: "PAYABLE", accountCode: "201.01", required: true },
      { role: "RECOVERABLE_TAX", accountCode: "119.01", required: false },
      { role: "RECOVERABLE_TAX_PENDING", accountCode: "119.01", required: false },
      { role: "PURCHASE_VARIANCE", accountCode: "501.03", required: false },
    ],
  },
  {
    code: "MX_PURCHASE_CREDITED",
    name: "Nota de crédito de proveedor",
    eventType: "PURCHASE_CREDITED",
    notes: "Plantilla HORECA MX: nota de crédito contra proveedores, inventario/variación e IVA por acreditar.",
    entries: [
      { role: "PAYABLE", accountCode: "201.01", required: true },
      { role: "INVENTORY", accountCode: "115.01", required: true },
      { role: "PURCHASE_VARIANCE", accountCode: "501.03", required: false },
      { role: "RECOVERABLE_TAX", accountCode: "119.01", required: false },
      { role: "RECOVERABLE_TAX_PENDING", accountCode: "119.01", required: false },
    ],
  },
  {
    code: "MX_INVOICE_PAID",
    name: "Pago de factura de proveedor",
    eventType: "INVOICE_PAID",
    notes: "Plantilla HORECA MX: pago a proveedor con reclasificación de IVA por acreditar a acreditable.",
    entries: [
      { role: "PAYABLE", accountCode: "201.01", required: true },
      { role: "PAYMENT_SOURCE", accountCode: "102.01", required: false },
      { role: "RECOVERABLE_TAX_PENDING", accountCode: "119.01", required: false },
      { role: "RECOVERABLE_TAX_PAID", accountCode: "118.01", required: false },
    ],
  },
  {
    code: "MX_SERVICE_ORDER_RECOGNIZED",
    name: "Reconocimiento de orden de servicio (OS)",
    eventType: "SERVICE_ORDER_RECOGNIZED",
    notes: "Plantilla HORECA MX: gasto de mantenimiento OS con IVA por acreditar y retenciones opcionales.",
    entries: [
      { role: "EXPENSE", accountCode: "602.04", required: true },
      { role: "PAYABLE", accountCode: "201.01", required: true },
      { role: "RECOVERABLE_TAX", accountCode: "119.01", required: false },
      { role: "RECOVERABLE_TAX_PENDING", accountCode: "119.01", required: false },
      { role: "IEPS_EXPENSE", accountCode: "602.11", required: false },
      { role: "ISR_WITHHELD_PAYABLE", accountCode: "216.03", required: false },
      { role: "IVA_WITHHELD_PAYABLE", accountCode: "216.04", required: false },
    ],
  },
  {
    code: "MX_SERVICE_ORDER_PAID",
    name: "Pago de orden de servicio (OS)",
    eventType: "SERVICE_ORDER_PAID",
    notes: "Plantilla HORECA MX: liquidación de OS con reclasificación de IVA a acreditable pagado.",
    entries: [
      { role: "PAYABLE", accountCode: "201.01", required: true },
      { role: "PAYMENT_SOURCE", accountCode: "102.01", required: false },
      { role: "RECOVERABLE_TAX_PENDING", accountCode: "119.01", required: false },
      { role: "RECOVERABLE_TAX_PAID", accountCode: "118.01", required: false },
    ],
  },
  {
    code: "MX_PAYROLL_RECOGNIZED",
    name: "Devengo de nómina aprobada",
    eventType: "PAYROLL_RECOGNIZED",
    notes: "Plantilla HORECA MX: sueldos, propinas y desglose de retenciones ISR/IMSS/INFONAVIT.",
    entries: [
      { role: "PAYROLL_EXPENSE", accountCode: "601.01", required: true },
      { role: "PAYROLL_PAYABLE", accountCode: "210.01", required: true },
      { role: "PAYROLL_DEDUCTIONS", accountCode: "216.01", required: false },
      { role: "PAYROLL_ISR_WITHHELD", accountCode: "216.01", required: false },
      { role: "PAYROLL_IMSS_EMPLOYEE", accountCode: "211.01", required: false },
      { role: "PAYROLL_INFONAVIT_EMPLOYEE", accountCode: "216.05", required: false },
      { role: "PAYROLL_OTHER_DEDUCTIONS", accountCode: "216.05", required: false },
      { role: "TIPS_PAYABLE", accountCode: "210.02", required: false },
    ],
  },
  {
    code: "MX_PAYROLL_PAID",
    name: "Dispersión de nómina",
    eventType: "PAYROLL_PAID",
    notes: "Plantilla HORECA MX: dispersión de nómina desde banco de nómina.",
    entries: [
      { role: "PAYROLL_PAYABLE", accountCode: "210.01", required: true },
      { role: "PAYMENT_SOURCE", accountCode: "102.02", required: false },
    ],
  },
  {
    code: "MX_PAYROLL_EMPLOYER_PROVISION",
    name: "Provisión carga social patronal (SUA / ISN)",
    eventType: "PAYROLL_EMPLOYER_PROVISION",
    notes: "Plantilla HORECA MX: provisión mensual documentada de IMSS patronal, RCV, INFONAVIT 5% e ISN.",
    entries: [
      { role: "IMSS_EMPLOYER_EXPENSE", accountCode: "601.03", required: false },
      { role: "INFONAVIT_EXPENSE", accountCode: "601.04", required: false },
      { role: "ISN_EXPENSE", accountCode: "601.05", required: false },
      { role: "IMSS_PAYABLE", accountCode: "211.01", required: false },
      { role: "INFONAVIT_PAYABLE", accountCode: "211.02", required: false },
      { role: "ISN_PAYABLE", accountCode: "211.03", required: false },
    ],
  },
  {
    code: "MX_EMPLOYER_TAX_PAID",
    name: "Pago de carga patronal (SUA / ISN)",
    eventType: "EMPLOYER_TAX_PAID",
    notes: "Plantilla HORECA MX: liquidación de cuotas IMSS, RCV/INFONAVIT e ISN estatal.",
    entries: [
      { role: "IMSS_PAYABLE", accountCode: "211.01", required: false },
      { role: "INFONAVIT_PAYABLE", accountCode: "211.02", required: false },
      { role: "ISN_PAYABLE", accountCode: "211.03", required: false },
      { role: "PAYMENT_SOURCE", accountCode: "102.01", required: false },
    ],
  },
  {
    code: "MX_PETTY_CASH_EXPENSE",
    name: "Egreso de caja chica",
    eventType: "PETTY_CASH_EXPENSE",
    notes: "Plantilla HORECA MX: egreso inmediato en efectivo con IVA acreditable pagado.",
    entries: [
      { role: "EXPENSE", accountCode: "602.10", required: true },
      { role: "PETTY_CASH", accountCode: "101.02", required: true },
      { role: "RECOVERABLE_TAX", accountCode: "118.01", required: false },
      { role: "RECOVERABLE_TAX_PAID", accountCode: "118.01", required: false },
    ],
  },
  {
    code: "MX_PETTY_CASH_REPLENISHED",
    name: "Reposición de caja chica",
    eventType: "PETTY_CASH_REPLENISHED",
    notes: "Plantilla HORECA MX: reposición de fondo fijo desde banco operativo.",
    entries: [
      { role: "PETTY_CASH", accountCode: "101.02", required: true },
      { role: "PAYMENT_SOURCE", accountCode: "102.01", required: false },
    ],
  },
  {
    code: "MX_INVENTORY_USED",
    name: "Consumo de inventario (Costo de ventas)",
    eventType: "INVENTORY_USED",
    notes: "Plantilla HORECA MX: consumo operativo a costo de ventas A&B.",
    entries: [
      { role: "COGS", accountCode: "501.01", required: true },
      { role: "INVENTORY", accountCode: "115.01", required: true },
    ],
  },
  {
    code: "MX_INVENTORY_WASTED",
    name: "Merma de inventario",
    eventType: "INVENTORY_WASTED",
    notes: "Plantilla HORECA MX: merma documentada contra inventario A&B.",
    entries: [
      { role: "WASTE", accountCode: "501.02", required: true },
      { role: "INVENTORY", accountCode: "115.01", required: true },
    ],
  },
];

export const HORECA_MX_NIF_TEMPLATE: AccountingTemplateDefinition = {
  id: HORECA_MX_NIF_TEMPLATE_ID,
  name: "Plantilla HORECA México (NIF + SAT Anexo 24)",
  version: "1.0.0",
  description:
    "Catálogo base para grupos restauranteros mexicanos (3–15 sucursales) con códigos agrupadores SAT Anexo 24, clasificación explícita de flujo de efectivo y las 17 reglas contables operativas.",
  accounts,
  rules,
};

export function getAccountingTemplate(templateId: string): AccountingTemplateDefinition | null {
  if (templateId === HORECA_MX_NIF_TEMPLATE_ID) return HORECA_MX_NIF_TEMPLATE;
  return null;
}
