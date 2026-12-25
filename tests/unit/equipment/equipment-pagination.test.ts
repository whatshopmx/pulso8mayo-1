import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ role: "ADMIN", branchId: null as string | null, page: vi.fn(), legacy: vi.fn(), branch: vi.fn() }));
vi.mock("@/lib/tenant-context", () => ({ requireAuth: async () => ({user:{id:"actor",role:mocks.role,branchId:mocks.branchId}}), requireTenant: async () => ({id:"company",branchId:null}) }));
vi.mock("@/lib/branch-scope", async original => ({...await original<typeof import("@/lib/branch-scope")>(), assertBranchOfCompany:mocks.branch}));
vi.mock("@/lib/services/equipment-service", () => ({equipmentService:{getEquipmentPage:mocks.page,getEquipmentByScope:mocks.legacy}}));
import { GET } from "@/app/api/equipment/route";
const send = (query="") => GET(new NextRequest("http://localhost/api/equipment?"+query));
beforeEach(()=>{ vi.clearAllMocks(); mocks.role="ADMIN"; mocks.branchId=null; mocks.legacy.mockResolvedValue([{id:"legacy"}]); mocks.page.mockResolvedValue({items:[],total:0,page:1,pageSize:25}); });
it("retains the full array contract for selectors",async()=>{
  expect((await (await send()).json()).data).toEqual([{id:"legacy"}]); expect(mocks.page).not.toHaveBeenCalled();
});
it("applies search and filters within the user's fixed branch",async()=>{
  mocks.role="GERENTE"; mocks.branchId="assigned";
  expect((await send("paginated=true&page=2&pageSize=20&q=Horno&status=ACTIVE&branchId=other")).status).toBe(200);
  expect(mocks.page).toHaveBeenCalledWith({companyId:"company",scope:{kind:"BRANCH",branchId:"assigned"},filters:{status:"ACTIVE",type:undefined,search:"Horno"},page:2,pageSize:20});
});
it.each(["page=2","paginated=true&page=0","paginated=true&pageSize=101","paginated=true&page=2junk","paginated=maybe"])("rejects invalid pagination %s",async query=>{
  expect((await send(query)).status).toBe(400); expect(mocks.page).not.toHaveBeenCalled(); expect(mocks.legacy).not.toHaveBeenCalled();
});
