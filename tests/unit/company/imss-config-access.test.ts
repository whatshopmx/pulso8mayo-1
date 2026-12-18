import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { NextRequest } from "next/server";
const companyA="aaaaaaaa-0000-4000-8000-000000000001",companyB="bbbbbbbb-0000-4000-8000-000000000001",branchId="cccccccc-0000-4000-8000-000000000001";
const state=vi.hoisted(()=>({authenticated:true,role:"ADMIN",companyId:"" as string|null,branchId:null as string|null,sessionProfile:undefined as string|null|undefined,failProfile:false,reads:[] as unknown[][],writes:[] as unknown[][],close:async()=>{}}));
vi.mock("@/lib/auth",()=>({auth:{api:{getSession:async()=>state.authenticated?{user:{id:"server-actor",role:state.role,companyId:state.companyId,branchId:state.branchId,email:"actor@example.invalid",functionalProfile:state.sessionProfile}}:null}}}));
vi.mock("next/headers",()=>({headers:async()=>new Headers()}));
vi.mock("@/lib/tenant-context",()=>({requireTenant:async()=>({id:state.companyId})}));
vi.mock("@/lib/services/compliance/imss-movement-service",()=>({ImssMovementService:{}}));
vi.mock("@/lib/services/compliance/imss-config-service",()=>({ImssConfigService:{
  getConfig:async(...args:unknown[])=>{state.reads.push(args);return{mode:"POR_CONFIGURAR",primaRiesgoTrabajo:null,branches:[],configuredCount:0};},
  updateConfig:async(...args:unknown[])=>{state.writes.push(args);return{updated:1,branches:[]};},
}}));
vi.mock("@/lib/db",async()=>{
  const {PGlite}=await import("@electric-sql/pglite"),{drizzle}=await import("drizzle-orm/pglite");
  const client=new PGlite(),native=drizzle(client);state.close=()=>client.close();
  return{db:{execute:(query:Parameters<typeof native.execute>[0])=>{if(state.failProfile)throw Error("synthetic profile query failure");return native.execute(query);}}};
});
import {db} from "@/lib/db";
import {GET,PATCH} from "@/app/api/imss/config/route";
beforeAll(async()=>{
  vi.stubEnv("DATABASE_URL","postgresql://unit.invalid/unused");
  await db.execute(sql`CREATE TABLE user_functional_profiles(user_id text NOT NULL, company_id uuid NOT NULL, profile text, PRIMARY KEY(user_id,company_id))`);
},60_000);
afterAll(async()=>{await state.close();vi.unstubAllEnvs();});
beforeEach(async()=>{
  state.authenticated=true;state.role="ADMIN";state.companyId=companyA;state.branchId=branchId;state.sessionProfile=undefined;state.failProfile=false;state.reads=[];state.writes=[];
  await db.execute(sql`DELETE FROM user_functional_profiles`);
});
const profile=(value:string|null,company=companyA)=>db.execute(sql`INSERT INTO user_functional_profiles(user_id,company_id,profile) VALUES ('server-actor',${company}::uuid,${value})`);
const get=(suffix="")=>GET(new NextRequest("http://test/api/imss/config"+suffix));
const patch=(extra:Record<string,unknown>={})=>PATCH(new NextRequest("http://test/api/imss/config",{method:"PATCH",headers:{"content-type":"application/json","x-company-id":companyB,"x-functional-profile":"RH"},body:JSON.stringify({reason:"Actualización de registro en fixture de autorización",branchUpdates:[{branchId,imssRegistroPatronal:"A1234567890"}],...extra})}));
it.each(["OWNER","SUPER_ADMIN","ADMIN"])("preserves corporate %s access and uses server actor/company",async role=>{
  state.role=role;expect((await get()).status).toBe(200);expect((await patch()).status).toBe(200);
  expect(state.writes).toEqual([[companyA,"server-actor",expect.objectContaining({branchUpdates:[{branchId,imssRegistroPatronal:"A1234567890"}]}),undefined]]);
  expect(state.reads).toEqual([[companyA,undefined,"server-actor"],[companyA,undefined,"server-actor"]]);
});
it.each(["FINANZAS","COMPRAS","RH"])("keeps %s read-only for branch registration using its persisted profile",async value=>{
  await profile(value);const response=await get();expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({canConfigure:false,permissions:{canConfigure:false}});
  expect((await patch({role:"OWNER",functionalProfile:"RH"})).status).toBe(403);expect(state.writes).toEqual([]);
});
it.each([null,"","INVALID"," "])("fails closed for persisted profile %s before reading business data",async value=>{
  await profile(value);expect((await get()).status).toBe(403);expect((await patch()).status).toBe(403);expect(state.reads).toEqual([]);expect(state.writes).toEqual([]);
});
it.each(["GERENTE","SUPERVISOR","READONLY"])("preserves %s read scope without granting configuration",async role=>{
  state.role=role;const response=await get();expect(response.status).toBe(200);expect((await response.json()).canConfigure).toBe(false);
  expect(state.reads).toEqual([[companyA,role==="READONLY"?undefined:branchId,"server-actor"]]);expect((await patch()).status).toBe(403);expect(state.writes).toEqual([]);
});
it.each(["GERENTE","SUPERVISOR"])("rejects unassigned %s scope",async role=>{
  state.role=role;state.branchId=null;expect((await get()).status).toBe(403);expect((await patch()).status).toBe(403);expect(state.reads).toEqual([]);
});
it("returns 401 without a session and 403 without a company",async()=>{
  state.authenticated=false;expect((await get()).status).toBe(401);expect((await patch()).status).toBe(401);
  state.authenticated=true;state.companyId=null;expect((await get()).status).toBe(403);expect((await patch()).status).toBe(403);expect(state.reads).toEqual([]);expect(state.writes).toEqual([]);
});
it("lets the client reduce branch scope but never expand it",async()=>{
  state.role="GERENTE";expect((await get(`?branchId=${branchId}`)).status).toBe(200);
  expect((await get(`?branchId=${companyB}`)).status).toBe(403);expect(state.reads).toHaveLength(1);
});
it("does not load a functional profile belonging to a different company",async()=>{
  await profile("FINANZAS",companyB);const response=await get(`?companyId=${companyB}`);expect(response.status).toBe(200);expect((await response.json()).canConfigure).toBe(true);expect(state.reads).toEqual([[companyA,undefined,"server-actor"]]);
});
it("persisted invalid profile overrides a stale valid session claim",async()=>{
  state.sessionProfile="RH";await profile("UNKNOWN");expect((await get()).status).toBe(403);expect((await patch()).status).toBe(403);expect(state.reads).toEqual([]);expect(state.writes).toEqual([]);
});
it("propagates profile-store failure as 500 without business reads or writes",async()=>{
  state.failProfile=true;expect((await get()).status).toBe(500);expect((await patch()).status).toBe(500);expect(state.reads).toEqual([]);expect(state.writes).toEqual([]);
});
