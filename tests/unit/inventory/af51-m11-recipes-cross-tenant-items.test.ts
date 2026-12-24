import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const {
  mockGetSession,
  mockRequireTenantAuth,
  mockWithCompanyContext,
  mockWouldCreateCycle,
  mockCalculateRecipeCost,
  mockCreateRecipeVersion,
} = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockRequireTenantAuth: vi.fn(),
  mockWithCompanyContext: vi.fn(),
  mockWouldCreateCycle: vi.fn(),
  mockCalculateRecipeCost: vi.fn(),
  mockCreateRecipeVersion: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({
  getSession: mockGetSession,
}));

vi.mock('@/lib/api/with-auth', () => ({
  requireTenantAuth: mockRequireTenantAuth,
}));

vi.mock('@/lib/db', () => ({
  db: {},
}));

vi.mock('@/lib/db/tenant-context', () => ({
  withCompanyContext: mockWithCompanyContext,
}));

vi.mock('@/lib/services/recipe-service', () => ({
  RecipeService: {
    wouldCreateCycle: mockWouldCreateCycle,
    calculateRecipeCost: mockCalculateRecipeCost,
    createRecipeVersion: mockCreateRecipeVersion,
  },
}));

import { POST as createRecipe } from '@/app/api/inventory/recipes/route';
import { PUT as updateRecipe } from '@/app/api/inventory/recipes/[id]/route';
import { POST as createModifier } from '@/app/api/inventory/recipes/modifiers/route';
import { POST as createPackaging } from '@/app/api/inventory/recipes/packaging/route';

function makeTxMock(selectQueue: unknown[][] = []) {
  const queue = [...selectQueue];
  const insertReturning = vi.fn().mockResolvedValue([{ id: 'created-1' }]);
  const insertValues = vi.fn().mockReturnValue({ returning: insertReturning });
  const updateWhere = vi.fn().mockResolvedValue(undefined);
  const updateSet = vi.fn().mockReturnValue({ where: updateWhere });
  const deleteWhere = vi.fn().mockResolvedValue(undefined);

  const tx = {
    select: vi.fn().mockImplementation(() => {
      const rows = queue.shift() ?? [];
      const chain: Record<string, unknown> = {};
      chain.from = vi.fn().mockReturnValue(chain);
      chain.where = vi.fn().mockImplementation(() => {
        const res = Promise.resolve(rows) as Promise<unknown[]> & { limit: ReturnType<typeof vi.fn> };
        res.limit = vi.fn().mockResolvedValue(rows);
        return res;
      });
      return chain;
    }),
    insert: vi.fn().mockReturnValue({ values: insertValues }),
    update: vi.fn().mockReturnValue({ set: updateSet }),
    delete: vi.fn().mockReturnValue({ where: deleteWhere }),
  };

  return { tx, insertValues, updateSet };
}

describe('AF-51 M11 recipes, modifiers & packaging cross-tenant ownership', () => {
  const item1 = '11111111-1111-4111-8111-111111111111';
  const foreignItem = '22222222-2222-4222-8222-222222222222';
  const recipe1 = '33333333-3333-4333-8333-333333333333';
  const foreignRecipe = '44444444-4444-4444-8444-444444444444';

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({
      user: { id: 'admin-1', companyId: 'tenant-1', role: 'ADMIN' },
    });
    mockRequireTenantAuth.mockResolvedValue({
      tenantId: 'tenant-1',
      branchId: null,
      user: { id: 'admin-1', role: 'ADMIN', branchId: null },
    });
    mockWouldCreateCycle.mockResolvedValue(false);
    mockCalculateRecipeCost.mockResolvedValue(undefined);
    mockCreateRecipeVersion.mockResolvedValue(undefined);
  });

  it('rejects foreign-tenant ingredient itemId on POST /api/inventory/recipes', async () => {
    // Ingredient ownership query returns [] (foreign item not found in tenant-1)
    const { tx, insertValues } = makeTxMock([[]]);
    mockWithCompanyContext.mockImplementationOnce(async (_ctx, fn) => fn(tx));

    const res = await createRecipe(
      new NextRequest('http://localhost/api/inventory/recipes', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Salsa Roja',
          baseYield: 1,
          unit: 'L',
          priceSelling: 100,
          items: [{ itemId: foreignItem, quantity: 0.5, unit: 'KG', isSubRecipe: false }],
        }),
      })
    );
    expect(res.status).toBe(400);
    expect(insertValues).not.toHaveBeenCalled();
  });

  it('rejects foreign-tenant sub-recipe itemId on PUT /api/inventory/recipes/[id]', async () => {
    // 1st withCompanyContext: existing recipe check -> found
    const existingTx = makeTxMock([[{ id: recipe1 }]]);
    // 2nd withCompanyContext: sub-recipe ownership query -> []
    const { tx: updateTx, updateSet } = makeTxMock([[]]);
    mockWithCompanyContext
      .mockImplementationOnce(async (_ctx, fn) => fn(existingTx.tx))
      .mockImplementationOnce(async (_ctx, fn) => fn(updateTx));

    const res = await updateRecipe(
      new NextRequest(`http://localhost/api/inventory/recipes/${recipe1}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: 'Taco Especial',
          baseYield: 1,
          unit: 'UNIT',
          priceSelling: 50,
          items: [{ itemId: foreignRecipe, quantity: 1, unit: 'UNIT', isSubRecipe: true }],
        }),
      }),
      { params: Promise.resolve({ id: recipe1 }) }
    );
    expect(res.status).toBe(400);
    expect(updateSet).not.toHaveBeenCalled();
  });

  it('rejects foreign-tenant replaceItemId on POST /api/inventory/recipes/modifiers', async () => {
    // 1st select: body.itemId -> found; 2nd select: body.replaceItemId -> [] (foreign)
    const { tx, insertValues } = makeTxMock([[{ id: item1 }], []]);
    mockWithCompanyContext.mockImplementationOnce(async (_ctx, fn) => fn(tx));

    const res = await createModifier(
      new NextRequest('http://localhost/api/inventory/recipes/modifiers', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Leche deslactosada',
          externalCode: 'MOD-01',
          action: 'REPLACE',
          itemId: item1,
          replaceItemId: foreignItem,
          quantity: 0.2,
          unit: 'L',
        }),
      })
    );
    expect(res.status).toBe(404);
    expect(insertValues).not.toHaveBeenCalled();
  });

  it('rejects foreign-tenant recipeId on POST /api/inventory/recipes/packaging', async () => {
    // 1st select: body.itemId -> found; 2nd select: body.recipeId -> [] (foreign)
    const { tx, insertValues } = makeTxMock([[{ id: item1 }], []]);
    mockWithCompanyContext.mockImplementationOnce(async (_ctx, fn) => fn(tx));

    const res = await createPackaging(
      new NextRequest('http://localhost/api/inventory/recipes/packaging', {
        method: 'POST',
        body: JSON.stringify({
          channel: 'UBER',
          scope: 'PER_RECIPE',
          recipeId: foreignRecipe,
          itemId: item1,
          quantity: 1,
          unit: 'UNIT',
        }),
      })
    );
    expect(res.status).toBe(404);
    expect(insertValues).not.toHaveBeenCalled();
  });
});
