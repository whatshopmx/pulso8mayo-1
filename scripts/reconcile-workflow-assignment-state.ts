import { sql, type SQL } from 'drizzle-orm';
import { isAssignmentOverdue } from '../lib/workflows/assignment-state';
import { z } from 'zod';

type Executor = { execute(query: SQL): PromiseLike<{ rows: unknown[] }> };
const repairRow = z.object({
  id: z.string(), branchId: z.string(), status: z.string(),
  dueDate: z.union([z.date(), z.string()]).nullable(), isOverdue: z.boolean(),
});

/** Caller provides a transaction; locks protect concurrent completion during apply. */
export async function reconcileAssignmentState(tx: Executor, companyId: string, apply = false, now = new Date()) {
  if (!/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(companyId)) throw new Error('Selecciona una empresa válida.');
  const result = await tx.execute(sql`
    SELECT a.id, i.branch_id AS "branchId", a.status, a.due_date AS "dueDate", a.is_overdue AS "isOverdue"
    FROM workflow_assignments a
    JOIN workflow_instances i ON i.id = a.instance_id
    JOIN branches b ON b.id = i.branch_id
    WHERE b.company_id = ${companyId}::uuid ORDER BY a.id
    ${apply ? sql`FOR UPDATE OF a` : sql``}`);
  const candidates = result.rows.flatMap(raw => {
    const row = repairRow.parse(raw);
    const expected = isAssignmentOverdue(row, now);
    return row.isOverdue === expected ? [] : [{ id: row.id, branchId: row.branchId, before: row.isOverdue, after: expected }];
  });
  let updated = 0;
  if (apply) for (const row of candidates) {
    const changed = await tx.execute(sql`UPDATE workflow_assignments SET is_overdue = ${row.after}
      WHERE id = ${row.id} AND is_overdue IS NOT DISTINCT FROM ${row.before}
      RETURNING id`);
    updated += changed.rows.length;
  }
  return { companyId, mode: apply ? 'apply' : 'dry-run', at: now.toISOString(), candidates, updated };
}

async function main(args: string[]) {
  const companyIndex = args.indexOf('--company');
  const companyId = companyIndex >= 0 ? args[companyIndex + 1] : '';
  if (!companyId || args.some((arg, index) => !['--company', '--apply'].includes(arg) && index !== companyIndex + 1)) {
    throw new Error('Uso: pnpm exec tsx scripts/reconcile-workflow-assignment-state.ts --company <uuid> [--apply]');
  }
  await import('dotenv/config');
  const { withCompanyContext } = await import('../lib/db/tenant-context');
  const report = await withCompanyContext({ companyId }, tx => reconcileAssignmentState(tx, companyId, args.includes('--apply')));
  console.log(JSON.stringify(report, null, 2));
}

if (require.main === module) main(process.argv.slice(2)).catch(error => {
  console.error(error instanceof Error ? error.message : 'Reconciliación fallida');
  process.exitCode = 1;
});
