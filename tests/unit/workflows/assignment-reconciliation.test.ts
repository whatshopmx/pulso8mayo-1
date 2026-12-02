import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { reconcileAssignmentState } from '@/scripts/reconcile-workflow-assignment-state';

const company = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const now = new Date('2026-12-01T18:00:00Z');
const pg = new PGlite();
const db = drizzle(pg);
beforeAll(async () => {
  await pg.exec(`CREATE TABLE branches (id text PRIMARY KEY, company_id uuid NOT NULL);
    CREATE TABLE workflow_instances (id text PRIMARY KEY, branch_id text NOT NULL);
    CREATE TABLE workflow_assignments (id text PRIMARY KEY, instance_id text, status text, due_date timestamptz,
      is_overdue boolean DEFAULT false, completed_at timestamptz, updated_at timestamptz DEFAULT '2026-11-20T12:00:00Z');
    INSERT INTO branches VALUES ('a','${company}'),('b','${other}');
    INSERT INTO workflow_instances VALUES ('ia','a'),('ib','b');
    INSERT INTO workflow_assignments (id,instance_id,status,due_date,is_overdue) VALUES
      ('late','ia','OVERDUE','2026-11-29T12:00:00Z',false),
      ('done','ia','COMPLETED','2026-11-28T12:00:00Z',true),
      ('foreign','ib','OVERDUE','2026-11-29T12:00:00Z',false);`);
}, 30_000);
afterAll(async () => { await pg.close(); }, 30_000);
describe('reparación histórica de flags con Postgres aislado', () => {
  it('dry-run no escribe, apply es idempotente y preserva empresa e historia', async () => {
    const before = (await pg.query('SELECT * FROM workflow_assignments ORDER BY id')).rows;
    const preview = await db.transaction(tx => reconcileAssignmentState(tx, company, false, now));
    expect(preview.candidates.map(row => row.id)).toEqual(['done', 'late']);
    expect(preview.updated).toBe(0);
    expect((await pg.query('SELECT * FROM workflow_assignments ORDER BY id')).rows).toEqual(before);
    const applied = await db.transaction(tx => reconcileAssignmentState(tx, company, true, now));
    expect(applied.updated).toBe(2);
    const after = (await pg.query('SELECT * FROM workflow_assignments ORDER BY id')).rows;
    expect(after).toEqual(before.map(row => ({ ...row, is_overdue: row.id === 'late' })));
    expect((await db.transaction(tx => reconcileAssignmentState(tx, company, true, now))).updated).toBe(0);
  });
  it('rollback revierte el cambio completo', async () => {
    await expect(db.transaction(async tx => {
      expect((await reconcileAssignmentState(tx, other, true, now)).updated).toBe(1);
      throw new Error('rollback de prueba');
    })).rejects.toThrow('rollback de prueba');
    expect((await pg.query('SELECT is_overdue FROM workflow_assignments WHERE id=\'foreign\'')).rows).toEqual([{ is_overdue: false }]);
  });
  it('rechaza un alcance ausente antes de consultar', async () => {
    await expect(reconcileAssignmentState(db, '', true, now)).rejects.toThrow('empresa');
  });
});
