import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

const mockGetSession = vi.fn();
const mockCookies = vi.fn();
const mockRedirect = vi.fn((url: string) => {
  throw new Error(`REDIRECT:${url}`);
});
const mockWithCompanyContext = vi.fn();

vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

vi.mock("next/headers", () => ({
  cookies: () => mockCookies(),
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => mockRedirect(url),
}));

vi.mock("@/lib/db/tenant-context", () => ({
  withCompanyContext: (...args: unknown[]) => mockWithCompanyContext(...args),
}));

vi.mock("@/components/inventory/stock-manager", () => ({
  StockManager: () => null,
}));

vi.mock("@/components/inventory/unit-conversion-manager", () => ({
  UnitConversionManager: () => null,
}));

vi.mock("@/components/inventory/item-suppliers-manager", () => ({
  ItemSuppliersManager: () => null,
}));

vi.mock("@/components/inventory/product-form", () => ({
  ProductForm: () => null,
}));

import ProductDetailPage from "@/app/dashboard/inventory/[id]/page";
import EditProductPage from "@/app/dashboard/inventory/[id]/edit/page";

const COMPANY_ID = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";
const BRANCH_ID = "b1000001-0000-4000-8000-000000000001";
const ITEM_ID = "468702ba-bbd0-4955-afc8-f8283a7d05ef";

describe("Inventory [id] detail & edit page safety", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({
      user: {
        id: "u0000001-0000-4000-8000-000000000001",
        role: "ADMIN",
        companyId: COMPANY_ID,
        branchId: BRANCH_ID,
      },
    });
    mockCookies.mockResolvedValue({
      get: (name: string) =>
        name === "pulso_selected_branch" ? { value: BRANCH_ID } : undefined,
    });
  });

  it("ProductForm, ReceivingForm, and PropertyEditor never pass an empty string value to Radix SelectItem", () => {
    for (const relPath of [
      "components/inventory/product-form.tsx",
      "components/inventory/receiving-form.tsx",
      "components/builder/property-editor.tsx",
    ]) {
      const source = fs.readFileSync(path.join(process.cwd(), relPath), "utf8");
      expect(source, `${relPath} has empty SelectItem value`).not.toMatch(
        /<SelectItem[^>]*value=""/,
      );
    }
    const productFormSource = fs.readFileSync(
      path.join(process.cwd(), "components/inventory/product-form.tsx"),
      "utf8",
    );
    expect(productFormSource).toContain('STORAGE_TYPE_UNCLASSIFIED = "NONE"');
  });

  it("ProductDetailPage handles non-UUID id without querying Postgres (no 22P02 crash)", async () => {
    const element = await ProductDetailPage({
      params: Promise.resolve({ id: "undefined" }),
    });

    expect(element).toBeTruthy();
    expect(mockWithCompanyContext).not.toHaveBeenCalled();
  });

  it("ProductDetailPage handles non-UUID branch cookie ('all') without querying Postgres", async () => {
    mockCookies.mockResolvedValue({
      get: (name: string) =>
        name === "pulso_selected_branch" ? { value: "all" } : undefined,
    });

    const element = await ProductDetailPage({
      params: Promise.resolve({ id: ITEM_ID }),
    });

    expect(element).toBeTruthy();
    expect(mockWithCompanyContext).not.toHaveBeenCalled();
  });

  it("ProductDetailPage does not throw for a branch-scoped user without assigned branch", async () => {
    mockGetSession.mockResolvedValue({
      user: {
        id: "u0000001-0000-4000-8000-000000000003",
        role: "GERENTE",
        companyId: COMPANY_ID,
        branchId: null,
      },
    });

    const element = await ProductDetailPage({
      params: Promise.resolve({ id: ITEM_ID }),
    });

    expect(element).toBeTruthy();
    expect(mockWithCompanyContext).not.toHaveBeenCalled();
  });

  it("EditProductPage handles non-UUID id without querying Postgres (no 22P02 crash)", async () => {
    const element = await EditProductPage({
      params: Promise.resolve({ id: "not-a-uuid" }),
    });

    expect(element).toBeTruthy();
    expect(mockWithCompanyContext).not.toHaveBeenCalled();
  });

  it("EditProductPage scopes DB lookup through withCompanyContext for valid UUID", async () => {
    mockWithCompanyContext.mockResolvedValue({
      item: {
        id: ITEM_ID,
        companyId: COMPANY_ID,
        name: "Pechuga de Pollo",
        unit: "KG",
        storageType: null,
      },
      suppliers: [{ id: "sup-1", name: "Proveedor Demo" }],
    });

    const element = await EditProductPage({
      params: Promise.resolve({ id: ITEM_ID }),
    });

    expect(element).toBeTruthy();
    expect(mockWithCompanyContext).toHaveBeenCalledTimes(1);
    expect(mockWithCompanyContext.mock.calls[0][0]).toEqual({
      companyId: COMPANY_ID,
      actorId: "u0000001-0000-4000-8000-000000000001",
    });
  });
});
