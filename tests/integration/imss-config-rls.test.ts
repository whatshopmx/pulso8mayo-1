import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { createImssConfigRlsFixture } from './helpers/imss-config-rls-fixture';

const a = 'aaaaaaaa-0000-4000-8000-000000000001', b = 'bbbbbbbb-0000-4000-8000-000000000001';
const first = 'cccccccc-0000-4000-8000-000000000001', second = 'cccccccc-0000-4000-8000-000000000002', foreign = 'cccccccc-0000-4000-8000-000000000003';
const actor = 'imss-rls-actor-a', actorB = 'imss-rls-actor-b', reason = 'Captura con contexto SQL IMSS';
type Fixture = Awaited<ReturnType<typeof createImssConfigRlsFixture>>;
let fixture: Fixture | undefined;
let db: Fixture['runtime'], owner: Fixture['owner'];
let ImssConfigService: typeof import('@/lib/services/compliance/imss-config-service').ImssConfigService;
const context = async () => (await db.execute(sql`SELECT pg_backend_pid() AS pid, nullif(current_setting('app.current_company_id',true),'') AS company, nullif(current_setting('app.current_actor_id',true),'') AS actor, nullif(current_setting('app.current_branch_id',true),'') AS branch`)).rows[0];
const write = (company: string, user: string, branchId: string, value: string, scope?: string) => ImssConfigService.updateConfig(company, user, { reason, branchUpdates: [{ branchId, imssRegistroPatronal: value }] }, scope);
beforeAll(async () => {
  fixture = await createImssConfigRlsFixture();
  db = fixture.runtime; owner = fixture.owner;
  vi.doMock('@/lib/db', () => ({ db }));
  ({ ImssConfigService } = await import('@/lib/services/compliance/imss-config-service'));
}, 180_000);
afterAll(async () => {
  try {
    if (fixture) { await fixture.close(); console.log('AF-05 IMSS RLS cleanup', JSON.stringify(fixture.cleanupEvidence())); }
  } finally { vi.doUnmock('@/lib/db'); }
}, 120_000);
beforeEach(async () => {
  await owner.execute(sql`DROP TRIGGER IF EXISTS reject_imss_rls_audit ON config_change_logs`);
  await owner.execute(sql`TRUNCATE companies,branches,users,employee_profiles,config_change_logs CASCADE`);
  await owner.insert(schema.companies).values([{ id: a, name: 'A', imssPrimaRiesgoTrabajo: '0.50000' }, { id: b, name: 'B', imssPrimaRiesgoTrabajo: '1.00000' }]);
  await owner.insert(schema.branches).values([{ id: first, companyId: a, name: 'Primera', imssRegistroPatronal: 'A1234567890' }, { id: second, companyId: a, name: 'Segunda' }, { id: foreign, companyId: b, name: 'Ajena' }]);
  await owner.insert(schema.users).values([
    { id: actor, name: 'Actor A', email: 'actor-a@rls.invalid', companyId: a, role: 'ADMIN', createdAt: new Date(), updatedAt: new Date() },
    { id: actorB, name: 'Actor B', email: 'actor-b@rls.invalid', companyId: b, role: 'ADMIN', createdAt: new Date(), updatedAt: new Date() },
    ...['active-a', 'no-profile-a', 'terminated-a', 'foreign-b'].map(id => ({ id, name: id, email: `${id}@rls.invalid`, role: 'EMPLEADO' as const, companyId: id === 'foreign-b' ? b : a, branchId: id === 'foreign-b' ? foreign : first, active: true, createdAt: new Date(), updatedAt: new Date() })),
  ]);
  await owner.insert(schema.employeeProfiles).values([{ userId: 'active-a', employeeStatus: 'ACTIVE', createdBy: actor }, { userId: 'terminated-a', employeeStatus: 'TERMINATED', createdBy: actor }, { userId: 'foreign-b', employeeStatus: 'ACTIVE', createdBy: actorB }]);
});
it('runs as a real non-owner PostgreSQL role without RLS bypass, denying unscoped reads', async () => {
  const role = (await db.execute(sql`SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname=current_user`)).rows[0];
  expect(role).toMatchObject({ rolbypassrls: false, rolsuper: false });
  const ownership = (await db.execute(sql`SELECT bool_and(relowner <> current_user::regrole) AS nonowner FROM pg_class WHERE oid IN ('companies'::regclass,'branches'::regclass,'config_change_logs'::regclass)`)).rows[0];
  expect(ownership.nonowner).toBe(true);
  expect((await db.select().from(schema.companies))).toEqual([]);
  expect((await db.select().from(schema.branches))).toEqual([]);
});
it('reads A then B with branch and employee-profile counts inside the tenant transaction', async () => {
  const before = await context();
  const firstRead = await ImssConfigService.getConfig(a);
  expect(firstRead.branches.map(row => [row.id, row.employees])).toEqual([[first, 2], [second, 0]]);
  expect(Number(firstRead.primaRiesgoTrabajo)).toBe(0.5);
  const next = await ImssConfigService.getConfig(b);
  expect(next.branches.map(row => [row.id, row.employees])).toEqual([[foreign, 1]]);
  expect(Number(next.primaRiesgoTrabajo)).toBe(1);
  expect(await context()).toEqual({ pid: before.pid, company: null, actor: null, branch: null });
});
it('writes A then B on the reused runtime connection with canonical audit actors', async () => {
  const before = await context();
  expect(await write(a, actor, first, 'B1234567890')).toEqual({ updated: 1, branches: [first] });
  expect(await ImssConfigService.updateConfig(a, actor, { reason, imssRegistroPatronal: 'D1234567890' }, second)).toEqual({ updated: 1, branches: [second] });
  expect(await ImssConfigService.updateConfig(a, actor, { reason, imssRegistroPatronal: 'D1234567890' }, second)).toEqual({ updated: 0, branches: [] });
  expect(await write(b, actorB, foreign, 'C1234567890')).toEqual({ updated: 1, branches: [foreign] });
  const logs = await owner.select().from(schema.configChangeLogs);
  expect(logs).toHaveLength(3);
  expect(logs).toContainEqual(expect.objectContaining({ companyId: a, userId: actor, reason }));
  expect(logs).toContainEqual(expect.objectContaining({ companyId: b, userId: actorB, reason }));
  expect(await context()).toEqual({ pid: before.pid, company: null, actor: null, branch: null });
  expect((await owner.select().from(schema.branches).where(eq(schema.branches.id, first)))[0].imssRegistroPatronal).toBe('B1234567890');
});
it('sets the canonical actor and requested branch for a scoped read', async () => {
  await owner.execute(sql.raw("ALTER POLICY imss_fixture_context ON companies USING (id=nullif(current_setting('app.current_company_id',true),'')::uuid AND current_setting('app.current_actor_id',true)='imss-rls-actor-a' AND current_setting('app.current_branch_id',true)='cccccccc-0000-4000-8000-000000000001')"));
  try {
    const result = await ImssConfigService.getConfig(a, first, actor);
    expect(Number(result.primaRiesgoTrabajo)).toBe(0.5);
    expect(result.branches.map(row => [row.id, row.employees])).toEqual([[first, 2]]);
    expect(await context()).toMatchObject({ company: null, actor: null, branch: null });
  } finally {
    await owner.execute(sql`ALTER POLICY imss_fixture_context ON companies USING (id=nullif(current_setting('app.current_company_id',true),'')::uuid)`);
  }
});
it('rejects foreign and out-of-scope targets without writes or leaked context', async () => {
  const before = await context();
  await expect(ImssConfigService.updateConfig(a, actor, { reason, branchUpdates: [{ branchId: first, imssRegistroPatronal: 'B1234567890' }, { branchId: foreign, imssRegistroPatronal: 'C1234567890' }] })).rejects.toMatchObject({ statusCode: 400 });
  await expect(write(a, actor, second, 'C1234567890', first)).rejects.toMatchObject({ statusCode: 403 });
  expect((await owner.select().from(schema.branches).where(eq(schema.branches.id, first)))[0].imssRegistroPatronal).toBe('A1234567890');
  expect(await owner.select().from(schema.configChangeLogs)).toEqual([]);
  expect(await context()).toEqual({ pid: before.pid, company: null, actor: null, branch: null });
});
it('rolls back the whole batch after an audit failure, then retries once and replays as a no-op', async () => {
  const before = await context();
  const input = { reason, branchUpdates: [{ branchId: first, imssRegistroPatronal: 'B1234567890' }, { branchId: second, imssRegistroPatronal: 'C1234567890' }] };
  await owner.execute(sql`CREATE OR REPLACE FUNCTION reject_imss_rls_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic IMSS RLS history failure'; END $$`);
  await owner.execute(sql`CREATE TRIGGER reject_imss_rls_audit BEFORE INSERT ON config_change_logs FOR EACH ROW EXECUTE FUNCTION reject_imss_rls_audit()`);
  try {
    await expect(ImssConfigService.updateConfig(a, actor, input)).rejects.toThrow();
    expect((await owner.select().from(schema.branches).where(eq(schema.branches.companyId, a)).orderBy(schema.branches.name)).map(row => row.imssRegistroPatronal)).toEqual(['A1234567890', null]);
    expect(await owner.select().from(schema.configChangeLogs)).toEqual([]);
    expect(await context()).toEqual({ pid: before.pid, company: null, actor: null, branch: null });
  } finally { await owner.execute(sql`DROP TRIGGER reject_imss_rls_audit ON config_change_logs`); }
  expect(await ImssConfigService.updateConfig(a, actor, input)).toEqual({ updated: 2, branches: [first, second] });
  expect(await ImssConfigService.updateConfig(a, actor, input)).toEqual({ updated: 0, branches: [] });
  expect(await owner.select().from(schema.configChangeLogs)).toHaveLength(2);
  expect(await context()).toEqual({ pid: before.pid, company: null, actor: null, branch: null });
});
it('clears context after an employee-count SQL error and recovers on the same connection', async () => {
  const before = await context();
  await owner.execute(sql`ALTER TABLE users RENAME TO imss_rls_hidden_users`);
  try { await expect(ImssConfigService.getConfig(a)).rejects.toThrow(); }
  finally { await owner.execute(sql`ALTER TABLE imss_rls_hidden_users RENAME TO users`); }
  expect(await context()).toEqual({ pid: before.pid, company: null, actor: null, branch: null });
  expect((await ImssConfigService.getConfig(a)).branches.map(row => [row.id, row.employees])).toEqual([[first, 2], [second, 0]]);
});
