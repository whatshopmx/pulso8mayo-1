import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { parse } from "dotenv";
import { Pool } from "pg";
import { expect, it } from "vitest";

it("serializa dos reservas de 700 pesos sobre una caja de 1000",async()=>{
  const connectionString = process.env.TEST_DATABASE_URL!;
  const host=(url:string)=>new URL(url).hostname.replace("-pooler","");
  const operational=parse(readFileSync(".env")).DATABASE_URL;
  if(!operational || host(operational)===host(connectionString)) throw new Error("Se requiere una base aislada");
  const schema="tec_"+randomUUID().replaceAll("-","");
  const pool=new Pool({connectionString,max:3,connectionTimeoutMillis:10000});
  const [company,branch,entity,account,rule,source,journal]=Array.from({length:7},()=>randomUUID());
  const ctx=`SET LOCAL app.current_company_id='${company}'; SET LOCAL app.current_branch_id='${branch}';
    SET LOCAL app.current_actor_id='owner'; SET LOCAL statement_timeout='10s';`;
  let created=false;
  try {
    await pool.query("CREATE SCHEMA "+schema);
    created=true;
    await pool.query(`BEGIN; SET LOCAL search_path=${schema};
      CREATE TABLE users(id text PRIMARY KEY);
      INSERT INTO users VALUES ('owner');
      CREATE TABLE branches(id uuid PRIMARY KEY,company_id uuid,legal_entity_id uuid,active boolean);
      CREATE TABLE legal_entities(company_id uuid,id uuid,active boolean,is_default boolean, UNIQUE(company_id,id));
      CREATE TABLE accounting_accounts(company_id uuid,id uuid,kind text,normal_balance text,active boolean,
        postable boolean,valid_from date,valid_to date, UNIQUE(company_id,id));
      CREATE TABLE accounting_rules(id uuid,company_id uuid,active boolean,effective_from date,event_type text);
      CREATE TABLE accounting_rule_entries(rule_id uuid,company_id uuid,account_id uuid,role text);
      CREATE TABLE accounting_source_links(company_id uuid,account_id uuid,bank_account_id uuid);
      CREATE TABLE accounting_journals(id uuid,company_id uuid,branch_id uuid,legal_entity_id uuid,status text,
        posted_at timestamp DEFAULT now(),accounting_date date DEFAULT current_date, UNIQUE(company_id,id));
      CREATE TABLE accounting_journal_lines(company_id uuid,journal_id uuid,account_id uuid,debit_cents bigint,credit_cents bigint);
      INSERT INTO branches VALUES ('${branch}','${company}','${entity}',true);
      INSERT INTO legal_entities VALUES ('${company}','${entity}',true,true);
      INSERT INTO accounting_rules VALUES ('${rule}','${company}',true,current_date,'SALE_RECOGNIZED');
      INSERT INTO accounting_accounts VALUES ('${company}','${account}','ASSET','DEBIT',true,true,current_date,null);
      INSERT INTO accounting_rule_entries VALUES ('${rule}','${company}','${account}','CASH');
      INSERT INTO accounting_journals(id,company_id,branch_id,legal_entity_id,status)
        VALUES ('${journal}','${company}','${branch}','${entity}','POSTED');
      INSERT INTO accounting_journal_lines VALUES ('${company}','${journal}','${account}',100000,0);
      COMMIT;`);
    for(const name of ["0214_treasury_cash_sources","0215_treasury_cash_opening","0216_treasury_cash_reservations"]){
      await pool.query(readFileSync("drizzle/"+name+".sql","utf8").replaceAll("public.",schema+".").replaceAll("pulso_app",schema+"_app"));
    }
    await pool.query(`BEGIN; ${ctx}
      INSERT INTO ${schema}.treasury_cash_sources(id,company_id,branch_id,legal_entity_id,account_id,created_by)
        VALUES ('${source}','${company}','${branch}','${entity}','${account}','owner');
      INSERT INTO ${schema}.treasury_cash_openings(source_id,company_id,branch_id,counted_cents,evidence,counted_by)
        VALUES ('${source}','${company}','${branch}',100000,'folio 001','owner'); COMMIT;`);
    const reserve=async()=>{
      const client=await pool.connect();
      try {
        await client.query(`BEGIN; ${ctx}
          INSERT INTO ${schema}.treasury_cash_reservations(id,company_id,branch_id,source_id,kind,document_id,amount_cents,created_by)
          VALUES(gen_random_uuid(),'${company}','${branch}','${source}','INVOICE',gen_random_uuid(),70000,'owner');
          SELECT pg_sleep(0.5); COMMIT;`);
        return "held";
      } catch(err) {
        await client.query("ROLLBACK");
        if((err as {code:string}).code==="23514") return "blocked";
        throw err;
      } finally {client.release()}
    };
    expect((await Promise.all([reserve(),reserve()])).sort()).toEqual(["blocked","held"]);
    expect((await pool.query("SELECT available FROM "+schema+".tec_available($1)",[source])).rows[0].available).toBe("30000");
  } finally {
    try {if(created) await pool.query("ROLLBACK; DROP SCHEMA "+schema+" CASCADE")} finally {await pool.end()}
  }
},60000);
