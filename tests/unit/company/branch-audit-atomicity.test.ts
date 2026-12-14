import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getTableConfig } from "drizzle-orm/pg-core";
import { eq, sql } from "drizzle-orm";
const state=vi.hoisted(()=>({close:async()=>{}}));
vi.mock("@/lib/db",async()=>{
  const {PGlite}=await import("@electric-sql/pglite");const {drizzle}=await import("drizzle-orm/pglite");
  const schema=await import("@/lib/db/schema");const client=new PGlite();state.close=()=>client.close();return {db:drizzle(client,{schema})};
});
import {db} from "@/lib/db";
import {branches,companies,users,configChangeLogs} from "@/lib/db/schema";
import {createAuditedBranch,updateAuditedBranch,deactivateAuditedBranch} from "@/lib/services/branch-audit-service";
import {branchCreationId} from "@/lib/company/branch-audit-contract";
const companyA="aaaaaaaa-0000-4000-8000-000000000001",companyB="bbbbbbbb-0000-4000-8000-000000000001";
const branchId="cccccccc-0000-4000-8000-000000000001";
const actorId="dddddddd-0000-4000-8000-000000000001",managerId="eeeeeeee-0000-4000-8000-000000000001",foreignId="ffffffff-0000-4000-8000-000000000001";
const audit={actorId,reason:"Revisión de configuración de sucursal"};
beforeAll(async()=>{
  for(const table of [companies,users,branches,configChangeLogs]){
    const config=getTableConfig(table);const columns=config.columns.map(column=>{
      const raw=column.getSQLType(),type=/^(uuid|text|boolean|integer|numeric|timestamp|jsonb|varchar)/.test(raw)?raw:"text";
      let suffix=column.name==="id"?" PRIMARY KEY DEFAULT gen_random_uuid()":"";
      if(["invite_token","manager_invite_token"].includes(column.name))suffix=" DEFAULT gen_random_uuid()";
      if(["created_at","performed_at"].includes(column.name))suffix=" DEFAULT clock_timestamp()";
      if(column.name==="active")suffix=" DEFAULT true";
      if(column.name==="ownership_type")suffix=" DEFAULT 'OWNED'";
      if(column.name==="branch_type")suffix=" DEFAULT 'STORE'";
      if(column.name==="timezone")suffix=" DEFAULT 'America/Mexico_City'";
      return `"${column.name}" ${type}${suffix}`;
    });await db.execute(sql.raw(`CREATE TABLE "${config.name}" (${columns.join(",")})`));
  }
},60_000);
afterAll(()=>state.close());
beforeEach(async()=>{
  await db.execute(sql`DROP TRIGGER IF EXISTS reject_branch_audit ON config_change_logs`);
  await db.execute(sql`TRUNCATE branches,companies,users,config_change_logs`);
  await db.execute(sql`INSERT INTO companies(id,name) VALUES (${companyA},'A'),(${companyB},'B')`);
  await db.execute(sql`INSERT INTO users(id,company_id,name,email,role) VALUES (${actorId},${companyA},'Autor','owner@example.invalid','OWNER'),(${managerId},${companyA},'Gerente','manager@example.invalid','GERENTE'),(${foreignId},${companyB},'Ajeno','foreign@example.invalid','OWNER')`);
  await db.execute(sql`INSERT INTO branches(id,company_id,name,manager_id) VALUES (${branchId},${companyA},'Original',${managerId})`);
});
const read=async()=>({branch:(await db.select().from(branches).where(eq(branches.id,branchId)))[0],logs:await db.select().from(configChangeLogs)});
it("audits actual public changes with own actor and no invitation tokens; repeats are no-ops",async()=>{
  await updateAuditedBranch(companyA,branchId,{name:"Nuevo",managerId:actorId},{...audit,reason:`  ${audit.reason}  `});
  const {branch,logs}=await read();expect(branch).toMatchObject({name:"Nuevo",managerId:actorId});expect(logs).toHaveLength(1);
  expect(logs[0]).toMatchObject({companyId:companyA,userId:actorId,fieldName:`branch:${branchId}:UPDATE`,reason:audit.reason,oldValue:{name:"Original",managerId},newValue:{name:"Nuevo",managerId:actorId}});
  expect(logs[0].performedAt).toBeInstanceOf(Date);
  expect(JSON.stringify(logs)).not.toContain(branch.inviteToken);expect(JSON.stringify(logs)).not.toContain(branch.managerInviteToken);
  await updateAuditedBranch(companyA,branchId,{name:"Nuevo",managerId:actorId},audit);expect((await read()).logs).toHaveLength(1);
});
it.each([undefined,null,"", "   ", "abc", "x".repeat(1001)])("rejects invalid reason %s without state changes",async reason=>{
  await expect(updateAuditedBranch(companyA,branchId,{name:"Mal"},{actorId,reason:reason as string})).rejects.toThrow();
  expect((await read()).branch.name).toBe("Original");expect((await read()).logs).toEqual([]);
});
it("blocks foreign subject, actor and manager without mutation",async()=>{
  await expect(updateAuditedBranch(companyB,branchId,{name:"Cross"},{actorId:foreignId,reason:audit.reason})).rejects.toMatchObject({statusCode:404});
  await expect(updateAuditedBranch(companyA,branchId,{name:"Cross"},{actorId:foreignId,reason:audit.reason})).rejects.toMatchObject({statusCode:400});
  await expect(updateAuditedBranch(companyA,branchId,{managerId:foreignId},audit)).rejects.toMatchObject({statusCode:400});
  expect((await read()).branch.name).toBe("Original");expect((await read()).logs).toEqual([]);
});
it("enforces final franchise responsibility and clears it on conversion to owned",async()=>{
  await expect(updateAuditedBranch(companyA,branchId,{ownershipType:"FRANCHISE"},audit)).rejects.toThrow();
  await updateAuditedBranch(companyA,branchId,{ownershipType:"FRANCHISE",franchiseeUserId:actorId},audit);
  await expect(updateAuditedBranch(companyA,branchId,{franchiseeUserId:null},audit)).rejects.toThrow();
  expect((await read()).branch.franchiseeUserId).toBe(actorId);
  await updateAuditedBranch(companyA,branchId,{ownershipType:"OWNED"},audit);
  expect((await read()).branch.franchiseeUserId).toBeNull();expect((await read()).logs).toHaveLength(2);
});
it("rolls back edit and deactivation on audit failure, permits retry and deactivates only once",async()=>{
  await db.execute(sql`CREATE OR REPLACE FUNCTION reject_branch_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic branch audit failure'; END $$`);
  await db.execute(sql`CREATE TRIGGER reject_branch_audit BEFORE INSERT ON config_change_logs FOR EACH ROW EXECUTE FUNCTION reject_branch_audit()`);
  await expect(updateAuditedBranch(companyA,branchId,{name:"Failed"},audit)).rejects.toThrow();
  await expect(deactivateAuditedBranch(companyA,branchId,audit)).rejects.toThrow();
  expect((await read()).branch).toMatchObject({name:"Original",active:true});expect((await read()).logs).toEqual([]);
  await db.execute(sql`DROP TRIGGER reject_branch_audit ON config_change_logs`);
  await deactivateAuditedBranch(companyA,branchId,audit);await deactivateAuditedBranch(companyA,branchId,audit);
  expect((await read()).branch.active).toBe(false);expect((await read()).logs).toHaveLength(1);
  expect((await read()).logs[0]).toMatchObject({fieldName:`branch:${branchId}:DEACTIVATE`,oldValue:{active:true},newValue:{active:false}});
});
it("preserves a before/after chain for serialized edits",async()=>{
  await Promise.all([updateAuditedBranch(companyA,branchId,{name:"Primero"},audit),updateAuditedBranch(companyA,branchId,{name:"Segundo"},audit)]);
  const {branch,logs}=await read();expect(logs).toHaveLength(2);
  const first=logs.find(row=>(row.oldValue as {name:string}).name==="Original")!;
  const second=logs.find(row=>(row.oldValue as {name:string}).name===(first.newValue as {name:string}).name)!;
  expect((second.newValue as {name:string}).name).toBe(branch.name);expect(second.performedAt.getTime()).toBeGreaterThanOrEqual(first.performedAt.getTime());
});
const requestId="11111111-0000-4000-8000-000000000001";
const createInput={name:"Sucursal nueva",timezone:"America/Mexico_City",managerId};
it("creates once per company/request and audits a public creation snapshot",async()=>{
  const [first,retry]=await Promise.all([createAuditedBranch(companyA,createInput,audit,requestId),createAuditedBranch(companyA,createInput,audit,requestId)]);
  expect(first.id).toBe(branchCreationId(companyA,requestId));expect(retry.id).toBe(first.id);expect([first.replayed,retry.replayed].sort()).toEqual([false,true]);
  const logs=await db.select().from(configChangeLogs);expect(logs).toHaveLength(1);
  expect(logs[0]).toMatchObject({companyId:companyA,userId:actorId,fieldName:`branch:${first.id}:CREATE`,oldValue:null,newValue:{name:createInput.name,active:true,ownershipType:"OWNED"},reason:audit.reason});
  expect(JSON.stringify(logs)).not.toMatch(/inviteToken|managerInviteToken|example.invalid/);
  await expect(createAuditedBranch(companyA,{...createInput,name:"Otro"},audit,requestId)).rejects.toMatchObject({statusCode:409});
  await expect(createAuditedBranch(companyA,createInput,{...audit,actorId:managerId},requestId)).rejects.toMatchObject({statusCode:409});
  await expect(createAuditedBranch(companyA,createInput,{...audit,reason:"Otro motivo"},requestId)).rejects.toMatchObject({statusCode:409});
  expect(await db.select().from(configChangeLogs)).toHaveLength(1);
});
it("does not resurrect or overwrite a branch when replaying its original creation",async()=>{
  const first=await createAuditedBranch(companyA,createInput,audit,requestId);
  await updateAuditedBranch(companyA,first.id,{name:"Nombre posterior"},audit);await deactivateAuditedBranch(companyA,first.id,audit);
  const replay=await createAuditedBranch(companyA,createInput,audit,requestId);
  expect(replay).toMatchObject({id:first.id,name:"Nombre posterior",active:false,replayed:true});
  expect(await db.select().from(configChangeLogs)).toHaveLength(3);
});
it("rolls back creation and its audit, then retries the same request successfully",async()=>{
  await db.execute(sql`CREATE OR REPLACE FUNCTION reject_branch_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic branch audit failure'; END $$`);
  await db.execute(sql`CREATE TRIGGER reject_branch_audit BEFORE INSERT ON config_change_logs FOR EACH ROW EXECUTE FUNCTION reject_branch_audit()`);
  await expect(createAuditedBranch(companyA,createInput,audit,requestId)).rejects.toThrow();
  expect(await db.select().from(branches).where(eq(branches.id,branchCreationId(companyA,requestId)))).toEqual([]);
  expect(await db.select().from(configChangeLogs)).toEqual([]);
  await db.execute(sql`DROP TRIGGER reject_branch_audit ON config_change_logs`);
  expect((await createAuditedBranch(companyA,createInput,audit,requestId)).id).toBe(branchCreationId(companyA,requestId));
});
it("separates the same request between companies and rejects foreign responsibilities",async()=>{
  await expect(createAuditedBranch(companyA,{...createInput,managerId:foreignId},audit,requestId)).rejects.toMatchObject({statusCode:400});
  const a=await createAuditedBranch(companyA,createInput,audit,requestId);
  const b=await createAuditedBranch(companyB,{...createInput,managerId:null},{...audit,actorId:foreignId},requestId);
  expect(a.id).not.toBe(b.id);expect(b.companyId).toBe(companyB);
  expect(await db.select().from(configChangeLogs)).toHaveLength(2);
});
