import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks=vi.hoisted(()=>({create:vi.fn(),update:vi.fn(),deactivate:vi.fn(),get:vi.fn(),list:vi.fn(),authenticated:true,
  user:{id:"owner-a",role:"OWNER",functionalProfile:undefined,branchId:"cccccccc-0000-4000-8000-000000000001"} as {id:string;role:string;functionalProfile?:string;branchId:string|null}}));
const companyId="aaaaaaaa-0000-4000-8000-000000000001",branchId="cccccccc-0000-4000-8000-000000000001",requestId="dddddddd-0000-4000-8000-000000000001";
vi.mock("@/lib/api/with-auth",async original=>{
  const actual=await original<typeof import("@/lib/api/with-auth")>();const {ApiError}=await import("@/lib/api/error");
  const auth=async()=>{if(!mocks.authenticated)throw ApiError.unauthorized();return {user:mocks.user,tenantId:"aaaaaaaa-0000-4000-8000-000000000001",branchId:mocks.user.branchId};};
  return {...actual,requireTenantAuth:auth,requireRoleAuth:async(roles:string[])=>{const value=await auth();if(!roles.includes(value.user.role))throw ApiError.forbidden();return value;}};
});
vi.mock("@/lib/services/branch-audit-service",()=>({createAuditedBranch:mocks.create,updateAuditedBranch:mocks.update,deactivateAuditedBranch:mocks.deactivate}));
vi.mock("@/lib/services/branch-service",()=>({BranchService:{getBranch:mocks.get,listBranches:mocks.list}}));
import { GET as list, POST } from "@/app/api/branches/route";
import { GET, PATCH, DELETE } from "@/app/api/branches/[id]/route";
const params={params:Promise.resolve({id:branchId})};
const req=(method:string,data?:unknown)=>new NextRequest(`http://localhost/api/branches/${branchId}?companyId=foreign`,{method,...(data===undefined?{}:{body:JSON.stringify(data)})});
const branch={id:branchId,companyId,name:"Sucursal",inviteToken:"private-invite",managerInviteToken:"private-manager",active:true};
beforeEach(()=>{
  vi.clearAllMocks();mocks.authenticated=true;mocks.user={id:"owner-a",role:"OWNER",branchId};
  mocks.get.mockResolvedValue(branch);mocks.list.mockResolvedValue([branch]);mocks.create.mockResolvedValue({...branch,replayed:false});mocks.update.mockResolvedValue(branch);mocks.deactivate.mockResolvedValue({...branch,active:false});
});
it("takes creation actor/company from server and trims explicit reason",async()=>{
  const response=await POST(req("POST",{name:"Sucursal",requestId,reason:"  Alta de sucursal  "}));expect(response.status).toBe(201);
  expect(mocks.create).toHaveBeenCalledWith(companyId,{name:"Sucursal",timezone:"America/Mexico_City"},{actorId:"owner-a",reason:"Alta de sucursal"},requestId);
  mocks.create.mockResolvedValue({...branch,replayed:true});expect((await POST(req("POST",{name:"Sucursal",requestId,reason:"Alta de sucursal"}))).status).toBe(200);
});
it("scopes edit/deactivation to authenticated company and server actor",async()=>{
  expect((await PATCH(req("PATCH",{name:"Nuevo",reason:"  Cambio de nombre  "}),params)).status).toBe(200);
  expect(mocks.update).toHaveBeenCalledWith(companyId,branchId,{name:"Nuevo"},{actorId:"owner-a",reason:"Cambio de nombre"});
  const response=await DELETE(req("DELETE",{reason:"  Baja lógica de sucursal  "}),params);expect(response.status).toBe(200);
  expect(mocks.deactivate).toHaveBeenCalledWith(companyId,branchId,{actorId:"owner-a",reason:"Baja lógica de sucursal"});
  expect((await response.json()).data.branch.active).toBe(false);
});
it.each([undefined,null,"", "   ", "abc", "x".repeat(1001)])("rejects invalid reason before any mutation %s",async reason=>{
  expect((await POST(req("POST",{name:"Sucursal",requestId,reason}))).status).toBe(400);
  expect((await PATCH(req("PATCH",{name:"Sucursal",reason}),params)).status).toBe(400);
  expect((await DELETE(req("DELETE",{reason}),params)).status).toBe(400);
  expect(mocks.create).not.toHaveBeenCalled();expect(mocks.update).not.toHaveBeenCalled();expect(mocks.deactivate).not.toHaveBeenCalled();
});
it.each([{companyId:"foreign"},{userId:"forged"},{inviteToken:"forged"},{managerInviteToken:"forged"}])("rejects identities/secrets in body %j",async extra=>{
  expect((await POST(req("POST",{name:"Sucursal",requestId,reason:"Motivo válido",...extra}))).status).toBe(400);
  expect((await PATCH(req("PATCH",{name:"Sucursal",reason:"Motivo válido",...extra}),params)).status).toBe(400);
  expect((await DELETE(req("DELETE",{reason:"Motivo válido",...extra}),params)).status).toBe(400);
});
it("rejects metadata-only edits and franchise creation without owner",async()=>{
  expect((await PATCH(req("PATCH",{reason:"Motivo sin datos"}),params)).status).toBe(400);
  expect((await POST(req("POST",{name:"Franquicia",requestId,reason:"Alta de franquicia",ownershipType:"FRANCHISE"}))).status).toBe(400);
});
it.each(["FINANZAS","COMPRAS","RH","INVALID"])("denies shared ADMIN profile %s before writes",async functionalProfile=>{
  mocks.user={...mocks.user,role:"ADMIN",functionalProfile};
  expect((await POST(req("POST",{}))).status).toBe(403);expect((await PATCH(req("PATCH",{}),params)).status).toBe(403);expect((await DELETE(req("DELETE",{}),params)).status).toBe(403);
  expect(mocks.create).not.toHaveBeenCalled();expect(mocks.update).not.toHaveBeenCalled();expect(mocks.deactivate).not.toHaveBeenCalled();
});
it("rejects absent session before business reads/writes",async()=>{
  mocks.authenticated=false;expect((await GET(req("GET"),params)).status).toBe(401);expect((await POST(req("POST",{}))).status).toBe(401);
  expect(mocks.get).not.toHaveBeenCalled();expect(mocks.create).not.toHaveBeenCalled();
});
it("exposes invitation tokens only to authorized managers; a branch manager sees only own employee invite",async()=>{
  expect((await(await GET(req("GET"),params)).json()).data).toMatchObject({inviteToken:branch.inviteToken,managerInviteToken:branch.managerInviteToken});
  mocks.user={...mocks.user,role:"GERENTE"};const data=(await(await GET(req("GET"),params)).json()).data;
  expect(data.inviteToken).toBe(branch.inviteToken);expect(data).not.toHaveProperty("managerInviteToken");
  expect((await GET(req("GET"),{params:Promise.resolve({id:requestId})})).status).toBe(403);
  mocks.user={...mocks.user,role:"EMPLEADO"};const employee=await GET(req("GET"),params);expect(employee.status).toBe(200);
  expect(JSON.stringify((await employee.json()).data)).not.toMatch(/private-|inviteToken|managerInviteToken/);
  expect((await GET(req("GET"),{params:Promise.resolve({id:requestId})})).status).toBe(403);
});
it("does not expose invitation tokens to Finance through detail or list",async()=>{
  mocks.user={...mocks.user,role:"ADMIN",functionalProfile:"FINANZAS"};
  const detail=await GET(req("GET"),params),listing=await list(req("GET"));expect(detail.status).toBe(200);expect(listing.status).toBe(200);
  expect(JSON.stringify((await detail.json()).data)).not.toMatch(/private-|inviteToken|managerInviteToken/);
  expect(JSON.stringify((await listing.json()).data)).not.toMatch(/private-|inviteToken|managerInviteToken/);
});
