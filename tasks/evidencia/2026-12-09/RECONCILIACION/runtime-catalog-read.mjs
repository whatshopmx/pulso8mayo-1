import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { parse } from 'dotenv';
import { Pool, neonConfig } from '@neondatabase/serverless';
import ws from 'ws';

// Reproducible local-configuration diagnostic; never a deployed-process probe.
// Persist catalog facts only, never connection strings or driver exceptions.
neonConfig.webSocketConstructor = ws;
const layers = ['.env', '.env.production', '.env.local', '.env.production.local'];
const configuration = Object.assign({}, ...layers.filter(existsSync).map(path => parse(readFileSync(path))));
const targets = [
  ['localProductionConfiguration', process.env.DATABASE_URL || configuration.DATABASE_URL],
  ['isolatedTestConfiguration', process.env.TEST_DATABASE_URL || (existsSync('.env.test') ? parse(readFileSync('.env.test')).TEST_DATABASE_URL : undefined)],
];
const report = { date: new Date().toISOString(), scope: 'Local configuration; deployed process not inspected; BEGIN READ ONLY then ROLLBACK', targets: [] };

try {
  for (const [source, connectionString] of targets) {
    if (!connectionString) throw new Error('MISSING_CONFIGURATION');
    const url = new URL(connectionString);
    const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 15000 });
    pool.on('error', () => console.error('Catalog pool error; no driver details logged'));
    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN READ ONLY');
      await client.query("SET LOCAL statement_timeout = '15s'");
      const identity = await client.query(`SELECT current_user, session_user, rolbypassrls, rolsuper, rolcreaterole, rolcreatedb
        FROM pg_roles WHERE rolname = current_user`);
      const memberships = await client.query(`SELECT role.rolname FROM pg_auth_members membership
        JOIN pg_roles role ON role.oid = membership.roleid
        WHERE membership.member = (SELECT oid FROM pg_roles WHERE rolname = current_user) ORDER BY role.rolname`);
      const tables = await client.query(`SELECT c.relname AS table_name, pg_get_userbyid(c.relowner) AS owner,
        c.relrowsecurity AS rls, c.relforcerowsecurity AS force_rls,
        has_table_privilege(current_user, c.oid, 'SELECT') AS can_select,
        has_table_privilege(current_user, c.oid, 'INSERT') AS can_insert,
        has_table_privilege(current_user, c.oid, 'UPDATE') AS can_update,
        has_table_privilege(current_user, c.oid, 'DELETE') AS can_delete
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') ORDER BY c.relname`);
      const runtimeRole = await client.query(`SELECT rolname, rolcanlogin, rolbypassrls, rolsuper, rolcreaterole, rolcreatedb
        FROM pg_roles WHERE rolname = 'pulso_app'`);
      const journal = await client.query("SELECT to_regclass('drizzle.__drizzle_migrations') AS relation");
      const latest = journal.rows[0].relation
        ? (await client.query('SELECT hash, created_at FROM drizzle.__drizzle_migrations ORDER BY created_at DESC LIMIT 1')).rows[0] ?? null
        : null;
      report.targets.push({ source, host: url.hostname, database: decodeURIComponent(url.pathname.slice(1)),
        identity: identity.rows[0], memberships: memberships.rows.map(row => row.rolname),
        publicTables: tables.rows.length, rlsTables: tables.rows.filter(row => row.rls).length,
        ownedTables: tables.rows.filter(row => row.owner === identity.rows[0].current_user).length,
        runtimeRole: runtimeRole.rows[0] ?? null, latestMigration: latest, tablePrivileges: tables.rows });
    } finally {
      try {
        if (client) {
          try { await client.query('ROLLBACK'); } finally { client.release(); }
        }
      } finally { await pool.end(); }
    }
  }
  writeFileSync(new URL('./runtime-catalog-actual.json', import.meta.url), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report.targets.map(({ source, identity, publicTables, rlsTables, ownedTables, runtimeRole }) =>
    ({ source, identity, publicTables, rlsTables, ownedTables, runtimeRole })), null, 2));
} catch (error) {
  console.error('Catalog diagnostic failed; code:', typeof error?.code === 'string' ? error.code : 'CHECK_CONFIGURATION_OR_CONNECTION');
  process.exitCode = 1;
}
