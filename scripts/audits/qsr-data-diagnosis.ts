import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { config } from 'dotenv';
import pg from 'pg';

/**
 * QSR-06 — diagnóstico histórico de sólo lectura.
 *
 * Tres defectos dejan rastros persistidos que no siempre permiten reconstruir
 * el dato original. Este script los clasifica sin escribir nada:
 *
 *  - P0-01 transferencias: ¿los movimientos de origen prueban la asignación por
 *    lote y el costo, o el dato se perdió?
 *  - P0-02 CFDI: ¿alguna referencia de conciliación apunta a otra empresa?
 *  - P1-06 cortes: ¿algún corte guardado declara varias fechas en un solo día?
 *
 * Cada renglón se clasifica como:
 *  - RECONSTRUIBLE: la evidencia persistida alcanza para recalcular el dato
 *    (aún requiere revisión y dry-run; este script no corrige).
 *  - AMBIGUO: hay evidencia parcial o contradictoria; requiere decisión humana.
 *  - SIN_EVIDENCIA: no hay con qué reconstruir; no se inventa el valor.
 *
 * No imprime credenciales, metadata cruda del proveedor fiscal ni datos
 * personales. Corre dentro de una transacción READ ONLY y termina con ROLLBACK.
 */

export const TRANSFER_TRACEABILITY_SQL = `
WITH scoped AS (
  SELECT t.id, t.transfer_number, t.status::text AS status, t.from_branch_id, t.to_branch_id,
         t.shipped_at, t.received_at
  FROM inventory_transfers t
  JOIN branches fb ON fb.id = t.from_branch_id AND fb.company_id = $1
  JOIN branches tb ON tb.id = t.to_branch_id AND tb.company_id = $1
  WHERE t.status::text IN ('IN_TRANSIT', 'COMPLETED')
), origin AS (
  SELECT m.reference_id AS transfer_id, m.item_id,
         count(*) AS movement_count,
         count(DISTINCT m.batch_id) AS batch_count,
         sum(-m.quantity_change) AS shipped_sum,
         count(*) FILTER (WHERE b.id IS NULL) AS missing_source_batches,
         count(*) FILTER (WHERE b.id IS NOT NULL AND b.unit_cost IS NULL) AS source_without_cost
  FROM inventory_movements m
  JOIN scoped s ON s.id::text = m.reference_id
  LEFT JOIN inventory_batches b ON b.id = m.batch_id
  WHERE m.type::text = 'TRANSFER' AND m.quantity_change < 0
  GROUP BY m.reference_id, m.item_id
), destination AS (
  SELECT m.reference_id AS transfer_id, m.item_id,
         count(*) AS batch_count,
         count(*) FILTER (WHERE b.unit_cost IS NULL) AS without_cost,
         count(DISTINCT b.lot_number) AS lot_count
  FROM inventory_movements m
  JOIN scoped s ON s.id::text = m.reference_id
  LEFT JOIN inventory_batches b ON b.id = m.batch_id
  WHERE m.type::text = 'TRANSFER' AND m.quantity_change > 0
  GROUP BY m.reference_id, m.item_id
)
SELECT s.id AS transfer_id, s.transfer_number, s.status, s.shipped_at, s.received_at,
       li.id AS line_id, li.item_id, li.shipped_quantity,
       coalesce(o.movement_count, 0) AS origin_movements,
       coalesce(o.batch_count, 0) AS origin_batches,
       coalesce(o.shipped_sum, 0)::text AS origin_shipped_quantity,
       coalesce(o.missing_source_batches, 0) AS missing_source_batches,
       coalesce(o.source_without_cost, 0) AS source_without_cost,
       coalesce(d.batch_count, 0) AS destination_batches,
       coalesce(d.without_cost, 0) AS destination_without_cost,
       coalesce(d.lot_count, 0) AS destination_lots
FROM scoped s
JOIN inventory_transfer_items li ON li.transfer_id = s.id
LEFT JOIN origin o ON o.transfer_id = s.id::text AND o.item_id = li.item_id
LEFT JOIN destination d ON d.transfer_id = s.id::text AND d.item_id = li.item_id
ORDER BY s.shipped_at NULLS LAST, s.id, li.id
LIMIT $2
`;

export const CFDI_FOREIGN_REFERENCE_SQL = `
SELECT c.id, c.invoice_uuid, c.issuer_tin, c.conciliation_status::text AS conciliation_status,
       c.matched_supplier_id, s.company_id AS supplier_company_id,
       c.matched_payee_id, p.company_id AS payee_company_id,
       c.matched_purchase_order_id, po.company_id AS purchase_order_company_id,
       c.matched_expense_id, e.company_id AS expense_company_id,
       (SELECT count(*) FROM suppliers s2
         WHERE s2.company_id = c.company_id AND upper(s2.tax_id) = upper(c.issuer_tin)) AS own_supplier_candidates
FROM cfdi_recibidos c
LEFT JOIN suppliers s ON s.id = c.matched_supplier_id
LEFT JOIN payees p ON p.id = c.matched_payee_id
LEFT JOIN purchase_orders po ON po.id = c.matched_purchase_order_id
LEFT JOIN operating_expenses e ON e.id = c.matched_expense_id
WHERE c.company_id = $1 AND (
     (s.id IS NOT NULL AND s.company_id <> c.company_id)
  OR (p.id IS NOT NULL AND p.company_id <> c.company_id)
  OR (po.id IS NOT NULL AND po.company_id <> c.company_id)
  OR (e.id IS NOT NULL AND e.company_id <> c.company_id))
ORDER BY c.invoice_date NULLS LAST, c.id
LIMIT $2
`;

