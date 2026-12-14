import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
const state = vi.hoisted(() => ({ close: async () => {}, tenantId:"aaaaaaaa-0000-4000-8000-000000000001",authenticated:true,
  user:{role:"OWNER"} as {role:string;functionalProfile?:string|null} }));
vi.mock("@/lib/db",async()=>{
  const {PGlite}=await import("@electric-sql/pglite"); const {drizzle}=await import("drizzle-orm/pglite");
  const client=new PGlite(); state.close=()=>client.close(); return {db:drizzle(client)};
});
vi.mock("@/lib/api/with-auth",async original=>{
  const actual=await original<typeof import("@/lib/api/with-auth")>(); const {ApiError}=await import("@/lib/api/error");
  return {...actual,requireRoleAuth:async(roles:string[])=>{
    if(!state.authenticated)throw ApiError.unauthorized();
    if(!roles.includes(state.user.role))throw ApiError.forbidden();
    return {tenantId:state.tenantId,user:state.user};
  }};
});
import {db} from "@/lib/db";
import {GET} from "@/app/api/company/history/route";
const companyA="aaaaaaaa-0000-4000-8000-000000000001",companyB="bbbbbbbb-0000-4000-8000-000000000001";
const read=(query="")=>GET(new Request(`http://localhost/api/company/history${query}`));
beforeAll(async()=>{
  await db.execute(sql`CREATE TABLE users (id text PRIMARY KEY,company_id uuid,name text,email text)`);
  await db.execute(sql`INSERT INTO users VALUES ('actor-a',${companyA},'Ana','private-a@example.test'),('actor-b',${companyB},'Persona B','private-b@example.test')`);
  await db.execute(sql`CREATE TABLE config_change_logs (id uuid DEFAULT gen_random_uuid() PRIMARY KEY,company_id uuid,user_id text,field_name text,old_value jsonb,new_value jsonb,reason text,performed_at timestamp)`);
  await db.execute(sql`INSERT INTO config_change_logs(company_id,user_id,field_name,old_value,new_value,reason,performed_at) VALUES
    (${companyA},'actor-a','company.name','"A"','"Nuevo A"','Cambio de nombre','2026-12-13 10:00:00'),
    (${companyA},'actor-b','company.taxId',NULL,'"RFC-A"',NULL,'2026-12-13 09:00:00'),
    (${companyA},'actor-a','vatRatePercent','16','8','Solo configuración','2026-12-13 11:00:00'),
    (${companyA},'actor-a','recipe_consumption_policy:other','{}','{"secret":"not-company"}','Otra operación','2026-12-13 12:00:00'),
    (${companyB},'actor-b','company.name','"B"','"Nuevo B"','Cambio B','2026-12-13 13:00:00')`);
},60_000);
afterAll(()=>state.close());
beforeEach(()=>{vi.restoreAllMocks();state.tenantId=companyA;state.user={role:"OWNER"};state.authenticated=true;});
it("limits to own company profile fields and masks foreign author PII",async()=>{
  const response=await read();expect(response.status).toBe(200);const {data}=await response.json();
  expect(data).toHaveLength(2);expect(data[0]).toMatchObject({fieldName:"company.name",oldValue:"A",newValue:"Nuevo A",userName:"Ana",reason:"Cambio de nombre"});
  expect(data[1]).toMatchObject({fieldName:"company.taxId",reason:null,userName:null});
  expect(JSON.stringify(data)).not.toMatch(/private-|Persona B|not-company|Solo configuración|Nuevo B/);
});
it.each(["FINANZAS","COMPRAS","RH"])("preserves existing company read authority for %s without exposing config history",async functionalProfile=>{
  state.user={role:"ADMIN",functionalProfile}; const response=await read();expect(response.status).toBe(200);
  expect((await response.json()).data).toHaveLength(2);
});
it.each([{role:"GERENTE"},{role:"EMPLEADO"},{role:"SUPERVISOR"},{role:"ADMIN",functionalProfile:"INVALID"}])("denies unauthorized caller before select %j",async user=>{
  state.user=user;const select=vi.spyOn(db,"select");expect((await read()).status).toBe(403);expect(select).not.toHaveBeenCalled();
});
it("rejects missing session before selecting",async()=>{
  state.authenticated=false;const select=vi.spyOn(db,"select");expect((await read()).status).toBe(401);expect(select).not.toHaveBeenCalled();
});
it("ignores foreign company query and uses session company",async()=>{
  state.tenantId=companyB;const {data}=await(await read(`?companyId=${companyA}`)).json();expect(data).toHaveLength(1);expect(data[0].reason).toBe("Cambio B");
});
it.each(["0","101","abc","1.5",""])("rejects invalid limit %s",async limit=>{expect((await read(`?limit=${limit}`)).status).toBe(400);});
it("bounds and orders the recent history",async()=>{
  const {data}=await(await read("?limit=1")).json();expect(data).toHaveLength(1);expect(data[0].fieldName).toBe("company.name");
});
it("reports read failure and recovers on next request",async()=>{
  const quiet=vi.spyOn(console,"error").mockImplementation(()=>{});
  const select=vi.spyOn(db,"select").mockImplementationOnce(()=>{throw Error("synthetic company history failure");});
  try{const failed=await read();expect(failed.status).toBe(500);expect((await failed.json()).data).toBeUndefined();select.mockRestore();expect((await read()).status).toBe(200);}
  finally{quiet.mockRestore();select.mockRestore();}
});
