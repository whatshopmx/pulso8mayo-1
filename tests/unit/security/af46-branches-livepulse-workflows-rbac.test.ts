import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const {
  mockRequireAuth,
  mockRequireTenant,
  mockAuthContext,
  mockAssertBranchOfCompany,
  mockRequireTemplateAccess,
  mockGetBranchEmployees,
  mockGetLivePulse,
  mockCreateTemplate,
  mockListTemplates,
  mockInngestSend,
  mockDb,
} = vi.hoisted(() => ({
  mockRequireAuth: vi.fn(),
  mockRequireTenant: vi.fn(),
  mockAuthContext: vi.fn(),
  mockAssertBranchOfCompany: vi.fn(),
  mockRequireTemplateAccess: vi.fn(),
  mockGetBranchEmployees: vi.fn(),
  mockGetLivePulse: vi.fn(),
  mockCreateTemplate: vi.fn(),
  mockListTemplates: vi.fn(),
  mockInngestSend: vi.fn(),
  mockDb: {
    select: vi.fn(),
  },
}));

vi.mock('@/lib/tenant-context', () => ({
  requireAuth: mockRequireAuth,
  requireTenant: mockRequireTenant,
}));

vi.mock('@/lib/api/with-auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api/with-auth')>('@/lib/api/with-auth');
  return {
    ...actual,
    withTenantAuth: (handler: (req: NextRequest, ctx: { auth: unknown }) => Promise<Response>) => {
      return async (req: NextRequest) => {
        const auth = await mockAuthContext();
        return handler(req, { auth });
      };
    },
  };
});

vi.mock('@/lib/branch-scope', async () => {
  const actual = await vi.importActual<typeof import('@/lib/branch-scope')>('@/lib/branch-scope');
  return {
    ...actual,
    assertBranchOfCompany: mockAssertBranchOfCompany,
  };
});

vi.mock('@/lib/workflows/template-access', () => ({
  requireTemplateAccess: mockRequireTemplateAccess,
}));

vi.mock('@/lib/services/branch-service', () => ({
  BranchService: {
    getBranchEmployees: mockGetBranchEmployees,
  },
}));

vi.mock('@/lib/services/live-command-service', () => ({
  LiveCommandService: {
    getLivePulse: mockGetLivePulse,
  },
}));

vi.mock('@/lib/services/workflow-template-service', () => ({
  WorkflowTemplateService: {
    createTemplate: mockCreateTemplate,
    listTemplates: mockListTemplates,
  },
}));

vi.mock('@/lib/inngest/client', () => ({
  inngest: {
    send: mockInngestSend,
  },
}));

vi.mock('@/lib/db', () => ({
  db: mockDb,
}));

import { GET as getBranchEmployees } from '@/app/api/branches/[id]/employees/route';
import { GET as getLivePulse } from '@/app/api/group/live-pulse/route';
import { POST as createWorkflowTemplate } from '@/app/api/workflow-templates/route';
import { POST as dispatchWorkflow } from '@/app/api/workflow/route';
import { ApiError } from '@/lib/api/error';

function makeSelectChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn().mockReturnValue(chain);
  chain.innerJoin = vi.fn().mockReturnValue(chain);
  chain.where = vi.fn().mockReturnValue(chain);
  chain.limit = vi.fn().mockResolvedValue(rows);
  return chain;
}

describe('AF-46 branch employees, live-pulse, workflow-templates & workflow dispatcher RBAC/tenant', () => {
  const branch1 = '11111111-1111-4111-8111-111111111111';
  const branch2 = '22222222-2222-4222-8222-222222222222';

  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireTenant.mockResolvedValue({ id: 'tenant-1', branchId: branch1 });
    mockAssertBranchOfCompany.mockResolvedValue(undefined);
    mockGetBranchEmployees.mockResolvedValue([{ id: 'emp-secret' }]);
    mockGetLivePulse.mockResolvedValue({ salesTodayCents: 999999 });
    mockCreateTemplate.mockResolvedValue({ id: 'tpl-1' });
    mockInngestSend.mockResolvedValue({ ids: ['evt-1'] });
    mockDb.select.mockImplementation(() => makeSelectChain([]));
  });

  it('blocks EMPLEADO and cross-branch/cross-tenant access on GET /api/branches/[id]/employees', async () => {
    mockRequireAuth.mockResolvedValueOnce({
      user: { id: 'emp-1', role: 'EMPLEADO', branchId: branch1 },
    });
    const empRes = await getBranchEmployees(
      new NextRequest(`http://localhost/api/branches/${branch1}/employees`),
      { params: Promise.resolve({ id: branch1 }) }
    );
    expect(empRes.status).toBe(403);
    expect(mockGetBranchEmployees).not.toHaveBeenCalled();

    mockRequireAuth.mockResolvedValueOnce({
      user: { id: 'mgr-1', role: 'GERENTE', branchId: branch1 },
    });
    const mgrRes = await getBranchEmployees(
      new NextRequest(`http://localhost/api/branches/${branch2}/employees`),
      { params: Promise.resolve({ id: branch2 }) }
    );
    expect(mgrRes.status).toBe(403);
    expect(mockGetBranchEmployees).not.toHaveBeenCalled();
  });

  it('blocks EMPLEADO on GET /api/group/live-pulse', async () => {
    mockAuthContext.mockResolvedValue({
      tenantId: 'tenant-1',
      branchId: branch1,
      user: { id: 'emp-1', role: 'EMPLEADO', branchId: branch1 },
    });

    const res = await getLivePulse(new NextRequest('http://localhost/api/group/live-pulse'));
    expect(res.status).toBe(403);
    expect(mockGetLivePulse).not.toHaveBeenCalled();
  });

  it('enforces requireTemplateAccess on POST /api/workflow-templates', async () => {
    mockRequireTemplateAccess.mockRejectedValueOnce(ApiError.forbidden('Sin permiso'));

    const res = await createWorkflowTemplate(
      new NextRequest('http://localhost/api/workflow-templates', {
        method: 'POST',
        body: JSON.stringify({ name: 'Checklist', steps: [{ id: '1' }] }),
      })
    );
    expect(res.status).toBe(403);
    expect(mockCreateTemplate).not.toHaveBeenCalled();
  });

  it('blocks READONLY and cross-tenant incidentId on POST /api/workflow', async () => {
    mockAuthContext.mockResolvedValueOnce({
      tenantId: 'tenant-1',
      branchId: branch1,
      user: { id: 'ro-1', role: 'READONLY', branchId: null },
    });
    const roRes = await dispatchWorkflow(
      new NextRequest('http://localhost/api/workflow', {
        method: 'POST',
        body: JSON.stringify({ workflow: 'executeWorkflow', args: ['inst-1'] }),
      })
    );
    expect(roRes.status).toBe(403);
    expect(mockInngestSend).not.toHaveBeenCalled();

    mockAuthContext.mockResolvedValueOnce({
      tenantId: 'tenant-1',
      branchId: null,
      user: { id: 'admin-1', role: 'ADMIN', branchId: null },
    });
    mockDb.select.mockImplementationOnce(() => makeSelectChain([]));
    const foreignIncRes = await dispatchWorkflow(
      new NextRequest('http://localhost/api/workflow', {
        method: 'POST',
        body: JSON.stringify({
          workflow: 'incidentEscalationWorkflow',
          args: ['inc-other-tenant', []],
        }),
      })
    );
    expect(foreignIncRes.status).toBe(404);
    expect(mockInngestSend).not.toHaveBeenCalled();
  });
});