export const SALES_CUT_PERIOD_SQL = `
SELECT c.id, c.branch_id, c.business_date::text AS business_date, c.source::text AS source,
       c.status::text AS status, c.total_sales, c.raw_file_url IS NOT NULL AS has_raw_file,
       c.validation_notes
FROM daily_sales_cuts c
WHERE c.company_id = $1 AND c.validation_notes ILIKE '%fechas distintas%'
ORDER BY c.business_date, c.id
LIMIT $2
`;

export type DiagnosisClass = 'RECONSTRUIBLE' | 'AMBIGUO' | 'SIN_EVIDENCIA';

export interface Classified {
    classe: DiagnosisClass;
    motivos: string[];
}

const num = (value: unknown): number => (value === null || value === undefined ? 0 : Number(value));

/**
 * P0-01 — ¿se puede reconstruir la identidad de cada lote enviado y recibido?
 *
 * Los movimientos de salida sí guardan lote y cantidad por lote; lo que se
 * perdió fue la fila de destino (un solo lote con la caducidad del mayor). Si
 * esos movimientos existen y cuadran, el destino es recalculable con su
 * evidencia. Lo que nunca se inventa es un costo que no esté en el lote fuente.
 */
export function classifyTransferRow(row: Record<string, unknown>): Classified {
    const motivos: string[] = [];
    const originBatches = num(row.origin_batches);
    const originMovements = num(row.origin_movements);
    const shipped = num(row.shipped_quantity);
    const originSum = num(row.origin_shipped_quantity);
    const destBatches = num(row.destination_batches);

    if (originMovements === 0) return { classe: 'SIN_EVIDENCIA', motivos: ['Sin movimientos de salida para esta partida.'] };
    if (num(row.missing_source_batches) > 0) {
        return { classe: 'SIN_EVIDENCIA', motivos: ['El lote de origen ya no existe: no hay caducidad ni costo que copiar.'] };
    }
    if (Math.abs(originSum - shipped) > 0.0001) {
        motivos.push(`La salida registrada (${originSum}) no cuadra con lo enviado (${shipped}).`);
        return { classe: 'AMBIGUO', motivos };
    }
    if (destBatches === 0) {
        return { classe: 'AMBIGUO', motivos: ['No consta el alta de stock en destino.'] };
    }
    if (destBatches > 1) {
        return { classe: 'AMBIGUO', motivos: ['Hay varias altas en destino: no se pueden atribuir por lote.'] };
    }
    if (num(row.source_without_cost) > 0) {
        return { classe: 'AMBIGUO', motivos: ['El lote de origen no tiene costo: el valor del traslado no es sustentable.'] };
    }
    if (originBatches > 1) motivos.push(`La salida se repartió en ${originBatches} lotes y el destino quedó en un solo lote.`);
    if (num(row.destination_without_cost) > 0) motivos.push('El lote de destino quedó sin costo.');
    return { classe: 'RECONSTRUIBLE', motivos };
}

/** P0-02 — ninguna referencia de conciliación puede ser de otra empresa. */
export function classifyCfdiRow(row: Record<string, unknown>): Classified {
    const ajenas: string[] = [];
    for (const [columna, empresa] of [
        ['matched_supplier_id', 'supplier_company_id'],
        ['matched_payee_id', 'payee_company_id'],
        ['matched_purchase_order_id', 'purchase_order_company_id'],
        ['matched_expense_id', 'expense_company_id'],
    ] as const) {
        const referencia = row[columna];
        const empresaReferencia = row[empresa];
        if (referencia && empresaReferencia) ajenas.push(columna.replace('matched_', '').replace('_id', ''));
    }
    const candidatos = num(row.own_supplier_candidates);
    const motivos = [`Referencias a otra empresa: ${ajenas.join(', ')}.`];
    if (candidatos === 0) {
        motivos.push('No hay proveedor propio con el RFC del emisor: separar la referencia y re-conciliar.');
        return { classe: 'SIN_EVIDENCIA', motivos };
    }
    motivos.push(
        candidatos === 1
            ? 'Existe un proveedor propio con ese RFC; requiere confirmación antes de reasignar.'
            : `Hay ${candidatos} proveedores propios con ese RFC; la elección es humana.`,
    );
    return { classe: 'AMBIGUO', motivos };
}

