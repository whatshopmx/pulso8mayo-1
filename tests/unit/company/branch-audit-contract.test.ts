import { expect, it } from "vitest";
import { BRANCH_AUDIT_FIELDS, branchAuditKey, branchAuditSnapshot, branchCreationId, sameBranchAuditSnapshot } from "@/lib/company/branch-audit-contract";
const companyA = "aaaaaaaa-0000-4000-8000-000000000001", companyB = "bbbbbbbb-0000-4000-8000-000000000001";
const requestId = "cccccccc-0000-4000-8000-000000000001";
it("projects only editable business fields and excludes tokens/identity/embedded private JSON", () => {
  const row = { id:requestId,companyId:companyA,name:"Sucursal",inviteToken:"private-invite",managerInviteToken:"private-manager",
    manager:{email:"private@example.test"},operatingHours:{monday:{open:"09:00",close:"18:00",isOpen:true,inviteToken:"private-hour"},secret:"private-day"},
    location:{latitude:19.43,longitude:-99.13,token:"private-location"},createdAt:"private-time" };
  const snapshot = branchAuditSnapshot(row);
  expect(Object.keys(snapshot)).toEqual([...BRANCH_AUDIT_FIELDS]);
  expect(snapshot.operatingHours).toEqual({monday:{open:"09:00",close:"18:00",isOpen:true}});
  expect(snapshot.location).toEqual({latitude:19.43,longitude:-99.13});
  expect(JSON.stringify(snapshot)).not.toMatch(/private|companyId|createdAt|inviteToken/);
});
it("compares public state independently of JSON key order and private row metadata", () => {
  const left = {name:"A",operatingHours:{monday:{open:"09:00",isOpen:true},friday:{isOpen:false}},location:{latitude:1,longitude:2},inviteToken:"old"};
  const right = {location:{longitude:2,latitude:1},operatingHours:{friday:{isOpen:false},monday:{isOpen:true,open:"09:00"}},name:"A",inviteToken:"new"};
  expect(sameBranchAuditSnapshot(left,right)).toBe(true);
  expect(sameBranchAuditSnapshot(left,{...right,name:"B"})).toBe(false);
});
it.each(["managerId","franchiseeUserId","ownershipType","active","imssRegistroPatronal"])("does not ignore material change to %s",field=>{
  expect(sameBranchAuditSnapshot({[field]:null},{[field]:field==="active"?false:"changed"})).toBe(false);
});
it("normalizes absent fields and preserves explicit null/false without carrying arbitrary nested objects",()=>{
  expect(branchAuditSnapshot({active:false,operatingHours:{monday:{open:{token:"private"}}},location:null})).toMatchObject({active:false,location:null,operatingHours:{monday:{open:null}}});
  expect(branchAuditSnapshot({name:{token:"private"}}).name).toBeNull();
  expect(sameBranchAuditSnapshot({}, {name:null})).toBe(true);
});
it.each(["CREATE","UPDATE","DEACTIVATE"] as const)("identifies subject and action %s with canonical UUID",action=>{
  expect(branchAuditKey(requestId.toUpperCase(),action)).toBe(`branch:${requestId}:${action}`);
});
it.each(["", "not-an-id", companyA+":UPDATE"])("rejects invalid subject %s",id=>{expect(()=>branchAuditKey(id,"UPDATE")).toThrow();});
it("keeps creation identity stable for retry and separated by company and request",()=>{
  expect(branchCreationId(companyA,requestId)).toBe(branchCreationId(companyA.toUpperCase(),requestId.toUpperCase()));
  expect(branchCreationId(companyA,requestId)).not.toBe(branchCreationId(companyB,requestId));
  expect(branchCreationId(companyA,requestId)).not.toBe(branchCreationId(companyA,companyB));
  expect(()=>branchCreationId("bad",requestId)).toThrow();
});
