import { existsSync, readFileSync } from 'node:fs';
import { parse } from 'dotenv';
import { Pool, neonConfig } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-serverless';
import { sql } from 'drizzle-orm';
import ws from 'ws';
import * as schema from '@/lib/db/schema';
import { createSalesRuntimeDatabase } from './sales-runtime-database';

/** Disposable PostgreSQL database and non-owner role; no operational policy changes. */
export async function createImssConfigRlsFixture() {
  const isolated = process.env.TEST_DATABASE_URL;
  if (!isolated) throw Error('IMSS RLS requires an isolated TEST_DATABASE_URL');
  const host = (uri: string) => new URL(uri).hostname.replace(/-pooler(?=\.)/, '');
  for (const file of ['.env', '.env.local', '.env.production', '.env.production.local'].filter(existsSync)) {
    const operational = parse(readFileSync(file)).DATABASE_URL;
    if (operational && host(operational) === host(isolated)) throw Error('Operational endpoint refused by IMSS RLS fixture');
  }
  const database = await createSalesRuntimeDatabase({ baseline: '0158', grants: 'none' });
  let pool: Pool | undefined, closed = false;
  const close = async () => {
    if (closed) return;
    try { await pool?.end(); } finally { await database.close(); }
    closed = true;
  };
  try {
    await database.owner.execute(sql.raw(readFileSync('drizzle/0200_qsr_inv09_branch_type_cedis.sql', 'utf8')));
    if (!/^inv_sales_role_[a-f0-9]{32}$/.test(database.roleName)) throw Error('Unexpected generated IMSS role');
    const role = `"${database.roleName}"`;
    const tables = ['companies', 'branches', 'users', 'employee_profiles', 'config_change_logs'];
    const company = "nullif(current_setting('app.current_company_id',true),'')::uuid";
    for (const table of tables) {
      // Only tables in this newly generated database; remove inherited permissive policies.
      await database.owner.execute(sql.raw(`DO $$ DECLARE p record; BEGIN FOR p IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='${table}' LOOP EXECUTE format('DROP POLICY %I ON public.${table}',p.policyname); END LOOP; END $$`));
      await database.owner.execute(sql.raw(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`));
      const using = table === 'companies' ? `id=${company}` : table === 'employee_profiles'
        ? `EXISTS (SELECT 1 FROM users WHERE users.id=employee_profiles.user_id AND users.company_id=${company})` : `company_id=${company}`;
      const check = table === 'config_change_logs' ? `${using} AND user_id=nullif(current_setting('app.current_actor_id',true),'')` : using;
      await database.owner.execute(sql.raw(`CREATE POLICY imss_fixture_context ON ${table} TO ${role} USING (${using}) WITH CHECK (${check})`));
    }
    await database.owner.execute(sql.raw(`GRANT USAGE ON SCHEMA public TO ${role}`));
    await database.owner.execute(sql.raw(`GRANT SELECT ON ${tables.join(',')} TO ${role}`));
    await database.owner.execute(sql.raw(`GRANT UPDATE ON companies,branches TO ${role}`));
    await database.owner.execute(sql.raw(`GRANT INSERT ON config_change_logs TO ${role}`));
    neonConfig.webSocketConstructor = ws;
    pool = new Pool({ connectionString: database.runtimeUrl, max: 1, idleTimeoutMillis: 0, connectionTimeoutMillis: 10_000 });
    pool.on('error', () => console.error('IMSS RLS runtime pool error'));
    return {
      owner: database.owner,
      runtime: drizzle(pool, { schema }),
      close,
      cleanupEvidence: () => {
        const record = JSON.parse(readFileSync('.tmp/sales-runtime-database-fixture.json', 'utf8'));
        if (record.databaseName !== database.databaseName || record.roleName !== database.roleName) throw Error('IMSS fixture recovery record mismatch');
        return record as { databaseName: string; roleName: string; databaseCreated: boolean; roleCreated: boolean; closed: boolean };
      },
    };
  } catch (error) { await close(); throw error; }
}