/**
 * P1-06 — cada corte multifecha se puede recalcular sólo si el archivo original
 * sigue disponible. La nota guardada identifica cuántas fechas traía y cuál se
 * usó; si esa fecha no es la del registro, la evidencia se contradice.
 */
export function classifySalesCutRow(row: Record<string, unknown>): Classified {
    const nota = String(row.validation_notes ?? '');
    const fechas = /datos de (\d+) fechas distintas/i.exec(nota);
    const usada = /más frecuente \((\d{4}-\d{2}-\d{2})\)/i.exec(nota);
    const motivos = [`El corte declara ${fechas?.[1] ?? 'varias'} fechas en un solo día operativo.`];

    if (!usada) {
        motivos.push('La nota no identifica la fecha aplicada: no se puede atribuir el importe.');
        return { classe: 'AMBIGUO', motivos };
    }
    if (usada[1] !== String(row.business_date)) {
        motivos.push(`La nota dice que se usó ${usada[1]} y el registro está en ${String(row.business_date)}.`);
        return { classe: 'AMBIGUO', motivos };
    }
    if (row.has_raw_file === true) {
        motivos.push('El archivo original está referenciado: se puede recalcular por fecha.');
        return { classe: 'RECONSTRUIBLE', motivos };
    }
    motivos.push('No hay archivo original: sólo consta el total agregado, no el importe por fecha.');
    return { classe: 'SIN_EVIDENCIA', motivos };
}

export interface DiagnosisReport {
    scope: { companyId: string; limit: number };
    readOnly: true;
    transfers: Array<Classified & Record<string, unknown>>;
    cfdi: Array<Classified & Record<string, unknown>>;
    salesCuts: Array<Classified & Record<string, unknown>>;
    summary: Record<'transfers' | 'cfdi' | 'salesCuts', Record<DiagnosisClass, number>>;
}

function countClasses(rows: Classified[]): Record<DiagnosisClass, number> {
    const counts: Record<DiagnosisClass, number> = { RECONSTRUIBLE: 0, AMBIGUO: 0, SIN_EVIDENCIA: 0 };
    for (const row of rows) counts[row.classe] += 1;
    return counts;
}

/** Compone el reporte sin consultar ni escribir: sólo clasifica filas leídas. */
export function buildDiagnosis(input: {
    companyId: string;
    limit: number;
    transfers: Record<string, unknown>[];
    cfdi: Record<string, unknown>[];
    salesCuts: Record<string, unknown>[];
}): DiagnosisReport {
    const transfers = input.transfers.map(row => ({ ...row, ...classifyTransferRow(row) }));
    const cfdi = input.cfdi.map(row => ({ ...row, ...classifyCfdiRow(row) }));
    const salesCuts = input.salesCuts.map(row => ({ ...row, ...classifySalesCutRow(row) }));
    return {
        scope: { companyId: input.companyId, limit: input.limit },
        readOnly: true,
        transfers,
        cfdi,
        salesCuts,
        summary: { transfers: countClasses(transfers), cfdi: countClasses(cfdi), salesCuts: countClasses(salesCuts) },
    };
}

export function parseDiagnosticArgs(args: string[]) {
    const options = new Map<string, string>();
    for (const arg of args) {
        const match = /^--(company|limit)=(.+)$/.exec(arg);
        if (!match || options.has(match[1])) throw new Error('Opciones inválidas o duplicadas');
        options.set(match[1], match[2]);
    }
    const companyId = options.get('company');
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!companyId || !uuid.test(companyId)) throw new Error('Se requiere --company=<uuid>');
    const limit = options.has('limit') ? Number(options.get('limit')) : 500;
    if (!Number.isInteger(limit) || limit < 1 || limit > 5000) throw new Error('--limit debe ser un entero entre 1 y 5000');
    return { companyId, limit };
}

async function main() {
    const scope = parseDiagnosticArgs(process.argv.slice(2));
    config({ path: '.env.local', quiet: true });
    config({ path: '.env', quiet: true });
    if (!process.env.DATABASE_URL) throw new Error('Falta DATABASE_URL');
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    try {
        await client.connect();
        await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
        await client.query("SET LOCAL statement_timeout = '120s'");
        const [transfers, cfdi, salesCuts] = await Promise.all([
            client.query(TRANSFER_TRACEABILITY_SQL, [scope.companyId, scope.limit]),
            client.query(CFDI_FOREIGN_REFERENCE_SQL, [scope.companyId, scope.limit]),
            client.query(SALES_CUT_PERIOD_SQL, [scope.companyId, scope.limit]),
        ]);
        const report = buildDiagnosis({
            companyId: scope.companyId,
            limit: scope.limit,
            transfers: transfers.rows,
            cfdi: cfdi.rows,
            salesCuts: salesCuts.rows,
        });
        console.log(JSON.stringify(report, null, 2));
    } finally {
        await client.query('ROLLBACK').catch(() => undefined);
        await client.end();
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    main().catch(() => {
        console.error('No se pudo generar el diagnóstico. Verifica opciones, conexión y esquema.');
        process.exitCode = 1;
    });
}
