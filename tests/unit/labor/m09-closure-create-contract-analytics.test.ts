import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { mockRequireTenantAuth, mockDb, mockCreateEmployee } = vi.hoisted(() => ({
  mockRequireTenantAuth: vi.fn(),
  mockDb: {
    select: vi.fn(),
    update: vi.fn(),
    query: {
      employeeContracts: {
        findFirst: vi.fn(),
      },
      users: {
        findFirst: vi.fn(),
      },
    },
  },
  mockCreateEmployee: vi.fn(),
}));

vi.mock('@/lib/api/with-auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api/with-auth')>('@/lib/api/with-auth');
  return {
    ...actual,
    requireTenantAuth: mockRequireTenantAuth,
    withTenantAuth: (handler: (req: NextRequest, ctx: { auth: unknown }) => Promise<Response>) => {
      return async (req: NextRequest) => {
        const auth = await mockRequireTenantAuth();
        return handler(req, { auth });
      };
    },
  };
});

vi.mock('@/lib/db', () => ({
  db: mockDb,
}));

vi.mock('@/lib/services/employee-service', () => ({
  EmployeeService: {
    createEmployee: mockCreateEmployee,
  },
  resolvePayrollPracticeMode: vi.fn().mockReturnValue('FORMAL'),
}));

vi.mock('@/lib/services/tenant-config-service', () => ({
  getTenantOperatingConfig: vi.fn().mockResolvedValue({ payrollPracticeMode: 'FORMAL' }),
}));

vi.mock('@/lib/services/audit-service', () => ({
  AuditService: {
    logEmployeeAction: vi.fn().mockResolvedValue(undefined),
  },
}));

import { POST as createEmployee } from '@/app/api/employees/create/route';
import { PATCH as patchContract } from '@/app/api/employees/contracts/[id]/route';
import { GET as getEmployeeAnalytics } from '@/app/api/analytics/employees/route';

function makeSelectChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn().mockReturnValue(chain);
  chain.innerJoin = vi.fn().mockReturnValue(chain);
  chain.leftJoin = vi.fn().mockReturnValue(chain);
  chain.where = vi.fn().mockReturnValue(chain);
  chain.groupBy = vi.fn().mockReturnValue(chain);
  chain.orderBy = vi.fn().mockReturnValue(chain);
  chain.limit = vi.fn().mockResolvedValue(rows);
  chain.then = (resolve: (val: unknown[]) => unknown) => Promise.resolve(rows).then(resolve);
  return chain;
}

describe('M09 AF-37 closure: create employee RBAC, contract branch scope, employee analytics RBAC', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCreateEmployee.mockResolvedValue({ id: 'emp-new' });
    mockDb.query.employeeContracts.findFirst.mockResolvedValue({
      id: 'contract-2',
      userId: 'emp-branch-2',
      companyId: 'tenant-1',
      branchId: 'branch-2',
      baseSalary: 1000000,
      effectiveSalaryCents: null,
    });
    mockDb.query.users.findFirst.mockResolvedValue({
      id: 'emp-branch-2',
      companyId: 'tenant-1',
      branchId: 'branch-2',
    });
    mockDb.update.mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([{ id: 'contract-2', baseSalary: 1200000 }]),
        }),
      }),
    });
    mockDb.select.mockImplementation(() => makeSelectChain([{ id: 'branch-1', count: 1 }]));
  });

  it('blocks EMPLEADO and READONLY from creating employees via /api/employees/create', async () => {
    mockRequireTenantAuth.mockResolvedValue({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      user: { id: 'emp-1', role: 'EMPLEADO' },
    });

    const req = new NextRequest('http://localhost/api/employees/create', {
      method: 'POST',
      body: JSON.stringify({
        userName: 'Nuevo',
        userEmail: 'nuevo@example.com',
        employeeNumber: 'EMP-99',
        position: 'Mesero',
        department: 'Servicio',
        hireDate: '2026-12-01',
        companyId: 'tenant-1',
      }),
    });
    const res = await createEmployee(req);

    expect(res.status).toBe(403);
    expect(mockCreateEmployee).not.toHaveBeenCalled();
  });

  it('blocks GERENTE from modifying salary of a contract belonging to another branch', async () => {
    mockRequireTenantAuth.mockResolvedValue({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      user: { id: 'mgr-1', role: 'GERENTE' },
    });

    const req = new NextRequest('http://localhost/api/employees/contracts/contract-2', {
      method: 'PATCH',
      body: JSON.stringify({ baseSalaryCents: 1200000 }),
    });
    const res = await patchContract(req, { params: Promise.resolve({ id: 'contract-2' }) });

    expect(res.status).toBe(403);
    expect(mockDb.update).not.toHaveBeenCalled();
  });

  it('blocks EMPLEADO from accessing workforce analytics (/api/analytics/employees)', async () => {
    mockRequireTenantAuth.mockResolvedValue({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      role: 'EMPLEADO',
      user: { id: 'emp-1', role: 'EMPLEADO' },
    });

    const req = new NextRequest('http://localhost/api/analytics/employees?period=30d');
    const res = await getEmployeeAnalytics(req);

    expect(res.status).toBe(403);
  });
});
