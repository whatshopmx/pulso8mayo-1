import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
const state=vi.hoisted(()=>({close:async()=>{},tenantId:"aaaaaaaa-0000-4000-8000-000000000001",authenticated:true,user:{role:"OWNER"} as {role:string;functionalProfile?:string|null}}));
vi.mock("@/lib/db",async()=>{const {PGlite}=await import("@electric-sql/pglite");const {drizzle}=await import("drizzle-orm/pglite");const client=new PGlite();state.close=()=>client.close();return {db:drizzle(client)};});
vi.mock("@/lib/api/with-auth",async original=>{
  const actual=await original<typeof import("@/lib/api/with-auth")>();const {ApiError}=await import("@/lib/api/error");
  return {...actual,requireRoleAuth:async(roles:string[])=>{if(!state.authenticated)throw ApiError.unauthorized();if(!roles.includes(state.user.role))throw ApiError.forbidden();return {tenantId:state.tenantId,user:state.user};}};
});
import {db} from "@/lib/db";
import {GET} from "@/app/api/branches/[id]/history/route";
const companyA="aaaaaaaa-0000-4000-8000-000000000001",companyB="bbbbbbbb-0000-4000-8000-000000000001";
const branchA="cccccccc-0000-4000-8000-000000000001",branchB="dddddddd-0000-4000-8000-000000000001";
const read=(query="",id=branchA)=>GET(new Request(`http://localhost/api/branches/${id}/history${query}`),{params:Promise.resolve({id})});
beforeAll(async()=>{
  await db.execute(sql`CREATE TABLE users(id text PRIMARY KEY,company_id uuid,name text,email text)`);
  await db.execute(sql`INSERT INTO users VALUES ('own',${companyA},'Ana','private-own@example.invalid'),('foreign',${companyB},'Persona ajena','private-foreign@example.invalid')`);
  await db.execute(sql`CREATE TABLE branches(id uuid PRIMARY KEY,company_id uuid,active boolean)`);
  await db.execute(sql`INSERT INTO branches VALUES (${branchA},${companyA},false),(${branchB},${companyB},true)`);
  await db.execute(sql`CREATE TABLE config_change_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),company_id uuid,user_id text,field_name text,old_value jsonb,new_value jsonb,reason text,performed_at timestamp)`);
  await db.execute(sql`INSERT INTO config_change_logs(company_id,user_id,field_name,old_value,new_value,reason,performed_at) VALUES
    (${companyA},'own',${`branch:${branchA}:UPDATE`},'{"name":"Anterior","managerId":"foreign","inviteToken":"private-token"}','{"name":"Nuevo","managerId":"own","location":{"latitude":1,"secret":"private-location"}}','Cambio propio','2026-12-13 10:00:00'),
    (${companyA},'foreign',${`branch:${branchA}:DEACTIVATE`},'{"active":true}','{"active":false}',NULL,'2026-12-13 11:00:00'),
    (${companyA},'own',${`branch:${branchB}:UPDATE`},NULL,'{"name":"Otra sucursal"}','No sujeto','2026-12-13 12:00:00'),
    (${companyB},'foreign',${`branch:${branchA}:UPDATE`},NULL,'{"name":"Otra empresa"}','No empresa','2026-12-13 13:00:00'),
    (${companyA},'own','company.name','"A"','"B"','No dominio','2026-12-13 14:00:00')`);
},60_000);
afterAll(()=>state.close());
beforeEach(()=>{vi.restoreAllMocks();state.tenantId=companyA;state.user={role:"OWNER"};state.authenticated=true;});
it("reads own inactive subject, limits actions and reprojects stored JSON without private metadata",async()=>{
  const response=await read();expect(response.status).toBe(200);const {data}=await response.json();expect(data.entries).toHaveLength(2);
  expect(data.entries[0]).toMatchObject({fieldName:`branch:${branchA}:DEACTIVATE`,userName:null,reason:null,oldValue:{active:true},newValue:{active:false}});
  expect(data.people).toEqual({own:"Ana",foreign:null});
  expect(JSON.stringify(data)).not.toMatch(/private|Persona ajena|Otra sucursal|Otra empresa|No dominio/);
});
it.each([{role:"GERENTE"},{role:"EMPLEADO"},{role:"ADMIN",functionalProfile:"FINANZAS"},{role:"ADMIN",functionalProfile:"COMPRAS"},{role:"ADMIN",functionalProfile:"RH"},{role:"ADMIN",functionalProfile:"INVALID"}])("denies unauthorized history before selecting %j",async user=>{
  state.user=user;const select=vi.spyOn(db,"select");expect((await read()).status).toBe(403);expect(select).not.toHaveBeenCalled();
});
it("rejects missing session",async()=>{state.authenticated=false;expect((await read()).status).toBe(401);});
it("rejects foreign subject even when query attempts to override tenant",async()=>{
  expect((await read(`?companyId=${companyB}`,branchB)).status).toBe(404);
  state.tenantId=companyB;expect((await read(`?companyId=${companyA}`)).status).toBe(404);
});
it.each(["0","101","abc","1.5",""])("rejects invalid limit %s",async limit=>{expect((await read(`?limit=${limit}`)).status).toBe(400);});
it("accepts canonical subject case and bounds descending results",async()=>{
  const response=await read("?limit=1",branchA.toUpperCase());expect(response.status).toBe(200);const {data}=await response.json();expect(data.entries).toHaveLength(1);expect(data.entries[0].reason).toBeNull();
});
it("reports query failure and recovers",async()=>{
  const quiet=vi.spyOn(console,"error").mockImplementation(()=>{});const select=vi.spyOn(db,"select").mockImplementationOnce(()=>{throw Error("synthetic branch history failure");});
  try{expect((await read()).status).toBe(500);select.mockRestore();expect((await read()).status).toBe(200);}finally{quiet.mockRestore();select.mockRestore();}
});
