import { afterEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET, POST } from "@/app/api/finance/treasury/cash-sources/route";

const mock = vi.hoisted(()=>({
  role:"OWNER", branch:"34b94fd4-4235-4cb9-a991-ec7cc38a146e",
  db:vi.fn(async (_scope,fn)=>fn({execute:async()=>({rows:[]})})),
}));
vi.mock("@/lib/rbac/abac",()=>({requirePermissionApi:async()=>({ctx:{
  userRole:mock.role,userCompanyId:"tenant",userId:"owner",userBranchId:mock.branch,
}})}));
vi.mock("@/lib/db/tenant-context",()=>({withCompanyContext:mock.db}));
vi.mock("@/lib/branch-scope",()=>({assertBranchOfCompany:vi.fn(),resolveBranchScope:()=>({kind:"BRANCH",branchId:mock.branch})}));

function request(branch=mock.branch, body?:object){
  return new NextRequest("https://localhost/api/finance/treasury/cash-sources?branchId="+branch,
    body?{method:"POST",body:JSON.stringify(body)}:{});
}
afterEach(()=>{mock.role="OWNER";vi.unstubAllEnvs();vi.clearAllMocks()});
it("is disabled by default",async()=>{
  vi.stubEnv("NEXT_PUBLIC_TREASURY_CASH_CONFIG","0");
  expect((await GET(request())).status).toBe(404);
  expect(mock.db).not.toHaveBeenCalled();
});
it("uses tenant, actor and branch from authenticated scope",async()=>{
  vi.stubEnv("NEXT_PUBLIC_TREASURY_CASH_CONFIG","1");
  expect((await GET(request())).status).toBe(200);
  expect(mock.db).toHaveBeenCalledWith({companyId:"tenant",branchId:mock.branch,actorId:"owner"},expect.any(Function));
});
it("rejects foreign branches, forged company and read-only actors",async()=>{
  vi.stubEnv("NEXT_PUBLIC_TREASURY_CASH_CONFIG","1");
  const payload={action:"disable",sourceId:mock.branch};
  expect((await POST(request(crypto.randomUUID(),payload))).status).toBe(403);
  expect((await POST(request(mock.branch,{...payload,companyId:"foreign"}))).status).toBe(400);
  mock.role="GERENTE";
  expect((await POST(request(mock.branch,payload))).status).toBe(403);
  expect(mock.db).not.toHaveBeenCalled();
});
