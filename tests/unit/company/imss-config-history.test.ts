import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { NextRequest } from "next/server";
const companyA="aaaaaaaa-0000-4000-8000-000000000001",companyB="bbbbbbbb-0000-4000-8000-000000000001",branchA="cccccccc-0000-4000-8000-000000000001",branchB="cccccccc-0000-4000-8000-000000000002";
const state=vi.hoisted(()=>({authenticated:true,companyId:"" as string|null,role:"OWNER",close:async()=>{}}));
vi.mock("@/lib/auth",()=>({auth:{api:{getSession:async()=>state.authenticated?{user:{id:"actor-a",companyId:state.companyId,role:state.role,branchId:"cccccccc-0000-4000-8000-000000000001"}}:null}}}));
vi.mock("next/headers",()=>({headers:async()=>new Headers()}));
vi.mock("@/lib/tenant-context",()=>({requireTenant:async()=>({id:state.companyId})}));
vi.mock("@/lib/db",async()=>{const {PGlite}=await import("@electric-sql/pglite"),{drizzle}=await import("drizzle-orm/pglite");const client=new PGlite();state.close=()=>client.close();return{db:drizzle(client)};});
import { db } from "@/lib/db";
import { GET } from "@/app/api/imss/config/history/route";
const read=(query=`branchId=${branchA}`)=>GET(new NextRequest(`http://test/api/imss/config/history?${query}`));
beforeAll(async()=>{
 vi.stubEnv("DATABASE_URL","postgresql://unit.invalid/unused");
 await db.execute(sql`CREATE TABLE users(id text PRIMARY KEY,company_id uuid,name text,email text)`);
 await db.execute(sql`INSERT INTO users VALUES ('actor-a',${companyA},'Ana','private-a@example.test'),('actor-b',${companyB},'Persona ajena','private-b@example.test')`);
 await db.execute(sql`CREATE TABLE user_functional_profiles(user_id text PRIMARY KEY,company_id uuid,profile text)`);
 await db.execute(sql`CREATE TABLE branches(id uuid PRIMARY KEY,company_id uuid,name text)`);
 await db.execute(sql`INSERT INTO branches VALUES (${branchA},${companyA},'Sucursal A actual'),(${branchB},${companyB},'Sucursal ajena')`);
 await db.execute(sql`CREATE TABLE config_change_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),company_id uuid,user_id text,field_name text,old_value jsonb,new_value jsonb,reason text,performed_at timestamp DEFAULT now())`);
 await db.execute(sql`CREATE ROLE imss_history_reader NOBYPASSRLS NOSUPERUSER`);
 await db.execute(sql`GRANT USAGE ON SCHEMA public TO imss_history_reader`);
 await db.execute(sql`GRANT SELECT ON branches,config_change_logs,users,user_functional_profiles TO imss_history_reader`);
 for(const table of ["branches","config_change_logs"]){
  await db.execute(sql.raw(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`));
  await db.execute(sql.raw(`CREATE POLICY tenant_scope ON ${table} USING (company_id = nullif(current_setting('app.current_company_id',true),'')::uuid)`));
 }
},60_000);
afterAll(async()=>{await state.close();vi.unstubAllEnvs();});
beforeEach(async()=>{
 vi.restoreAllMocks();state.authenticated=true;state.companyId=companyA;state.role="OWNER";
 await db.execute(sql`TRUNCATE config_change_logs,user_functional_profiles`);
 const legacy=(id:string,value:unknown)=>({branchId:id,registroPatronal:value,managerInviteToken:"HIDDEN",nested:{secret:"HIDDEN"}});
 const insert=(company:string,actor:string,field:string,old:unknown,next:unknown,reason:string|null,time:string)=>db.execute(sql`INSERT INTO config_change_logs(company_id,user_id,field_name,old_value,new_value,reason,performed_at) VALUES (${company}::uuid,${actor},${field},${JSON.stringify(old)}::jsonb,${JSON.stringify(next)}::jsonb,${reason},${time}::timestamp)`);
 await insert(companyA,"actor-a","branches.imssRegistroPatronal",legacy(branchA,null),legacy(branchA,"A1234567890"),"Captura IMSS","2026-12-15 12:00:00");
 await insert(companyA,"actor-b",`branch:${branchA}:UPDATE`,{imssRegistroPatronal:"A1234567890",email:"HIDDEN"},{imssRegistroPatronal:null,inviteToken:"HIDDEN"},null,"2026-12-15 13:00:00");
 await insert(companyA,"actor-a",`branch:${branchA}:UPDATE`,{imssRegistroPatronal:null,name:"Antes"},{imssRegistroPatronal:null,name:"Después"},"Sólo nombre","2026-12-15 14:00:00");
 await insert(companyB,"actor-b","branches.imssRegistroPatronal",legacy(branchB,null),legacy(branchB,"B1234567890"),"Ajena","2026-12-15 15:00:00");
 await insert(companyA,"actor-a","branches.imssRegistroPatronal",legacy(branchB,null),legacy(branchB,"B1234567890"),"Otra sucursal","2026-12-15 16:00:00");
 await insert(companyA,"actor-a","company.name",null,"HIDDEN","Otra área","2026-12-15 17:00:00");
});
it("projects both sources for the requested own branch, preserving NULL reason and excluding foreign author PII",async()=>{
 const response=await read();expect(response.status).toBe(200);expect(response.headers.get("cache-control")).toBe("no-store");const body=await response.json();
 expect(body.branch).toEqual({id:branchA,name:"Sucursal A actual"});expect(body.truncated).toBe(false);expect(body.entries).toHaveLength(2);
 expect(body.entries[0]).toMatchObject({source:"BRANCHES",reason:null,userId:"actor-b",userName:null,before:{recorded:true,value:"A1234567890"},after:{recorded:true,value:null}});
 expect(body.entries[1]).toMatchObject({source:"IMSS",reason:"Captura IMSS",userId:"actor-a",userName:"Ana",before:{recorded:true,value:null},after:{recorded:true,value:"A1234567890"}});
 expect(JSON.stringify(body)).not.toMatch(/HIDDEN|private-|Persona ajena|Sólo nombre|Otra área|Otra sucursal/);
});
it.each(["OWNER","SUPER_ADMIN","ADMIN"])("allows corporate %s",async role=>{state.role=role;expect((await read()).status).toBe(200);});
it.each(["FINANZAS","COMPRAS","RH","INVALID",null])("rejects persisted profile %s before business reads",async profile=>{
 state.role="ADMIN";await db.execute(sql`INSERT INTO user_functional_profiles VALUES ('actor-a',${companyA}::uuid,${profile})`);
 const transaction=vi.spyOn(db,"transaction");expect((await read()).status).toBe(403);expect(transaction).not.toHaveBeenCalled();
});
it.each(["GERENTE","SUPERVISOR","READONLY","EMPLEADO"])("rejects %s history access",async role=>{state.role=role;const transaction=vi.spyOn(db,"transaction");expect((await read()).status).toBe(403);expect(transaction).not.toHaveBeenCalled();});
it("requires a session and tenant",async()=>{state.authenticated=false;expect((await read()).status).toBe(401);state.authenticated=true;state.companyId=null;expect((await read()).status).toBe(403);});
it("returns 404 for foreign/missing branch and ignores a forged company query",async()=>{
 expect((await read(`branchId=${branchB}&companyId=${companyB}`)).status).toBe(404);
 state.companyId=companyB;expect((await read(`branchId=${branchA}&companyId=${companyA}`)).status).toBe(404);
});
it.each(["",`branchId=invalid`,`branchId=${branchA}&limit=0`,`branchId=${branchA}&limit=101`,`branchId=${branchA}&limit=1.5`,`branchId=${branchA}&limit=abc`])("validates query %s",async query=>{expect((await read(query)).status).toBe(400);});
it("limits relevant events before truncation, excluding later name-only edits",async()=>{const body=await(await read(`branchId=${branchA}&limit=1`)).json();expect(body.entries).toHaveLength(1);expect(body.entries[0].source).toBe("BRANCHES");expect(body.truncated).toBe(true);});
it("normalizes UUID case consistently across both history sources",async()=>{const body=await(await read(`branchId=${branchA.toUpperCase()}`)).json();expect(body.entries).toHaveLength(2);expect(body.branch.id).toBe(branchA);});
it("preserves missing historical data as unavailable rather than known NULL",async()=>{
 await db.execute(sql`INSERT INTO config_change_logs(company_id,user_id,field_name,old_value,new_value) VALUES (${companyA}::uuid,'actor-a','branches.imssRegistroPatronal','{}',${JSON.stringify({branchId:branchA,registroPatronal:{token:"HIDDEN"}})}::jsonb)`);
 const body=await(await read()).json();expect(body.entries[0]).toMatchObject({before:{recorded:false,value:null},after:{recorded:false,value:null}});expect(JSON.stringify(body)).not.toContain("HIDDEN");
});
it("rejects contradictory legacy subjects and unrelated registration data",async()=>{
 await db.execute(sql`INSERT INTO config_change_logs(company_id,user_id,field_name,old_value,new_value) VALUES (${companyA}::uuid,'actor-a','branches.imssRegistroPatronal',${JSON.stringify({branchId:branchB,registroPatronal:null})}::jsonb,${JSON.stringify({branchId:branchA,registroPatronal:"C1234567890"})}::jsonb)`);
 expect((await(await read()).json()).entries).toHaveLength(2);
});
it("returns a safe error and recovers on retry",async()=>{
 await db.execute(sql`ALTER TABLE branches RENAME TO branches_hidden`);
 try{const failed=await read();expect(failed.status).toBe(500);expect(JSON.stringify(await failed.json())).not.toMatch(/SQL|HIDDEN|branches_hidden/i);}
 finally{await db.execute(sql`ALTER TABLE branches_hidden RENAME TO branches`);}
 expect((await read()).status).toBe(200);
});
it("distinguishes an empty own history and bounds results to the server tenant",async()=>{
 state.companyId=companyB;const body=await(await read(`branchId=${branchB}&companyId=${companyA}`)).json();expect(body.branch.id).toBe(branchB);expect(body.entries).toHaveLength(1);expect(body.entries[0].reason).toBe("Ajena");
 state.companyId=companyA;await db.execute(sql`TRUNCATE config_change_logs`);expect(await(await read()).json()).toMatchObject({entries:[],truncated:false});
});
it("distinguishes branch creation without a previous snapshot from an explicit cleared value",async()=>{
 await db.execute(sql`INSERT INTO config_change_logs(company_id,user_id,field_name,old_value,new_value) VALUES (${companyA}::uuid,'actor-a',${`branch:${branchA}:CREATE`},'null','{"imssRegistroPatronal":null,"inviteToken":"HIDDEN"}')`);
 const body=await(await read()).json();expect(body.entries[0]).toMatchObject({source:"BRANCHES",before:{recorded:false,value:null},after:{recorded:true,value:null}});expect(JSON.stringify(body)).not.toContain("HIDDEN");
});
it("uses descending event ID to resolve equal timestamps",async()=>{
 const ids=["ffffffff-0000-4000-8000-000000000001","ffffffff-0000-4000-8000-000000000002"];
 for(const id of ids)await db.execute(sql`INSERT INTO config_change_logs(id,company_id,user_id,field_name,old_value,new_value,performed_at) VALUES (${id}::uuid,${companyA}::uuid,'actor-a','branches.imssRegistroPatronal',${JSON.stringify({branchId:branchA,registroPatronal:null})}::jsonb,${JSON.stringify({branchId:branchA,registroPatronal:"D1234567890"})}::jsonb,'2030-01-01')`);
 expect((await(await read()).json()).entries.slice(0,2).map((entry:{id:string})=>entry.id)).toEqual([...ids].reverse());
});
it("fails closed when persisted profile lookup fails, before history reads",async()=>{
 state.role="ADMIN";const transaction=vi.spyOn(db,"transaction"),execute=vi.spyOn(db,"execute").mockImplementationOnce(()=>{throw Error("SQL HIDDEN");});
 const response=await read();expect(response.status).toBe(500);expect(transaction).not.toHaveBeenCalled();expect(JSON.stringify(await response.json())).not.toContain("HIDDEN");execute.mockRestore();
});
it.each(["PENDIENTE",""])("preserves recorded historical text %# even outside the current capture format",async historical=>{
 await db.execute(sql`INSERT INTO config_change_logs(company_id,user_id,field_name,old_value,new_value) VALUES (${companyA}::uuid,'actor-a','branches.imssRegistroPatronal',${JSON.stringify({branchId:branchA,registroPatronal:historical})}::jsonb,${JSON.stringify({branchId:branchA,registroPatronal:"Z1234567890"})}::jsonb)`);
 expect((await(await read()).json()).entries[0].before).toEqual({recorded:true,value:historical});
});
it("reads A then B with an RLS runtime role and leaves no tenant context on the reused connection",async()=>{
 await db.execute(sql`SET ROLE imss_history_reader`);
 try{
  const first=await read();expect(first.status).toBe(200);expect((await first.json()).entries).toHaveLength(2);
  state.companyId=companyB;const second=await read(`branchId=${branchB}`);expect(second.status).toBe(200);expect((await second.json()).entries).toHaveLength(1);
  const settings=await db.execute(sql`SELECT nullif(current_setting('app.current_company_id',true),'') AS tenant`);
  const rows=Array.isArray(settings)?settings:settings.rows;expect(rows[0].tenant).toBeNull();
 }finally{await db.execute(sql`RESET ROLE`);}
});
