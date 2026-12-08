"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";

/**
 * Hooks de Órdenes de Servicio (control OC/OS, finzasordenes.md).
 * API: /api/service-orders (+quotes/evidence/conformity/submit) y
 * /api/approval-requests para la resolución de niveles desde el detalle.
 */

export interface ServiceOrderListItem {
  id: string;
  folio: string;
  type: string;
  urgency: string;
  status: string;
  amount: number | null;
  scheduledDate: string | null;
  scope: string | null;
  supplierId: string | null;
  serviceProviderId: string | null;
  costCenterId: string | null;
  createdAt: string;
  updatedAt: string;
  branchName: string | null;
  branchCode: string | null;
  supplierName: string | null;
  serviceProviderName: string | null;
  serviceProviderPhone: string | null;
  serviceProviderEmail: string | null;
  costCenterCode: string | null;
  costCenterName: string | null;
}

export function useServiceOrders(params?: {
  branchId?: string;
  status?: string;
  type?: string;
  complianceServiceId?: string;
  limit?: number;
  offset?: number;
}) {
  return useQuery({
    queryKey: ["service-orders", "list", params],
    queryFn: async () => {
      const sp = new URLSearchParams();
      if (params?.branchId) sp.set("branchId", params.branchId);
      if (params?.status) sp.set("status", params.status);
      if (params?.type) sp.set("type", params.type);
      if (params?.complianceServiceId) sp.set("complianceServiceId", params.complianceServiceId);
      if (params?.limit !== undefined) sp.set("limit", String(params.limit));
      if (params?.offset !== undefined) sp.set("offset", String(params.offset));
      const res = await fetch(`/api/service-orders?${sp.toString()}`);
      if (!res.ok) throw new Error("Error al cargar órdenes de servicio");
      return res.json() as Promise<{ orders: ServiceOrderListItem[]; total: number; limit: number; offset: number }>;
    },
    staleTime: 15 * 1000,
  });
}

export interface ServiceOrderDetail {
  order: Record<string, unknown> & {
    id: string;
    folio: string;
    type: string;
    urgency: string;
    status: string;
    amount: number | null;
    scope: string | null;
    justification: string | null;
    technicalReport: string | null;
    costCenterId: string | null;
    supplierId?: string | null;
    serviceProviderId?: string | null;
    scheduledDate: string | null;
    completedAt: string | null;
    conformitySignedBy: string | null;
    conformitySignedAt: string | null;
    createdBy: string;
    createdAt: string;
    // Campos enriquecidos por el backend (joins)
    branchName?: string | null;
    branchCode?: string | null;
    costCenterCode?: string | null;
    costCenterName?: string | null;
    supplierName?: string | null;
    serviceProviderName?: string | null;
    serviceProviderPhone?: string | null;
    serviceProviderEmail?: string | null;
  };
  quotes: Array<{
    id: string;
    url: string;
    supplierName: string | null;
    amount: number | null;
    notes: string | null;
    createdAt: string;
  }>;
  evidence: Array<{
    id: string;
    type: "ANTES" | "DESPUES";
    url: string;
    description: string | null;
    uploadedBy: string;
    createdAt: string;
  }>;
  approvals: Array<{
    id: string;
    level: number;
    requiredRole: string;
    minQuotes: number;
    status: "PENDING" | "APPROVED" | "REJECTED";
    resolvedBy: string | null;
    resolvedAt: string | null;
    reason: string | null;
  }>;
  /** Factura (CFDI) ligada a esta OS — control OC/OS. `null` si aún no llega. */
  invoice: {
    id: string;
    folio: string | null;
    serie: string | null;
    uuid: string;
    total: number;
    fecha: string;
    dueDate: string | null;
    paymentStatus: "PENDING" | "PAID" | "CANCELLED";
  } | null;
}

export function useServiceOrder(id: string) {
  return useQuery({
    queryKey: ["service-orders", "detail", id],
    queryFn: async () => {
      const res = await fetch(`/api/service-orders/${id}`);
      if (!res.ok) throw new Error("Error al cargar la orden");
      return res.json() as Promise<ServiceOrderDetail>;
    },
    enabled: !!id,
    staleTime: 10 * 1000,
  });
}

async function postJson(url: string, body?: unknown, method = "POST") {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || "Error en la operación");
  }
  return res.json();
}

export function useCreateServiceOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => postJson("/api/service-orders", body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["service-orders"] }),
  });
}

export function useUpdateServiceOrder(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => postJson(`/api/service-orders/${id}`, body, "PATCH"),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["service-orders"] }),
  });
}

/** Transición operativa: schedule | start | complete | cancel. */
export function useTransitionServiceOrder(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ action, scheduledDate }: { action: string; scheduledDate?: string }) =>
      postJson(`/api/service-orders/${id}`, { action, ...(scheduledDate ? { scheduledDate } : {}) }, "PATCH"),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["service-orders"] }),
  });
}

export function useSubmitServiceOrder(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => postJson(`/api/service-orders/${id}/submit`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["service-orders"] }),
  });
}

export function useAddQuote(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { url: string; supplierName?: string; amount?: number; notes?: string }) =>
      postJson(`/api/service-orders/${id}/quotes`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["service-orders"] }),
  });
}

export function useAddEvidence(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { type: "ANTES" | "DESPUES"; url: string; description?: string }) =>
      postJson(`/api/service-orders/${id}/evidence`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["service-orders"] }),
  });
}

/** Enlace manual de respaldo cuando el auto-match al capturar el CFDI no aplicó. */
export function useLinkInvoiceToServiceOrder(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (invoiceId: string) =>
      postJson(`/api/service-orders/${id}/link-invoice`, { invoiceId }, "PATCH"),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["service-orders"] }),
  });
}

