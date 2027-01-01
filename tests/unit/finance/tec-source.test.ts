import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";

const db = new PGlite();
const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12,"0");
const migrate = (name: string) => db.exec(readFileSync("drizzle/"+name+".sql","utf8"));
const insert = (account=4, branch=2) => db.query(
  "INSERT INTO treasury_cash_sources(company_id,branch_id,legal_entity_id,account_id,created_by) VALUES ($1,$2,$3,$4,'owner')",
  [id(1),id(branch),id(3),id(account)]);
beforeAll(async()=>{
  await db.exec(`
    CREATE ROLE pulso_app;
    CREATE TABLE users(id text PRIMARY KEY);
    INSERT INTO users VALUES ('owner');
    CREATE TABLE branches(id uuid PRIMARY KEY,company_id uuid,legal_entity_id uuid,active boolean);
    CREATE TABLE legal_entities(company_id uuid,id uuid,active boolean,is_default boolean, UNIQUE(company_id,id));
    CREATE TABLE accounting_accounts(company_id uuid,id uuid,kind text,normal_balance text,active boolean,
      postable boolean,valid_from date,valid_to date, UNIQUE(company_id,id));
    CREATE TABLE accounting_rules(id uuid,company_id uuid,active boolean,effective_from date,event_type text);
    CREATE TABLE accounting_rule_entries(rule_id uuid,company_id uuid,account_id uuid,role text);
    CREATE TABLE accounting_source_links(company_id uuid,account_id uuid,bank_account_id uuid);
    CREATE TABLE accounting_journals(id uuid, company_id uuid,branch_id uuid,legal_entity_id uuid,status text,
      posted_at timestamp DEFAULT now(),accounting_date date DEFAULT current_date, UNIQUE(company_id,id));
    CREATE TABLE accounting_journal_lines(company_id uuid,journal_id uuid,account_id uuid,debit_cents bigint,credit_cents bigint);
    CREATE TABLE payment_runs(id uuid PRIMARY KEY,company_id uuid,branch_id uuid,source_bank_account_id uuid,
      source_account text,currency text DEFAULT 'MXN',status text DEFAULT 'DRAFT');
    CREATE TABLE payment_run_items(id uuid,payment_run_id uuid,item_type text,reference_id text,amount_cents int,
      bank_account_id uuid,payee_bank_account_id uuid,clabe_last4_snapshot text,settlement_status text DEFAULT 'PENDING');
    CREATE TABLE operating_expenses(id uuid,company_id uuid,branch_id uuid,status text);
    INSERT INTO operating_expenses VALUES ('${id(30)}','${id(1)}','${id(2)}','APPROVED');
    GRANT INSERT,UPDATE ON payment_runs,payment_run_items TO pulso_app;
    INSERT INTO branches VALUES ('${id(2)}','${id(1)}','${id(3)}',true);
    INSERT INTO legal_entities VALUES ('${id(1)}','${id(3)}',true,true);
    INSERT INTO accounting_rules VALUES ('${id(9)}','${id(1)}',true,current_date,'SALE_RECOGNIZED');
    INSERT INTO accounting_source_links VALUES ('${id(1)}','${id(5)}','${id(10)}');
    INSERT INTO accounting_rule_entries VALUES ('${id(9)}','${id(1)}','${id(6)}','PETTY_CASH');
    GRANT SELECT ON ALL TABLES IN SCHEMA public TO pulso_app;
  `);
  for (let i=4;i<=8;i++) {
    await db.query("INSERT INTO accounting_accounts VALUES ($1,$2,'ASSET','DEBIT',true,$3,current_date,null)",[id(1),id(i),i!==7]);
    if(i!==8) await db.query("INSERT INTO accounting_rule_entries VALUES ($1,$2,$3,'CASH')",[id(9),id(1),id(i)]);
  }
  await migrate("0214_treasury_cash_sources");
  await migrate("0215_treasury_cash_opening");
  await migrate("0216_treasury_cash_reservations");
  await migrate("0217_treasury_cash_runs");
  await db.exec(`SET ROLE pulso_app; SET app.current_actor_id='owner'; SET app.current_company_id='${id(1)}'; SET app.current_branch_id='${id(2)}';`);
},30000);
afterAll(()=>db.close());
it("excluye banco, caja chica, cuenta padre, cuenta sin regla y sucursal ajena",async()=>{
  for(const a of [5,6,7,8]) await expect(insert(a)).rejects.toMatchObject({code:"23514"});
  await expect(insert(4,15)).rejects.toMatchObject({code:"42501"});
});
it("mantiene un vínculo activo y deja historial por sucursal",async()=>{
  await insert();
  await expect(insert()).rejects.toMatchObject({code:"23505"});
  await db.exec(`SET app.current_branch_id='${id(15)}'`);
  expect((await db.query("select * from treasury_cash_sources")).rows).toHaveLength(0);
  await db.exec(`SET app.current_branch_id='${id(2)}'; UPDATE treasury_cash_sources SET disabled_by='owner'`);
  await insert();
  expect((await db.query("select * from treasury_cash_sources")).rows).toHaveLength(2);
});
it("conciles the count once and flags late postings and unassigned movements",async()=>{
  await db.exec(`RESET ROLE;
    INSERT INTO accounting_journals(id,company_id,branch_id,legal_entity_id,status)
      VALUES ('${id(13)}','${id(1)}','${id(2)}','${id(3)}','POSTED');
    INSERT INTO accounting_journal_lines VALUES ('${id(1)}','${id(13)}','${id(4)}',4500000,0);
    SET ROLE pulso_app;`);
  const open=(count:number)=>db.query(`INSERT INTO treasury_cash_openings(source_id,company_id,branch_id,counted_by,evidence,counted_cents)
    SELECT id,company_id,branch_id,'owner','Folio 1001',$1 FROM treasury_cash_sources WHERE disabled_at IS NULL`,[count]);
  await expect(open(20)).rejects.toMatchObject({code:"23514"});
  await open(4500000);
  const run = (bank:string|null)=>db.query(`INSERT INTO payment_runs(id,company_id,branch_id,cash_source_id,source_bank_account_id)
    SELECT $1,company_id,branch_id,id,$2 FROM treasury_cash_sources WHERE disabled_at IS NULL`,[id(25),bank]);
  await expect(run(id(16))).rejects.toMatchObject({code:"23514"});
  await run(null);
  await expect(db.exec("UPDATE payment_runs SET cash_source_id=null")).rejects.toMatchObject({code:"23514"});
  const item=(type:string)=>db.query(`INSERT INTO payment_run_items(id,payment_run_id,item_type,reference_id,amount_cents)
    VALUES ($1,$2,$3,$4,1000)`,[id(26),id(25),type,id(30)]);
  await expect(item("PAYROLL")).rejects.toMatchObject({code:"23514"});
  await item("OPERATING_EXPENSE");
  await expect(db.exec("UPDATE payment_run_items SET settlement_status='CONFIRMED'")).rejects.toMatchObject({code:"23514"});
  await expect(open(4500000)).rejects.toMatchObject({code:"23505"});
  const ledger=async()=>(await db.query("select * from tec_cash_ledger((select id from treasury_cash_sources where disabled_at is null))")).rows[0];
  expect(await ledger()).toMatchObject({balance:4500000,ambiguous:false,retroactive:false});
  const reserve = (key:number,cents:number)=>db.query(`INSERT INTO treasury_cash_reservations
    (id,company_id,branch_id,source_id,kind,document_id,amount_cents,created_by)
    SELECT $1,company_id,branch_id,id,'INVOICE',$2,$3,'owner' FROM treasury_cash_sources WHERE disabled_at IS NULL`,
    [id(key),id(key+100),cents]);
  await reserve(21,1250000);
  await reserve(21,1250000);
  await expect(reserve(21,100)).rejects.toMatchObject({code:"23505"});
  await expect(reserve(22,3250001)).rejects.toMatchObject({code:"23514"});
  const available=async()=>(await db.query("select * from tec_available((select id from treasury_cash_sources where disabled_at is null))")).rows[0];
  expect(await available()).toEqual({reserved:1250000,available:3250000});
  await expect(db.exec("UPDATE treasury_cash_sources SET disabled_by='owner' WHERE disabled_at IS NULL")).rejects.toMatchObject({code:"23514"});
  await db.exec("UPDATE treasury_cash_reservations SET state='RELEASED'");
  expect(await available()).toEqual({reserved:0,available:4500000});
  await reserve(22,500000);
  await db.exec("UPDATE treasury_cash_reservations SET state='DELIVERING' WHERE state='HELD'");
  await expect(db.exec("UPDATE treasury_cash_reservations SET state='RELEASED' WHERE state='DELIVERING'")).rejects.toMatchObject({code:"23514"});
  await db.exec(`RESET ROLE;
    INSERT INTO accounting_journals(id,company_id,branch_id,legal_entity_id,status,accounting_date)
      VALUES ('${id(14)}','${id(1)}','${id(2)}','${id(3)}','POSTED',current_date-1);
    INSERT INTO accounting_journal_lines VALUES ('${id(1)}','${id(14)}','${id(4)}',0,500000);
    SET ROLE pulso_app;`);
  expect(await ledger()).toMatchObject({balance:4000000,retroactive:true});
  expect(await available()).toMatchObject({available:null});
  await db.exec("RESET ROLE; UPDATE accounting_journals SET branch_id=null; SET ROLE pulso_app");
  expect(await ledger()).toMatchObject({ambiguous:true});
});
