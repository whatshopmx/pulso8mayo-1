import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  ctx: {userId:"manager",userRole:"GERENTE",userCompanyId:"company",userBranchId:undefined as string|null|undefined},
  rows: [{id:"employee",branchId:"branch"}] as Array<{id:string;branchId:string|null}>,
  select:vi.fn(), balance:vi.fn(), submit:vi.fn(),
}));
vi.mock("@/lib/rbac/abac",()=>({requirePermissionApi:async()=>({ctx:mocks.ctx})}));
vi.mock("@/lib/db",()=>({db:{select:mocks.select}}));
vi.mock("@/lib/services/mental-health-leave-integration-service",()=>({getMentalHealthLeaveBalance:mocks.balance,submitMentalHealthLeaveRequest:mocks.submit}));
import { GET, POST } from "@/app/api/labor/mental-health-leave/route";

beforeEach(()=>{
  vi.clearAllMocks();mocks.ctx={userId:"manager",userRole:"GERENTE",userCompanyId:"company",userBranchId:undefined};
  mocks.rows=[{id:"employee",branchId:"branch"}];
  mocks.select.mockImplementation(()=>({from:()=>({where:()=>({limit:async()=>mocks.rows})})}));
  mocks.balance.mockResolvedValue({remainingDays:7});mocks.submit.mockResolvedValue({id:"request"});
});
it.each([undefined,null])("does not widen a manager's scope without an assigned branch (%s)",async branch=>{
  mocks.ctx.userBranchId=branch;
  const response=await GET(new NextRequest("http://localhost/api/labor/mental-health-leave?userId=employee"));
  expect(response.status).toBe(403);expect(mocks.balance).not.toHaveBeenCalled();
});
it("retains access to one's own balance without a branch",async()=>{
  const response=await GET(new NextRequest("http://localhost/api/labor/mental-health-leave"));
  expect(response.status).toBe(200);expect(mocks.select).not.toHaveBeenCalled();
  expect(mocks.balance).toHaveBeenCalledWith("company","manager",expect.any(Number));
});
it("retains the assigned-branch boundary and rejects foreign employees",async()=>{
  mocks.ctx.userBranchId="branch";
  expect((await GET(new NextRequest("http://localhost/api/labor/mental-health-leave?userId=employee"))).status).toBe(200);
  mocks.rows=[];
  expect((await GET(new NextRequest("http://localhost/api/labor/mental-health-leave?userId=foreign"))).status).toBe(404);
});
it("rejects requests for another employee when the manager has no branch",async()=>{
  const response=await POST(new NextRequest("http://localhost/api/labor/mental-health-leave",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({userId:"employee",startDate:"2026-12-25",daysRequested:1})}));
  expect(response.status).toBe(403);expect(mocks.submit).not.toHaveBeenCalled();
});