export function useSignConformity(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => postJson(`/api/service-orders/${id}/conformity`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["service-orders"] }),
  });
}

// ── Aprobaciones (nivel actual del documento) ──

export function useApproveRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (requestId: string) => postJson(`/api/approval-requests/${requestId}/approve`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["service-orders"] }),
  });
}

export function useRejectRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ requestId, reason }: { requestId: string; reason: string }) =>
      postJson(`/api/approval-requests/${requestId}/reject`, { reason }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["service-orders"] }),
  });
}

// ── Bandeja de autorizaciones (approval_requests OC/OS) ──
// ⚠️ La fuente es /api/approval-requests (NO /api/approvals — turnos RH).

export interface ApprovalInboxItem {
  requestId: string;
  docType: "OC" | "OS";
  docId: string;
  level: number;
  requiredRole: string;
  minQuotes: number;
  requestedAt: string;
  folio: string;
  docStatus: string;
  amountCents: number;
  branchId: string;
  branchName: string | null;
  costCenterId: string | null;
  costCenterCode: string | null;
  costCenterName: string | null;
  requestedBy: string;
  docCreatedAt: string;
  docTypeLabel: string;
  urgency: string | null;
  isEmergency: boolean;
  scope: string | null;
  notes: string | null;
  budget: { budgeted: number; committed: number; available: number; ok: boolean; requested: number } | null;
  emergency: { cap: number | null; used: number } | null;
}

/** Requests accionables por el usuario actual (nivel corriente, rol suficiente, sin SELF). */
export function useApprovalInbox() {
  return useQuery({
    queryKey: ["service-orders", "inbox"],
    queryFn: async () => {
      const res = await fetch("/api/approval-requests");
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Error al cargar la bandeja de autorizaciones");
      }
      return res.json() as Promise<{ items: ApprovalInboxItem[]; total: number }>;
    },
    staleTime: 10 * 1000,
  });
}

// ── Matriz de autorización (solo ADMIN+) ──

export interface MatrixRule {
  id?: string;
  amountMin: number; // centavos
  amountMax: number | null; // centavos; null = sin límite superior
  requiredRole: string;
  minQuotes: number;
  sequence: number;
  active: boolean;
}

export function useApprovalMatrix(docType: "OC" | "OS") {
  return useQuery({
    queryKey: ["service-orders", "matrix", docType],
    queryFn: async () => {
      const res = await fetch(`/api/approval-matrix?docType=${docType}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Error al cargar la matriz de autorización");
      return data as { rules: MatrixRule[] };
    },
    staleTime: 30 * 1000,
  });
}

export interface SaveMatrixResult {
  rules: MatrixRule[];
  /** Huecos en los rangos: avisos no bloqueantes del servidor. */
  warnings: string[];
}

/** Reemplaza la matriz completa de un docType. Errores de validación llegan como excepción con mensaje del API. */
export function useSaveApprovalMatrix(docType: "OC" | "OS") {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (rules: MatrixRule[]) => {
      try {
        return await postJson("/api/approval-matrix", { docType, rules }, "PUT") as Promise<SaveMatrixResult>;
      } catch (err) {
        throw err instanceof Error ? err : new Error("Error al guardar la matriz");
      }
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["service-orders", "matrix"] }),
  });
}

// ── Controles de solicitud y emisión (C16.2) ──

export type DelegationAction = "REQUEST" | "EMIT";
export type DelegationScope = "COMPANY" | "BRANCH" | "CATEGORY";

export interface DelegationRule {
  id?: string;
  action: DelegationAction;
  scope: DelegationScope;
  branchId: string | null;
  category: string | null;
  requiredRole: string;
  active: boolean;
}

export interface DelegationSummary {
  REQUEST: { reglas: DelegationRule[]; descripcion: string };
  EMIT: { reglas: DelegationRule[]; descripcion: string };
}

/**
 * Controles de quién solicita y quién emite (ADMIN+, igual que la matriz).
 *
 * El servidor devuelve además una descripción legible por acción: con ella la
 * tarjeta puede decir qué pasa hoy sin tener que reinterpretar las reglas en el
 * cliente, que es donde una copia de la política se vuelve falsa.
 */
export function usePurchaseDelegation() {
  return useQuery({
    queryKey: ["service-orders", "delegacion-compras"],
    queryFn: async () => {
      const res = await fetch("/api/purchase-delegation");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Error al cargar los controles de compras");
      return data as DelegationSummary;
    },
    staleTime: 30 * 1000,
  });
}

/** Reemplaza los controles de UNA acción. Los errores del servidor llegan como excepción. */
export function useSavePurchaseDelegation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ accion, reglas }: { accion: DelegationAction; reglas: DelegationRule[] }) => {
      const res = await fetch("/api/purchase-delegation", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: accion, rules: reglas }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Error al guardar los controles de compras");
      return data as DelegationSummary & { warnings: string[] };
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["service-orders", "delegacion-compras"] }),
  });
}

// ── Catálogos auxiliares ──

export function useCostCenters(includeInactive = false) {
  return useQuery({
    queryKey: ["cost-centers", includeInactive],
    queryFn: async () => {
      const res = await fetch(`/api/cost-centers${includeInactive ? "?includeInactive=1" : ""}`);
      if (!res.ok) throw new Error("Error al cargar centros de costo");
      return res.json() as Promise<{
        costCenters: Array<{ id: string; code: string; name: string; accountingLine: string | null }>;
      }>;
    },
    staleTime: 60 * 1000,
  });
}
