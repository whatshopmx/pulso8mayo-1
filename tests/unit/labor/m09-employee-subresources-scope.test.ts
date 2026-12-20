import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { mockRequireTenantAuth, mockDb } = vi.hoisted(() => ({
  mockRequireTenantAuth: vi.fn(),
  mockDb: {
    select: vi.fn(),
    insert: vi.fn(),
    query: {
      employeeProfiles: {
        findFirst: vi.fn(),
      },
      users: {
        findFirst: vi.fn(),
      },
    },
  },
}));

vi.mock('@/lib/api/with-auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api/with-auth')>('@/lib/api/with-auth');
  return {
    ...actual,
    requireTenantAuth: mockRequireTenantAuth,
  };
});

vi.mock('@/lib/db', () => ({
  db: mockDb,
}));

import {
  GET as getBenefits,
  POST as postBenefits,
} from '@/app/api/employees/[id]/benefits/route';
import { GET as getContracts } from '@/app/api/employees/[id]/contracts/route';
import { GET as getDocuments } from '@/app/api/employees/[id]/documents/route';
import {
  GET as getTraining,
  POST as postTraining,
} from '@/app/api/employees/[id]/training/route';

function makeSelectChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn().mockReturnValue(chain);
  chain.where = vi.fn().mockReturnValue(chain);
  chain.orderBy = vi.fn().mockResolvedValue(rows);
  chain.limit = vi.fn().mockResolvedValue(rows);
  return chain;
}

describe('M09 AF-35 employee subresources RBAC, tenant & branch scope', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDb.query.employeeProfiles.findFirst.mockResolvedValue({
      id: 'prof-2',
      userId: 'emp-branch-2',
    });
    mockDb.query.users.findFirst.mockResolvedValue({
      id: 'emp-branch-2',
      companyId: 'tenant-1',
      branchId: 'branch-2',
    });
    mockDb.select.mockImplementation(() => makeSelectChain([{ id: 'row-1' }]));
    mockDb.insert.mockReturnValue({
      values: vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValue([{ id: 'created-1' }]),
      }),
    });
  });

  it('blocks GERENTE from reading benefits of an employee in another branch', async () => {
    mockRequireTenantAuth.mockResolvedValue({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      user: { id: 'mgr-1', role: 'GERENTE' },
    });

    const req = new NextRequest('http://localhost/api/employees/emp-branch-2/benefits');
    const res = await getBenefits(req, { params: Promise.resolve({ id: 'emp-branch-2' }) });

    expect(res.status).toBe(403);
  });

  it('blocks GERENTE from creating benefits for an employee in another branch without inserting', async () => {
    mockRequireTenantAuth.mockResolvedValue({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      user: { id: 'mgr-1', role: 'GERENTE' },
    });

    const req = new NextRequest('http://localhost/api/employees/emp-branch-2/benefits', {
      method: 'POST',
      body: JSON.stringify({ benefitType: 'HEALTH_INSURANCE' }),
    });
    const res = await postBenefits(req, { params: Promise.resolve({ id: 'emp-branch-2' }) });

    expect(res.status).toBe(403);
    expect(mockDb.insert).not.toHaveBeenCalled();
  });

  it('blocks SUPERVISOR from reading another employee contracts/salary and blocks GERENTE across branches', async () => {
    mockRequireTenantAuth.mockResolvedValueOnce({
      tenantId: 'tenant-1',
      branchId: 'branch-2',
      user: { id: 'sup-2', role: 'SUPERVISOR' },
    });

    const supReq = new NextRequest('http://localhost/api/employees/emp-branch-2/contracts');
    const supRes = await getContracts(supReq, { params: Promise.resolve({ id: 'emp-branch-2' }) });
    expect(supRes.status).toBe(403);

    mockRequireTenantAuth.mockResolvedValueOnce({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      user: { id: 'mgr-1', role: 'GERENTE' },
    });

    const mgrReq = new NextRequest('http://localhost/api/employees/emp-branch-2/contracts');
    const mgrRes = await getContracts(mgrReq, { params: Promise.resolve({ id: 'emp-branch-2' }) });
    expect(mgrRes.status).toBe(403);
  });

  it('blocks GERENTE from reading documents of an employee in another branch', async () => {
    mockRequireTenantAuth.mockResolvedValue({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      user: { id: 'mgr-1', role: 'GERENTE' },
    });

    const req = new NextRequest('http://localhost/api/employees/emp-branch-2/documents');
    const res = await getDocuments(req, { params: Promise.resolve({ id: 'emp-branch-2' }) });

    expect(res.status).toBe(403);
  });

  it('blocks GERENTE from reading or creating training for an employee in another branch or tenant', async () => {
    mockRequireTenantAuth.mockResolvedValue({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      user: { id: 'mgr-1', role: 'GERENTE' },
    });

    const getReq = new NextRequest('http://localhost/api/employees/emp-branch-2/training');
    const getRes = await getTraining(getReq, { params: Promise.resolve({ id: 'emp-branch-2' }) });
    expect(getRes.status).toBe(403);

    mockDb.query.users.findFirst.mockResolvedValueOnce(null);
    const postReq = new NextRequest('http://localhost/api/employees/emp-other-tenant/training', {
      method: 'POST',
      body: JSON.stringify({ trainingName: 'NOM-251' }),
    });
    const postRes = await postTraining(postReq, {
      params: Promise.resolve({ id: 'emp-other-tenant' }),
    });
    expect(postRes.status).toBe(404);
    expect(mockDb.insert).not.toHaveBeenCalled();
  });
});
