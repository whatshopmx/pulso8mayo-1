"use client";

import { useCallback, useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { 
    Building2, 
    Mail, 
    Phone, 
    MapPin, 
    FileText,
    Calendar,
    Edit,
    Plus,
    Trash2,
    ClipboardCheck,
    CalendarClock,
    TrendingDown,
    ShieldAlert,
    TrendingUp,
    History,
    Sparkles,
    Clock,
    AlertTriangle,
    Loader2,
    MessageCircle,
    Wallet,
    RefreshCw
} from "lucide-react";
import { format } from "date-fns";
import { paymentConditionsLabel } from "@/lib/inventory/supplier-payment";
import { es } from "date-fns/locale";
import { toast } from "sonner";
import { SupplierItemDialog } from "./supplier-item-dialog";

interface Supplier {
    id: string;
    name: string;
    contactName?: string;
    email?: string;
    phone?: string;
    address?: string;
    taxId?: string;
    active: boolean;
    matchTolerancePercent?: number;
    /** Días de crédito acordados. 0 = pago de contado. */
    paymentTermsDays?: number;
    /** Forma de pago acordada. null = sin especificar. */
    paymentMethod?: string | null;
    payeeName?: string | null;
    createdAt: string;
    updatedAt: string;
}

export type SupplierDetailTab = "general" | "catalog" | "purchases" | "evaluation";

interface SupplierDetailProps {
    supplier: Supplier;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onEdit?: () => void;
    initialTab?: SupplierDetailTab;
}

function buildWhatsAppHref(phone: string, supplierName: string): string | null {
    const digits = phone.replace(/\D/g, "");
    if (digits.length < 10) return null;
    const normalized = digits.length === 10 ? `52${digits}` : digits;
    const text = encodeURIComponent(`Hola ${supplierName}, te contacto respecto a nuestros pedidos y recepciones.`);
    return `https://wa.me/${normalized}?text=${text}`;
}

interface SupplierItem {
    id: string;
    itemId: string;
    name: string;
    category: string | null;
    unit: string;
    supplierSku: string | null;
    price: number | null;
    presentation: string | null;
    leadTimeDays: number;
    baseLastCost: number | null;
}

interface PurchaseOrder {
    id: string;
    poNumber: string;
    status: string;
    totalAmount: number;
    createdAt: string;
}

interface SupplierClaim {
    id: string;
    claimNumber: string;
    status: string;
    type: string;
    totalAmount: number;
    description: string | null;
    createdAt: string;
}

interface SupplierMetrics {
    totalOrders: number;
    completedOrders: number;
    totalSpend: number;
    totalClaims: number;
    resolvedClaims: number;
    totalClaimImpact: number;
    accuracyRate: number;
}

export function SupplierDetail({
    supplier,
    open,
    onOpenChange,
    onEdit,
    initialTab = "general",
}: SupplierDetailProps) {
    const [activeTab, setActiveTab] = useState<SupplierDetailTab>(initialTab);
    const [supplierItemsList, setSupplierItemsList] = useState<SupplierItem[]>([]);
    const [loadingItems, setLoadingItems] = useState(false);
    const [itemsError, setItemsError] = useState<string | null>(null);
    const [itemsLoadedForId, setItemsLoadedForId] = useState<string | null>(null);
    const [isLinkDialogOpen, setIsLinkDialogOpen] = useState(false);
    const [pendingUnlinkItem, setPendingUnlinkItem] = useState<{ itemId: string; name: string } | null>(null);
    const [unlinking, setUnlinking] = useState(false);

    // Purchase History & Metrics states
    const [purchases, setPurchases] = useState<PurchaseOrder[]>([]);
    const [claims, setClaims] = useState<SupplierClaim[]>([]);
    const [metrics, setMetrics] = useState<SupplierMetrics | null>(null);
    const [scorecard, setScorecard] = useState<{
        punctualityScore: number;
        qualityScore: number;
        nom251ComplianceScore: number;
        totalScore: number;
        tier: "EXCELENTE" | "ACEPTABLE" | "EN_RIESGO" | "CRITICO";
        stats: {
            totalOrders: number;
            onTimeDeliveries: number;
            lateDeliveries: number;
            punctualityRate: number;
            totalReceivings: number;
            flawlessReceivings: number;
            discrepancyCount: number;
            qualityRate: number;
            temperatureLogsCount: number;
            compliantTempCount: number;
            tempComplianceRate: number;
            totalClaimsCount: number;
        };
    } | null>(null);
    const [loadingMetrics, setLoadingMetrics] = useState(false);
    const [metricsError, setMetricsError] = useState<string | null>(null);
    const [metricsLoadedForId, setMetricsLoadedForId] = useState<string | null>(null);

    const fetchSupplierItems = useCallback(async (signal?: AbortSignal) => {
        if (!supplier.id) return;
        setLoadingItems(true);
        setItemsError(null);
        try {
            const res = await fetch(`/api/inventory/suppliers/${supplier.id}/items`, { signal });
            if (res.ok) {
                const data = await res.json();
                setSupplierItemsList(data.items || []);
                setItemsLoadedForId(supplier.id);
            } else {
                setItemsError("No se pudo cargar el catálogo del proveedor.");
            }
        } catch (err) {
            if ((err as Error).name !== "AbortError") {
                console.error("Fetch supplier items error:", err);
                setItemsError("Error de conexión al cargar el catálogo.");
            }
        } finally {
            if (!signal?.aborted) {
                setLoadingItems(false);
            }
        }
    }, [supplier.id]);

    const fetchMetricsAndHistory = useCallback(async (signal?: AbortSignal) => {
        if (!supplier.id) return;
        setLoadingMetrics(true);
        setMetricsError(null);
        try {
            const [metricsRes, scorecardRes] = await Promise.all([
                fetch(`/api/inventory/suppliers/${supplier.id}/metrics`, { signal }),
                fetch(`/api/inventory/suppliers/${supplier.id}/scorecard`, { signal }),
            ]);

            if (metricsRes.ok) {
                const data = await metricsRes.json();
                setPurchases(data.purchases || []);
                setClaims(data.claims || []);
                setMetrics(data.metrics || null);
            }

            if (scorecardRes.ok) {
                const scData = await scorecardRes.json();
                setScorecard(scData.data || null);
            }

            if (!metricsRes.ok && !scorecardRes.ok) {
                setMetricsError("No se pudieron cargar el historial ni los indicadores.");
            } else {
                setMetricsLoadedForId(supplier.id);
            }
        } catch (err) {
            if ((err as Error).name !== "AbortError") {
                console.error("Fetch metrics/scorecard error:", err);
                setMetricsError("Error de conexión al cargar métricas.");
            }
        } finally {
            if (!signal?.aborted) {
                setLoadingMetrics(false);
            }
        }
    }, [supplier.id]);

    useEffect(() => {
        if (!open) return;
        setActiveTab(initialTab);
    }, [open, supplier.id, initialTab]);

    useEffect(() => {
        if (!open || !supplier.id) return;
        const controller = new AbortController();

        if (activeTab === "catalog" && itemsLoadedForId !== supplier.id) {
            fetchSupplierItems(controller.signal);
        } else if (
            (activeTab === "purchases" || activeTab === "evaluation") &&
            metricsLoadedForId !== supplier.id
        ) {
            fetchMetricsAndHistory(controller.signal);
        }

        return () => controller.abort();
    }, [
        open,
        activeTab,
        supplier.id,
        itemsLoadedForId,
        metricsLoadedForId,
        fetchSupplierItems,
        fetchMetricsAndHistory,
    ]);

    const handleConfirmUnlinkItem = async () => {
        if (!pendingUnlinkItem) return;
        setUnlinking(true);
        try {
            const res = await fetch(
                `/api/inventory/suppliers/${supplier.id}/items?itemId=${encodeURIComponent(pendingUnlinkItem.itemId)}`,
                { method: "DELETE" }
            );
            if (res.ok) {
                toast.success("Insumo desvinculado con éxito");
                setPendingUnlinkItem(null);
                fetchSupplierItems();
            } else {
                const data = await res.json();
                toast.error(data.error || "Error al desvincular insumo");
            }
        } catch (err) {
            console.error("Unlink item error:", err);
            toast.error("Error de red al desvincular insumo");
        } finally {
            setUnlinking(false);
        }
    };

    // PO Status translates and colors
    const getPoStatusBadge = (status: string) => {
        const colors: Record<string, string> = {
            DRAFT: "bg-muted text-muted-foreground border-border",
            PENDING_APPROVAL: "bg-info/10 text-info border-info/20",
            APPROVED: "bg-accent/15 text-accent-foreground border-accent/30",
            SENT: "bg-accent/15 text-accent-foreground border-accent/30",
            PARTIALLY_RECEIVED: "bg-warning/10 text-warning-text border-warning/20",
            CLOSED: "bg-success/10 text-success-text border-success/20",
            RECEIVED: "bg-success/10 text-success-text border-success/20",
            CANCELLED: "bg-destructive/10 text-destructive border-destructive/20",
        };
        const labels: Record<string, string> = {
            DRAFT: "Borrador",
            PENDING_APPROVAL: "Por Aprobar",
            APPROVED: "Aprobada",
            SENT: "Enviada",
            PARTIALLY_RECEIVED: "Recepción Parcial",
            CLOSED: "Cerrada",
            RECEIVED: "Recibida",
            CANCELLED: "Cancelada",
        };
        return (
            <Badge variant="outline" className={`font-mono text-xs ${colors[status] || ""}`}>
                {labels[status] || status}
            </Badge>
        );
    };

    // Claim Status translates
    const getClaimStatusBadge = (status: string) => {
        const colors: Record<string, string> = {
            OPEN: "bg-destructive/10 text-destructive border-destructive/20",
            IN_PROGRESS: "bg-warning/10 text-warning-text border-warning/20",
            RESOLVED: "bg-success/10 text-success-text border-success/20",
            CLOSED: "bg-muted text-muted-foreground border-border",
        };
        const labels: Record<string, string> = {
            OPEN: "Abierto",
            IN_PROGRESS: "En Proceso",
            RESOLVED: "Resuelto",
            CLOSED: "Cerrado",
        };
        return (
            <Badge variant="outline" className={`font-mono text-xs ${colors[status] || ""}`}>
                {labels[status] || status}
            </Badge>
        );
    };

    const whatsAppHref = supplier.phone ? buildWhatsAppHref(supplier.phone, supplier.name) : null;
    const hasContactInfo = Boolean(supplier.email || supplier.phone || supplier.address);

    return (
        <>
            <Dialog open={open} onOpenChange={onOpenChange}>
                <DialogContent className="sm:max-w-4xl overflow-y-auto flex flex-col p-6">
                    <DialogHeader className="pr-10">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="space-y-1">
                                <DialogTitle className="text-xl flex items-center gap-2">
                                    <Building2 className="w-5 h-5 text-primary shrink-0" aria-hidden="true" />
                                    <span>{supplier.name}</span>
                                    {!supplier.active && (
                                        <Badge variant="secondary">Inactivo</Badge>
                                    )}
                                </DialogTitle>
                                <DialogDescription>
                                    Gestión completa, catálogo, compras e incidencias
                                </DialogDescription>
                            </div>
                        </div>
                    </DialogHeader>

                    <Tabs
                        value={activeTab}
                        onValueChange={(v) => setActiveTab(v as SupplierDetailTab)}
                        className="mt-4 flex-1"
                    >
                        <TabsList className="grid grid-cols-2 sm:grid-cols-4 w-full h-auto p-1">
                            <TabsTrigger value="general">Información General</TabsTrigger>
                            <TabsTrigger value="catalog">Catálogo de Insumos</TabsTrigger>
                            <TabsTrigger value="purchases">Historial de Compras</TabsTrigger>
                            <TabsTrigger value="evaluation">Desempeño y Reclamos</TabsTrigger>
                        </TabsList>

                        {/* TAB 1: General Info */}
                        <TabsContent value="general" className="space-y-4 pt-4">
                            <div className="grid gap-4 md:grid-cols-2">
                                <Card>
                                    <CardHeader className="pb-2">
                                        <CardTitle className="text-base flex items-center gap-2">
                                            <Building2 className="w-4 h-4 text-muted-foreground" />
                                            Identificación Fiscal
                                        </CardTitle>
                                    </CardHeader>
                                    <CardContent className="space-y-3">
                                        <div className="flex items-center gap-2">
                                            <FileText className="w-4 h-4 text-muted-foreground" />
                                            <span className="text-sm font-medium">RFC:</span>
                                            <span className="text-sm text-muted-foreground font-mono">{supplier.taxId || "No Registrado"}</span>
                                        </div>
                                        {supplier.contactName && (
                                            <div className="flex items-center gap-2">
                                                <Building2 className="w-4 h-4 text-muted-foreground" />
                                                <span className="text-sm font-medium">Contacto:</span>
                                                <span className="text-sm text-muted-foreground">{supplier.contactName}</span>
                                            </div>
                                        )}
                                        <div className="flex items-center gap-2">
                                            <ClipboardCheck className="w-4 h-4 text-muted-foreground" />
                                            <span className="text-sm font-medium">Tolerancia de Desvío:</span>
                                            <span className="text-sm text-muted-foreground font-mono">{supplier.matchTolerancePercent !== undefined ? `${supplier.matchTolerancePercent}%` : "5%"}</span>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            <CalendarClock className="w-4 h-4 text-muted-foreground shrink-0" aria-hidden="true" />
                                            <span className="text-sm font-medium">Condiciones de pago:</span>
                                            <span className="text-sm text-muted-foreground">
                                                {paymentConditionsLabel(supplier.paymentTermsDays, supplier.paymentMethod)}
                                            </span>
                                        </div>
                                        {supplier.payeeName && (
                                            <div className="flex items-center gap-2">
                                                <Wallet className="w-4 h-4 text-muted-foreground shrink-0" aria-hidden="true" />
                                                <span className="text-sm font-medium">Contraparte CxP:</span>
                                                <Badge variant="secondary" className="text-xs font-normal">
                                                    {supplier.payeeName}
                                                </Badge>
                                            </div>
                                        )}
                                    </CardContent>
                                </Card>

                                <Card>
                                    <CardHeader className="pb-2">
                                        <CardTitle className="text-base flex items-center gap-2">
                                            <Mail className="w-4 h-4 text-muted-foreground" aria-hidden="true" />
                                            Contacto Comercial
                                        </CardTitle>
                                    </CardHeader>
                                    <CardContent className="space-y-3">
                                        {!hasContactInfo ? (
                                            <p className="text-sm text-muted-foreground">
                                                Sin datos de contacto registrados.
                                            </p>
                                        ) : (
                                            <>
                                                {supplier.email && (
                                                    <div className="flex items-center gap-2">
                                                        <Mail className="w-4 h-4 text-muted-foreground shrink-0" aria-hidden="true" />
                                                        <span className="text-sm font-medium">Email:</span>
                                                        <a href={`mailto:${supplier.email}`} className="text-sm text-primary hover:underline truncate">
                                                            {supplier.email}
                                                        </a>
                                                    </div>
                                                )}
                                                {supplier.phone && (
                                                    <div className="flex flex-wrap items-center gap-2">
                                                        <Phone className="w-4 h-4 text-muted-foreground shrink-0" aria-hidden="true" />
                                                        <span className="text-sm font-medium">Teléfono:</span>
                                                        <a href={`tel:${supplier.phone}`} className="text-sm text-primary hover:underline">
                                                            {supplier.phone}
                                                        </a>
                                                        {whatsAppHref && (
                                                            <Button asChild variant="outline" size="sm" className="h-8 gap-1.5 ml-auto">
                                                                <a href={whatsAppHref} target="_blank" rel="noopener noreferrer">
                                                                    <MessageCircle className="w-3.5 h-3.5 text-success-text" aria-hidden="true" />
                                                                    WhatsApp
                                                                </a>
                                                            </Button>
                                                        )}
                                                    </div>
                                                )}
                                                {supplier.address && (
                                                    <div className="flex items-center gap-2">
                                                        <MapPin className="w-4 h-4 text-muted-foreground shrink-0" aria-hidden="true" />
                                                        <span className="text-sm font-medium">Dirección:</span>
                                                        <span className="text-sm text-muted-foreground">{supplier.address}</span>
                                                    </div>
                                                )}
                                            </>
                                        )}
                                    </CardContent>
                                </Card>
                            </div>

                            <Card>
                                <CardHeader className="pb-2">
                                    <CardTitle className="text-base flex items-center gap-2">
                                        <Calendar className="w-4 h-4 text-muted-foreground" />
                                        Registro en Sistema
                                    </CardTitle>
                                </CardHeader>
                                <CardContent className="grid grid-cols-2 gap-4 text-sm">
                                    <div>
                                        <span className="text-muted-foreground block text-xs">Fecha de Alta</span>
                                        <span className="font-medium">{format(new Date(supplier.createdAt), "dd MMMM yyyy", { locale: es })}</span>
                                    </div>
                                    <div>
                                        <span className="text-muted-foreground block text-xs">Última Modificación</span>
                                        <span className="font-medium">{format(new Date(supplier.updatedAt), "dd MMMM yyyy HH:mm", { locale: es })}</span>
                                    </div>
                                </CardContent>
                            </Card>
                        </TabsContent>

                        {/* TAB 2: Catalog */}
                        <TabsContent value="catalog" className="space-y-4 pt-4">
                            <div className="flex justify-between items-center">
                                <h3 className="text-sm font-semibold">Productos Surtidos ({supplierItemsList.length})</h3>
                                <Button size="sm" className="gap-1" onClick={() => setIsLinkDialogOpen(true)}>
                                    <Plus className="w-4 h-4" /> Vincular Insumo
                                </Button>
                            </div>

                            {loadingItems ? (
                                <div className="flex items-center justify-center py-12">
                                    <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
                                </div>
                            ) : itemsError ? (
                                <div className="text-center py-10 border border-dashed rounded-lg space-y-3">
                                    <p className="text-sm text-destructive">{itemsError}</p>
                                    <Button variant="outline" size="sm" className="gap-1.5" onClick={() => fetchSupplierItems()}>
                                        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                                        Reintentar
                                    </Button>
                                </div>
                            ) : supplierItemsList.length === 0 ? (
                                <div className="text-center py-12 border border-dashed rounded-lg">
                                    <FileText className="w-8 h-8 text-muted-foreground mx-auto mb-2" aria-hidden="true" />
                                    <p className="text-sm text-muted-foreground">No hay insumos vinculados a este proveedor.</p>
                                    <Button variant="outline" size="sm" className="mt-4" onClick={() => setIsLinkDialogOpen(true)}>
                                        Vincular primer insumo
                                    </Button>
                                </div>
                            ) : (
                                <div className="border rounded-md overflow-x-auto">
                                    <Table>
                                        <TableHeader>
                                            <TableRow>
                                                <TableHead>Nombre</TableHead>
                                                <TableHead>SKU Proveedor</TableHead>
                                                <TableHead>Presentación</TableHead>
                                                <TableHead>Costo Pactado</TableHead>
                                                <TableHead>Entrega</TableHead>
                                                <TableHead className="text-right">Acción</TableHead>
                                            </TableRow>
                                        </TableHeader>
                                        <TableBody>
                                            {supplierItemsList.map((item) => (
                                                <TableRow key={item.id}>
                                                    <TableCell className="font-medium">
                                                        <div>{item.name}</div>
                                                        <div className="text-xs text-muted-foreground capitalize">{item.category || "Insumo"} • {item.unit}</div>
                                                    </TableCell>
                                                    <TableCell className="font-mono text-xs">{item.supplierSku || "—"}</TableCell>
                                                    <TableCell>{item.presentation || "—"}</TableCell>
                                                    <TableCell className="font-mono font-semibold">
                                                        {item.price !== null && item.price !== undefined ? `$${item.price.toFixed(2)}` : "—"}
                                                    </TableCell>
                                                    <TableCell className="font-mono">{item.leadTimeDays} días</TableCell>
                                                    <TableCell className="text-right">
                                                        <Button
                                                            variant="ghost"
                                                            size="icon"
                                                            className="h-11 w-11 sm:h-9 sm:w-9 text-destructive"
                                                            aria-label={`Desvincular ${item.name}`}
                                                            onClick={() => setPendingUnlinkItem({ itemId: item.itemId, name: item.name })}
                                                        >
                                                            <Trash2 className="w-4 h-4" aria-hidden="true" />
                                                        </Button>
                                                    </TableCell>
                                                </TableRow>
                                            ))}
                                        </TableBody>
                                    </Table>
                                </div>
                            )}
                        </TabsContent>

                        {/* TAB 3: Purchases */}
                        <TabsContent value="purchases" className="space-y-4 pt-4">
                            <h3 className="text-sm font-semibold">Órdenes de Compra Realizadas ({purchases.length})</h3>

                            {loadingMetrics ? (
                                <div className="flex items-center justify-center py-12">
                                    <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
                                </div>
                            ) : metricsError ? (
                                <div className="text-center py-10 border border-dashed rounded-lg space-y-3">
                                    <p className="text-sm text-destructive">{metricsError}</p>
                                    <Button variant="outline" size="sm" className="gap-1.5" onClick={() => fetchMetricsAndHistory()}>
                                        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                                        Reintentar
                                    </Button>
                                </div>
                            ) : purchases.length === 0 ? (
                                <div className="text-center py-12 border border-dashed rounded-lg">
                                    <History className="w-8 h-8 text-muted-foreground/50 mx-auto mb-2" />
                                    <p className="text-sm text-muted-foreground">No hay órdenes de compra registradas para este proveedor.</p>
                                </div>
                            ) : (
                                <div className="border rounded-md overflow-x-auto">
                                    <Table>
                                        <TableHeader>
                                            <TableRow>
                                                <TableHead>Número de OC</TableHead>
                                                <TableHead>Fecha</TableHead>
                                                <TableHead>Estado</TableHead>
                                                <TableHead className="text-right">Monto Total</TableHead>
                                            </TableRow>
                                        </TableHeader>
                                        <TableBody>
                                            {purchases.map((po) => (
                                                <TableRow key={po.id}>
                                                    <TableCell className="font-bold">{po.poNumber}</TableCell>
                                                    <TableCell className="text-xs">
                                                        {format(new Date(po.createdAt), "dd/MM/yyyy HH:mm", { locale: es })}
                                                    </TableCell>
                                                    <TableCell>{getPoStatusBadge(po.status)}</TableCell>
                                                    <TableCell className="text-right font-mono font-bold">
                                                        ${po.totalAmount.toFixed(2)}
                                                    </TableCell>
                                                </TableRow>
                                            ))}
                                        </TableBody>
                                    </Table>
                                </div>
                            )}
                        </TabsContent>

                        {/* TAB 4: Evaluation */}
                        <TabsContent value="evaluation" className="space-y-6 pt-4">
                            {loadingMetrics ? (
                                <div className="flex items-center justify-center py-12">
                                    <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
                                </div>
                            ) : metricsError ? (
                                <div className="text-center py-10 border border-dashed rounded-lg space-y-3">
                                    <p className="text-sm text-destructive">{metricsError}</p>
                                    <Button variant="outline" size="sm" className="gap-1.5" onClick={() => fetchMetricsAndHistory()}>
                                        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                                        Reintentar
                                    </Button>
                                </div>
                            ) : (
                                <>
                                    {/* 3-Pillar Scorecard (NOM-251 / Puntualidad / Calidad) */}
                                    {scorecard && (
                                        <div className="border rounded-lg p-5 bg-card space-y-4">
                                            <div className="flex flex-wrap items-start justify-between gap-3">
                                                <div>
                                                    <h3 className="text-sm font-semibold flex items-center gap-2">
                                                        <Sparkles className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
                                                        Evaluación de Desempeño y NOM-251
                                                    </h3>
                                                    <p className="text-xs text-muted-foreground">
                                                        Evaluación integral de 90 días (Puntualidad 35% · Calidad 35% · Cadena Frío 30%)
                                                    </p>
                                                </div>
                                                <div className="flex items-center gap-2">
                                                    <span className="font-mono text-2xl font-bold">
                                                        {scorecard.totalScore}
                                                        <span className="text-xs font-normal text-muted-foreground">/100</span>
                                                    </span>
                                                    <Badge
                                                        variant="outline"
                                                        className={`text-xs font-semibold uppercase ${
                                                            scorecard.tier === "EXCELENTE"
                                                                ? "bg-success/10 text-success-text border-success/30"
                                                                : scorecard.tier === "ACEPTABLE"
                                                                ? "bg-info/10 text-info border-info/30"
                                                                : scorecard.tier === "EN_RIESGO"
                                                                ? "bg-warning/10 text-warning-text border-warning/30"
                                                                : "bg-destructive/10 text-destructive border-destructive/30"
                                                        }`}
                                                    >
                                                        {scorecard.tier.replace("_", " ")}
                                                    </Badge>
                                                </div>
                                            </div>

                                            {/* 3 Pillars Grid */}
                                            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2">
                                                <div className="p-3 border rounded-md bg-muted/40 space-y-1.5">
                                                    <div className="flex justify-between items-center text-xs">
                                                        <span className="text-muted-foreground flex items-center gap-1.5">
                                                            <Clock className="w-3.5 h-3.5 text-info" aria-hidden="true" /> Puntualidad (35%)
                                                        </span>
                                                        <span className="font-mono font-bold">{scorecard.punctualityScore}%</span>
                                                    </div>
                                                    <div
                                                        role="progressbar"
                                                        aria-label="Puntualidad"
                                                        aria-valuenow={scorecard.punctualityScore}
                                                        aria-valuemin={0}
                                                        aria-valuemax={100}
                                                        className="w-full bg-muted rounded-full h-1.5 overflow-hidden"
                                                    >
                                                        <div className="bg-info h-1.5 rounded-full" style={{ width: `${scorecard.punctualityScore}%` }} />
                                                    </div>
                                                    <span className="text-xs text-muted-foreground block">
                                                        {scorecard.stats.onTimeDeliveries} a tiempo de {scorecard.stats.onTimeDeliveries + scorecard.stats.lateDeliveries}
                                                    </span>
                                                </div>

                                                <div className="p-3 border rounded-md bg-muted/40 space-y-1.5">
                                                    <div className="flex justify-between items-center text-xs">
                                                        <span className="text-muted-foreground flex items-center gap-1.5">
                                                            <ClipboardCheck className="w-3.5 h-3.5 text-success-text" aria-hidden="true" /> Calidad (35%)
                                                        </span>
                                                        <span className="font-mono font-bold">{scorecard.qualityScore}%</span>
                                                    </div>
                                                    <div
                                                        role="progressbar"
                                                        aria-label="Calidad de recepción"
                                                        aria-valuenow={scorecard.qualityScore}
                                                        aria-valuemin={0}
                                                        aria-valuemax={100}
                                                        className="w-full bg-muted rounded-full h-1.5 overflow-hidden"
                                                    >
                                                        <div className="bg-success h-1.5 rounded-full" style={{ width: `${scorecard.qualityScore}%` }} />
                                                    </div>
                                                    <span className="text-xs text-muted-foreground block">
                                                        {scorecard.stats.flawlessReceivings} recepciones conformes
                                                    </span>
                                                </div>

                                                <div className="p-3 border rounded-md bg-muted/40 space-y-1.5">
                                                    <div className="flex justify-between items-center text-xs">
                                                        <span className="text-muted-foreground flex items-center gap-1.5">
                                                            <ShieldAlert className="w-3.5 h-3.5 text-warning-text" aria-hidden="true" /> Cadena Frío NOM-251 (30%)
                                                        </span>
                                                        <span className="font-mono font-bold">{scorecard.nom251ComplianceScore}%</span>
                                                    </div>
                                                    <div
                                                        role="progressbar"
                                                        aria-label="Cumplimiento Cadena Frío NOM-251"
                                                        aria-valuenow={scorecard.nom251ComplianceScore}
                                                        aria-valuemin={0}
                                                        aria-valuemax={100}
                                                        className="w-full bg-muted rounded-full h-1.5 overflow-hidden"
                                                    >
                                                        <div className="bg-warning h-1.5 rounded-full" style={{ width: `${scorecard.nom251ComplianceScore}%` }} />
                                                    </div>
                                                    <span className="text-xs text-muted-foreground block">
                                                        {scorecard.stats.compliantTempCount} de {scorecard.stats.temperatureLogsCount} lecturas dentro de rango
                                                    </span>
                                                </div>
                                            </div>
                                        </div>
                                    )}

                                    {/* Dashboard metrics widgets */}
                                    {metrics && (
                                        <div className="border rounded-lg bg-card divide-y divide-border font-sans">
                                            <div className="flex items-center justify-between p-4">
                                                <div className="flex items-center gap-2">
                                                    <ClipboardCheck className={`w-4 h-4 ${metrics.accuracyRate > 90 ? "text-success-text" : metrics.accuracyRate > 75 ? "text-warning-text" : "text-destructive"}`} aria-hidden="true" />
                                                    <span className="text-sm font-medium text-foreground">Efectividad de Entrega</span>
                                                </div>
                                                <div className="text-right">
                                                    <span className="font-mono text-base font-bold text-foreground">{metrics.accuracyRate}%</span>
                                                    <span className="text-xs text-muted-foreground block">Órdenes sin incidencias</span>
                                                </div>
                                            </div>

                                            <div className="flex items-center justify-between p-4">
                                                <div className="flex items-center gap-2">
                                                    <TrendingUp className="w-4 h-4 text-primary" aria-hidden="true" />
                                                    <span className="text-sm font-medium text-foreground">Monto de Compra Total</span>
                                                </div>
                                                <div className="text-right">
                                                    <span className="font-mono text-base font-bold text-foreground">
                                                        ${metrics.totalSpend.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                    </span>
                                                    <span className="text-xs text-muted-foreground block">Excluye canceladas</span>
                                                </div>
                                            </div>

                                            <div className="flex items-center justify-between p-4">
                                                <div className="flex items-center gap-2">
                                                    <ShieldAlert className={`w-4 h-4 ${metrics.totalClaims > 0 ? "text-warning-text" : "text-muted-foreground"}`} aria-hidden="true" />
                                                    <span className="text-sm font-medium text-foreground">Reclamos Registrados</span>
                                                </div>
                                                <div className="text-right">
                                                    <span className="font-mono text-base font-bold text-foreground">{metrics.totalClaims}</span>
                                                    <span className="text-xs text-muted-foreground block">{metrics.resolvedClaims} resueltos</span>
                                                </div>
                                            </div>

                                            <div className="flex items-center justify-between p-4">
                                                <div className="flex items-center gap-2">
                                                    <TrendingDown className="w-4 h-4 text-destructive" aria-hidden="true" />
                                                    <span className="text-sm font-medium text-foreground">Impacto Financiero de Reclamos</span>
                                                </div>
                                                <div className="text-right">
                                                    <span className="font-mono text-base font-bold text-destructive">
                                                        ${metrics.totalClaimImpact.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                    </span>
                                                    <span className="text-xs text-muted-foreground block">Pérdidas acumuladas</span>
                                                </div>
                                            </div>
                                        </div>
                                    )}

                                    {/* Claims Table */}
                                    <div className="space-y-2">
                                        <h3 className="text-sm font-semibold flex items-center gap-2">
                                            <AlertTriangle className="w-4 h-4 text-warning-text" aria-hidden="true" />
                                            Reclamos e Incidencias en Recepción
                                        </h3>
                                        {claims.length === 0 ? (
                                            <div className="text-center py-8 border border-dashed rounded-lg text-xs text-muted-foreground">
                                                El proveedor tiene un desempeño excelente. Cero reclamos registrados.
                                            </div>
                                        ) : (
                                            <div className="border rounded-md overflow-x-auto">
                                                <Table>
                                                    <TableHeader>
                                                        <TableRow>
                                                            <TableHead>Código</TableHead>
                                                            <TableHead>Tipo</TableHead>
                                                            <TableHead>Detalle</TableHead>
                                                            <TableHead>Fecha</TableHead>
                                                            <TableHead>Estado</TableHead>
                                                            <TableHead className="text-right">Importe</TableHead>
                                                        </TableRow>
                                                    </TableHeader>
                                                    <TableBody>
                                                        {claims.map((claim) => (
                                                            <TableRow key={claim.id} className="text-xs">
                                                                <TableCell className="font-bold">{claim.claimNumber}</TableCell>
                                                                <TableCell className="capitalize font-mono">{claim.type.toLowerCase()}</TableCell>
                                                                <TableCell className="max-w-[200px] truncate" title={claim.description || ""}>
                                                                    {claim.description || "Sin descripción"}
                                                                </TableCell>
                                                                <TableCell>
                                                                    {format(new Date(claim.createdAt), "dd/MM/yyyy")}
                                                                </TableCell>
                                                                <TableCell>{getClaimStatusBadge(claim.status)}</TableCell>
                                                                <TableCell className="text-right font-mono font-semibold text-destructive">
                                                                    ${claim.totalAmount.toFixed(2)}
                                                                </TableCell>
                                                            </TableRow>
                                                        ))}
                                                    </TableBody>
                                                </Table>
                                            </div>
                                        )}
                                    </div>
                                </>
                            )}
                        </TabsContent>
                    </Tabs>

                    <DialogFooter className="mt-6 border-t pt-4">
                        <Button
                            variant="outline"
                            onClick={() => onOpenChange(false)}
                        >
                            Cerrar
                        </Button>
                        <Button
                            onClick={() => {
                                onOpenChange(false);
                                onEdit?.();
                            }}
                            className="gap-2"
                        >
                            <Edit className="w-4 h-4" />
                            Editar Proveedor
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* SupplierItemDialog for linking items */}
            <SupplierItemDialog
                supplierId={supplier.id}
                open={isLinkDialogOpen}
                onOpenChange={setIsLinkDialogOpen}
                onSuccess={() => fetchSupplierItems()}
            />

            <AlertDialog
                open={Boolean(pendingUnlinkItem)}
                onOpenChange={(nextOpen) => {
                    if (!nextOpen && !unlinking) setPendingUnlinkItem(null);
                }}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>¿Desvincular insumo del proveedor?</AlertDialogTitle>
                        <AlertDialogDescription>
                            Se quitará <strong>{pendingUnlinkItem?.name}</strong> del catálogo de {supplier.name}. El insumo seguirá existiendo en tu inventario maestro y en órdenes de compra anteriores.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={unlinking}>Cancelar</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={(e) => {
                                e.preventDefault();
                                handleConfirmUnlinkItem();
                            }}
                            disabled={unlinking}
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                        >
                            {unlinking ? "Desvinculando..." : "Desvincular"}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    );
}
