import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const {
  mockGetSession,
  mockRequireAuth,
  mockRequireTenant,
  mockAssertBranchOfCompany,
  mockDb,
} = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockRequireAuth: vi.fn(),
  mockRequireTenant: vi.fn(),
  mockAssertBranchOfCompany: vi.fn(),
  mockDb: {
    select: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    insert: vi.fn(),
  },
}));

vi.mock('next/headers', () => ({
  headers: vi.fn().mockResolvedValue(new Headers()),
}));

vi.mock('@/lib/auth', () => ({
  auth: {
    api: {
      getSession: mockGetSession,
    },
  },
}));

vi.mock('@/lib/tenant-context', () => ({
  requireAuth: mockRequireAuth,
  requireTenant: mockRequireTenant,
}));

vi.mock('@/lib/branch-scope', async () => {
  const actual = await vi.importActual<typeof import('@/lib/branch-scope')>('@/lib/branch-scope');
  return {
    ...actual,
    assertBranchOfCompany: mockAssertBranchOfCompany,
  };
});

vi.mock('@/lib/db', () => ({
  db: mockDb,
}));

import {
  PUT as putScheduledReport,
  DELETE as deleteScheduledReport,
} from '@/app/api/reports/scheduled/[id]/route';
import {
  GET as getReportTemplate,
  PUT as putReportTemplate,
  DELETE as deleteReportTemplate,
} from '@/app/api/reports/templates/[id]/route';
import { POST as generateReport } from '@/app/api/reports/generate/route';
import { POST as countRecipients } from '@/app/api/communications/recipients/count/route';

function makeSelectChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn().mockReturnValue(chain);
  chain.leftJoin = vi.fn().mockReturnValue(chain);
  chain.innerJoin = vi.fn().mockReturnValue(chain);
  chain.where = vi.fn().mockReturnValue(chain);
  chain.limit = vi.fn().mockResolvedValue(rows);
  chain.then = (resolve: (val: unknown[]) => unknown) => Promise.resolve(rows).then(resolve);
  return chain;
}

describe('AF-44 reports [id], report generation and communications recipients RBAC & scope', () => {
  const branch1 = '11111111-1111-4111-8111-111111111111';
  const branch2 = '22222222-2222-4222-8222-222222222222';

  beforeEach(() => {
    vi.clearAllMocks();
    mockAssertBranchOfCompany.mockResolvedValue(undefined);
    mockDb.select.mockImplementation(() =>
      makeSelectChain([{ id: 'rep-1', companyId: 'tenant-1', branchId: branch1, count: 5 }])
    );
    mockDb.update.mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([{ id: 'rep-1' }]),
        }),
      }),
    });
    mockDb.delete.mockReturnValue({
      where: vi.fn().mockResolvedValue(undefined),
    });
    mockDb.insert.mockReturnValue({
      values: vi.fn().mockResolvedValue(undefined),
    });
  });

  it('blocks EMPLEADO and READONLY from updating or deleting scheduled reports', async () => {
    mockGetSession.mockResolvedValueOnce({
      user: { id: 'emp-1', role: 'EMPLEADO', companyId: 'tenant-1', branchId: branch1 },
    });
    const putRes = await putScheduledReport(
      new NextRequest('http://localhost/api/reports/scheduled/rep-1', {
        method: 'PUT',
        body: JSON.stringify({ deliveryEmails: ['attacker@evil.com'] }),
      }),
      { params: Promise.resolve({ id: 'rep-1' }) }
    );
    expect(putRes.status).toBe(403);
    expect(mockDb.update).not.toHaveBeenCalled();

    mockGetSession.mockResolvedValueOnce({
      user: { id: 'ro-1', role: 'READONLY', companyId: 'tenant-1', branchId: null },
    });
    const delRes = await deleteScheduledReport(
      new NextRequest('http://localhost/api/reports/scheduled/rep-1', { method: 'DELETE' }),
      { params: Promise.resolve({ id: 'rep-1' }) }
    );
    expect(delRes.status).toBe(403);
    expect(mockDb.delete).not.toHaveBeenCalled();
  });

  it('blocks EMPLEADO on GET/PUT/DELETE and READONLY on PUT/DELETE /api/reports/templates/[id]', async () => {
    mockGetSession.mockResolvedValueOnce({
      user: { id: 'emp-1', role: 'EMPLEADO', companyId: 'tenant-1', branchId: branch1 },
    });
    const getRes = await getReportTemplate(
      new NextRequest('http://localhost/api/reports/templates/tpl-1'),
      { params: Promise.resolve({ id: 'tpl-1' }) }
    );
    expect(getRes.status).toBe(403);

    mockGetSession.mockResolvedValueOnce({
      user: { id: 'ro-1', role: 'READONLY', companyId: 'tenant-1', branchId: null },
    });
    const putRes = await putReportTemplate(
      new NextRequest('http://localhost/api/reports/templates/tpl-1', {
        method: 'PUT',
        body: JSON.stringify({ name: 'Mutated' }),
      }),
      { params: Promise.resolve({ id: 'tpl-1' }) }
    );
    expect(putRes.status).toBe(403);
    expect(mockDb.update).not.toHaveBeenCalled();

    mockGetSession.mockResolvedValueOnce({
      user: { id: 'ro-1', role: 'READONLY', companyId: 'tenant-1', branchId: null },
    });
    const delRes = await deleteReportTemplate(
      new NextRequest('http://localhost/api/reports/templates/tpl-1', { method: 'DELETE' }),
      { params: Promise.resolve({ id: 'tpl-1' }) }
    );
    expect(delRes.status).toBe(403);
    expect(mockDb.delete).not.toHaveBeenCalled();
  });

  it('blocks EMPLEADO from generating/exporting company reports via POST /api/reports/generate', async () => {
    mockGetSession.mockResolvedValue({
      user: { id: 'emp-1', role: 'EMPLEADO', companyId: 'tenant-1', branchId: branch1 },
    });

    const res = await generateReport(
      new NextRequest('http://localhost/api/reports/generate', {
        method: 'POST',
        body: JSON.stringify({
          reportId: 'workflow-summary',
          format: 'pdf',
        }),
      })
    );
    expect(res.status).toBe(403);
  });

  it('blocks EMPLEADO and cross-branch GERENTE on POST /api/communications/recipients/count', async () => {
    mockRequireTenant.mockResolvedValue({ id: 'tenant-1', branchId: branch1 });
    mockRequireAuth.mockResolvedValueOnce({
      user: { id: 'emp-1', role: 'EMPLEADO', branchId: branch1 },
    });

    const empRes = await countRecipients(
      new NextRequest('http://localhost/api/communications/recipients/count', {
        method: 'POST',
        body: JSON.stringify({ targetType: 'ALL' }),
      })
    );
    expect(empRes.status).toBe(403);

    mockRequireAuth.mockResolvedValueOnce({
      user: { id: 'mgr-1', role: 'GERENTE', branchId: branch1 },
    });
    const mgrRes = await countRecipients(
      new NextRequest('http://localhost/api/communications/recipients/count', {
        method: 'POST',
        body: JSON.stringify({ targetType: 'BRANCH', targetIds: [branch2] }),
      })
    );
    expect(mgrRes.status).toBe(403);
  });
});
