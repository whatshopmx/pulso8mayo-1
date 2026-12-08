"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
    DialogDescription,
} from "@/components/ui/dialog";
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
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table";
import { DataTableSkeleton } from "@/components/shared/skeletons";
import {
    Plus,
    Search,
    Building2,
    CalendarClock,
    Edit,
    Eye,
    MessageCircle,
    PowerOff,
    RefreshCw,
    X,
} from "lucide-react";
import { toast } from "sonner";
import { SupplierForm } from "./supplier-form";
import { SupplierDetail, type SupplierDetailTab } from "./supplier-detail";
import { SupplierVarianceCard, type SupplierVariance } from "./supplier-variance-card";
import { paymentConditionsLabel } from "@/lib/inventory/supplier-payment";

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
    payeeId?: string | null;
    payeeName?: string | null;
    createdAt: string;
    updatedAt: string;
}

type StatusFilter = "active" | "inactive" | "all";

interface SupplierListProps {
    companyId?: string;
}

function buildWhatsAppHref(phone: string, supplierName: string): string | null {
    const digits = phone.replace(/\D/g, "");
    if (digits.length < 10) return null;
    const normalized = digits.length === 10 ? `52${digits}` : digits;
    const text = encodeURIComponent(`Hola ${supplierName}, te contacto respecto a nuestros pedidos y recepciones.`);
    return `https://wa.me/${normalized}?text=${text}`;
}

export function SupplierList({ companyId }: SupplierListProps) {
    const [suppliers, setSuppliers] = useState<Supplier[]>([]);
    const [loading, setLoading] = useState(true);
    const [fetchError, setFetchError] = useState<string | null>(null);
    const [searchTerm, setSearchTerm] = useState("");
    const [statusFilter, setStatusFilter] = useState<StatusFilter>("active");
    const [varianceBySupplierId, setVarianceBySupplierId] = useState<Record<string, SupplierVariance>>({});

    const [selectedSupplier, setSelectedSupplier] = useState<Supplier | null>(null);
    const [detailInitialTab, setDetailInitialTab] = useState<SupplierDetailTab>("general");
    const [isDetailOpen, setIsDetailOpen] = useState(false);

    const [isFormOpen, setIsFormOpen] = useState(false);
    const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);

    const [pendingDeactivate, setPendingDeactivate] = useState<Supplier | null>(null);
    const [deactivating, setDeactivating] = useState(false);

    const isFirstMount = useRef(true);

    const fetchSuppliers = useCallback(
        async (query: string, signal?: AbortSignal) => {
            setLoading(true);
            setFetchError(null);
            try {
                const params = new URLSearchParams({ active: "false" });
                const trimmed = query.trim();
                if (trimmed) {
                    params.set("search", trimmed);
                }
                const response = await fetch(`/api/inventory/suppliers?${params.toString()}`, { signal });
                const result = await response.json();

                if (response.ok) {
                    setSuppliers(result.suppliers || []);
                } else {
                    setFetchError(result.error || "No se pudieron cargar los proveedores.");
                }
            } catch (error) {
                if ((error as Error).name !== "AbortError") {
                    console.error("Fetch suppliers error:", error);
                    setFetchError("Error de conexión al cargar los proveedores.");
                }
            } finally {
                if (!signal?.aborted) {
                    setLoading(false);
                }
            }
        },
        []
    );

    useEffect(() => {
        const controller = new AbortController();

        if (isFirstMount.current) {
            isFirstMount.current = false;
            fetchSuppliers(searchTerm, controller.signal);
            return () => controller.abort();
        }

        const timer = setTimeout(() => {
            fetchSuppliers(searchTerm, controller.signal);
        }, 250);

        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [searchTerm, companyId, fetchSuppliers]);

    const counts = useMemo(() => {
        let active = 0;
        let inactive = 0;
        for (const s of suppliers) {
            if (s.active) active += 1;
            else inactive += 1;
        }
        return { active, inactive, all: suppliers.length };
    }, [suppliers]);

    const filteredSuppliers = useMemo(() => {
        if (statusFilter === "active") return suppliers.filter((s) => s.active);
        if (statusFilter === "inactive") return suppliers.filter((s) => !s.active);
        return suppliers;
    }, [suppliers, statusFilter]);

    const handleConfirmDeactivate = async () => {
        if (!pendingDeactivate) return;
        setDeactivating(true);
        try {
            const response = await fetch(`/api/inventory/suppliers/${pendingDeactivate.id}`, {
                method: "DELETE",
            });

            if (response.ok) {
                toast.success(`Proveedor "${pendingDeactivate.name}" desactivado`);
                setPendingDeactivate(null);
                fetchSuppliers(searchTerm);
            } else {
                const result = await response.json();
                toast.error(result.error || "No se pudo desactivar el proveedor");
            }
        } catch (error) {
            console.error("Deactivate supplier error:", error);
            toast.error("Error de red al desactivar el proveedor");
        } finally {
            setDeactivating(false);
        }
    };

    const handleEdit = (supplier: Supplier) => {
        setEditingSupplier(supplier);
        setIsFormOpen(true);
    };

    const handleView = (supplier: Supplier, tab: SupplierDetailTab = "general") => {
        setSelectedSupplier(supplier);
        setDetailInitialTab(tab);
        setIsDetailOpen(true);
    };

    const handleSelectFromVariance = useCallback(
        (supplierId: string) => {
            const match = suppliers.find((s) => s.id === supplierId);
            if (match) {
                handleView(match, "evaluation");
            } else {
                toast.info("No se encontró el proveedor en la lista actual.");
            }
        },
        [suppliers]
    );

    const handleFormSuccess = () => {
        setIsFormOpen(false);
        setEditingSupplier(null);
        fetchSuppliers(searchTerm);
    };

    const filterOptions: Array<{ id: StatusFilter; label: string; count: number }> = [
        { id: "active", label: "Activos", count: counts.active },
        { id: "inactive", label: "Inactivos", count: counts.inactive },
        { id: "all", label: "Todos", count: counts.all },
    ];

    return (
        <div className="space-y-4">
            <SupplierVarianceCard
                onSelectSupplier={handleSelectFromVariance}
                onDataLoaded={setVarianceBySupplierId}
            />

            {/* Toolbar */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center flex-1">
                    <div className="relative w-full sm:max-w-sm">
                        <Search
                            className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none"
                            aria-hidden="true"
                        />
                        <Input
                            type="search"
                            aria-label="Buscar proveedores por nombre, RFC o email"
                            placeholder="Buscar por nombre, RFC, email..."
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            className="pl-9 pr-9 min-h-11 sm:min-h-9"
                        />
                        {searchTerm && (
                            <button
                                type="button"
                                onClick={() => setSearchTerm("")}
                                aria-label="Limpiar búsqueda"
                                className="absolute right-2 top-1/2 -translate-y-1/2 flex size-7 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                                <X className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                        )}
                    </div>

                    <div
                        role="group"
                        aria-label="Filtrar por estado"
                        className="inline-flex items-center rounded-md border border-border bg-muted/40 p-0.5 self-start"
                    >
                        {filterOptions.map((opt) => {
                            const active = statusFilter === opt.id;
                            return (
                                <button
                                    key={opt.id}
                                    type="button"
                                    onClick={() => setStatusFilter(opt.id)}
                                    aria-pressed={active}
                                    className={`inline-flex min-h-9 sm:min-h-8 items-center gap-1.5 rounded-sm px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                                        active
                                            ? "bg-background text-foreground border border-border"
                                            : "text-muted-foreground hover:text-foreground"
                                    }`}
                                >
                                    <span>{opt.label}</span>
                                    <span className="font-mono text-[11px] text-muted-foreground">
                                        {opt.count}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </div>

                <Dialog
                    open={isFormOpen}
                    onOpenChange={(open) => {
                        setIsFormOpen(open);
                        if (!open) setEditingSupplier(null);
                    }}
                >
                    <DialogTrigger asChild>
                        <Button className="gap-2 min-h-11 sm:min-h-9 w-full sm:w-auto">
                            <Plus className="w-4 h-4" aria-hidden="true" />
                            Nuevo Proveedor
                        </Button>
                    </DialogTrigger>
                    <DialogContent className="max-w-2xl">
                        <DialogHeader>
                            <DialogTitle>
                                {editingSupplier ? "Editar Proveedor" : "Nuevo Proveedor"}
                            </DialogTitle>
                            <DialogDescription>
                                {editingSupplier
                                    ? "Actualiza los datos fiscales, de contacto y condiciones comerciales."
                                    : "Registra un nuevo proveedor para compras, recepciones y cuentas por pagar."}
                            </DialogDescription>
                        </DialogHeader>
                        <SupplierForm
                            supplier={editingSupplier || undefined}
                            onSuccess={handleFormSuccess}
                            onCancel={() => {
                                setIsFormOpen(false);
                                setEditingSupplier(null);
                            }}
                        />
                    </DialogContent>
                </Dialog>
            </div>

            {/* Content */}
            {loading ? (
                <DataTableSkeleton columns={6} rows={6} />
            ) : fetchError ? (
                <Card>
                    <CardContent className="p-8 text-center space-y-3">
                        <p className="text-sm text-destructive">{fetchError}</p>
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="gap-1.5"
                            onClick={() => fetchSuppliers(searchTerm)}
                        >
                            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                            Reintentar
                        </Button>
                    </CardContent>
                </Card>
            ) : filteredSuppliers.length === 0 ? (
                <Card>
                    <CardContent className="p-8 text-center">
                        <Building2
                            className="w-10 h-10 mx-auto mb-3 text-muted-foreground"
                            aria-hidden="true"
                        />
                        <h3 className="text-base font-semibold mb-1">
                            {searchTerm
                                ? "Sin coincidencias"
                                : statusFilter === "inactive"
                                ? "No hay proveedores inactivos"
                                : "No hay proveedores registrados"}
                        </h3>
                        <p className="text-sm text-muted-foreground mb-4">
                            {searchTerm
                                ? "Ajusta tu búsqueda o cambia el filtro de estado."
                                : statusFilter === "inactive"
                                ? "Todos tus proveedores se encuentran activos."
                                : "Comienza agregando tu primer proveedor."}
                        </p>
                        {!searchTerm && statusFilter !== "inactive" && (
                            <Button onClick={() => setIsFormOpen(true)}>
                                <Plus className="w-4 h-4 mr-2" aria-hidden="true" />
                                Agregar Proveedor
                            </Button>
                        )}
                    </CardContent>
                </Card>
            ) : (
                <>
                    {/* Desktop / Tablet Operational Table */}
                    <div className="hidden md:block rounded-lg border border-border bg-card overflow-x-auto">
                        <Table>
                            <TableHeader className="bg-muted/40">
                                <TableRow className="hover:bg-transparent">
                                    <TableHead>Proveedor</TableHead>
                                    <TableHead>Condiciones de pago</TableHead>
                                    <TableHead>Contraparte CxP</TableHead>
                                    <TableHead>Faltantes (90d)</TableHead>
                                    <TableHead>Estado</TableHead>
                                    <TableHead className="text-right">Acciones</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {filteredSuppliers.map((supplier) => {
                                    const variance = varianceBySupplierId[supplier.id];
                                    const hasShortage = Boolean(
                                        variance && variance.shortagePct >= 1 && variance.shortQty > 0
                                    );
                                    const whatsAppHref = supplier.phone
                                        ? buildWhatsAppHref(supplier.phone, supplier.name)
                                        : null;

                                    return (
                                        <TableRow
                                            key={supplier.id}
                                            className="hover:bg-accent/40 transition-colors"
                                        >
                                            <TableCell className="max-w-[280px]">
                                                <button
                                                    type="button"
                                                    onClick={() => handleView(supplier)}
                                                    className="text-left group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
                                                >
                                                    <div className="font-medium text-foreground group-hover:text-primary transition-colors truncate">
                                                        {supplier.name}
                                                    </div>
                                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground mt-0.5">
                                                        {supplier.taxId && (
                                                            <span className="font-mono">{supplier.taxId}</span>
                                                        )}
                                                        {supplier.contactName && (
                                                            <span className="truncate">{supplier.contactName}</span>
                                                        )}
                                                        {!supplier.taxId && !supplier.contactName && supplier.email && (
                                                            <span className="truncate">{supplier.email}</span>
                                                        )}
                                                    </div>
                                                </button>
                                            </TableCell>

                                            <TableCell className="text-sm text-foreground">
                                                <div className="flex items-center gap-1.5">
                                                    <CalendarClock
                                                        className="w-3.5 h-3.5 text-muted-foreground shrink-0"
                                                        aria-hidden="true"
                                                    />
                                                    <span>
                                                        {paymentConditionsLabel(
                                                            supplier.paymentTermsDays,
                                                            supplier.paymentMethod
                                                        )}
                                                    </span>
                                                </div>
                                            </TableCell>

                                            <TableCell>
                                                {supplier.payeeName ? (
                                                    <Badge variant="secondary" className="text-xs font-normal">
                                                        {supplier.payeeName}
                                                    </Badge>
                                                ) : (
                                                    <span className="text-xs text-muted-foreground">
                                                        Sin vincular
                                                    </span>
                                                )}
                                            </TableCell>

                                            <TableCell>
                                                {hasShortage && variance ? (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleView(supplier, "evaluation")}
                                                        className="inline-flex items-center rounded-full border border-destructive/30 bg-destructive/10 px-2.5 py-0.5 font-mono text-xs font-semibold text-destructive hover:bg-destructive/15 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                                        aria-label={`Ver faltantes de ${supplier.name}`}
                                                    >
                                                        −{variance.shortagePct.toFixed(1)}%
                                                    </button>
                                                ) : (
                                                    <span className="text-xs text-muted-foreground">
                                                        Sin faltantes
                                                    </span>
                                                )}
                                            </TableCell>

                                            <TableCell>
                                                {supplier.active ? (
                                                    <Badge
                                                        variant="outline"
                                                        className="bg-success/10 text-success-text border-success/20 text-xs"
                                                    >
                                                        Activo
                                                    </Badge>
                                                ) : (
                                                    <Badge variant="secondary" className="text-xs">
                                                        Inactivo
                                                    </Badge>
                                                )}
                                            </TableCell>

                                            <TableCell className="text-right">
                                                <div className="inline-flex items-center justify-end gap-1">
                                                    {whatsAppHref && (
                                                        <Button
                                                            asChild
                                                            variant="ghost"
                                                            size="icon"
                                                            className="h-9 w-9 text-success-text"
                                                        >
                                                            <a
                                                                href={whatsAppHref}
                                                                target="_blank"
                                                                rel="noopener noreferrer"
                                                                aria-label={`Enviar WhatsApp a ${supplier.name}`}
                                                                title="Contactar por WhatsApp"
                                                            >
                                                                <MessageCircle className="w-4 h-4" aria-hidden="true" />
                                                            </a>
                                                        </Button>
                                                    )}
                                                    <Button
                                                        variant="ghost"
                                                        size="sm"
                                                        className="h-9 px-2.5 gap-1.5"
                                                        onClick={() => handleView(supplier)}
                                                        aria-label={`Ver detalle de ${supplier.name}`}
                                                    >
                                                        <Eye className="w-4 h-4" aria-hidden="true" />
                                                        <span className="hidden lg:inline">Ver</span>
                                                    </Button>
                                                    <Button
                                                        variant="ghost"
                                                        size="icon"
                                                        className="h-9 w-9"
                                                        onClick={() => handleEdit(supplier)}
                                                        aria-label={`Editar ${supplier.name}`}
                                                        title="Editar proveedor"
                                                    >
                                                        <Edit className="w-4 h-4" aria-hidden="true" />
                                                    </Button>
                                                    {supplier.active && (
                                                        <Button
                                                            variant="ghost"
                                                            size="icon"
                                                            className="h-9 w-9 text-destructive hover:text-destructive"
                                                            onClick={() => setPendingDeactivate(supplier)}
                                                            aria-label={`Desactivar ${supplier.name}`}
                                                            title="Desactivar proveedor"
                                                        >
                                                            <PowerOff className="w-4 h-4" aria-hidden="true" />
                                                        </Button>
                                                    )}
                                                </div>
                                            </TableCell>
                                        </TableRow>
                                    );
                                })}
                            </TableBody>
                        </Table>
                    </div>

                    {/* Mobile Card Fallback */}
                    <div className="grid gap-3 md:hidden">
                        {filteredSuppliers.map((supplier) => {
                            const variance = varianceBySupplierId[supplier.id];
                            const hasShortage = Boolean(
                                variance && variance.shortagePct >= 1 && variance.shortQty > 0
                            );
                            const whatsAppHref = supplier.phone
                                ? buildWhatsAppHref(supplier.phone, supplier.name)
                                : null;

                            return (
                                <Card key={supplier.id}>
                                    <CardContent className="p-4 space-y-3">
                                        <div className="flex items-start justify-between gap-2">
                                            <div className="min-w-0">
                                                <p className="font-semibold text-foreground truncate">
                                                    {supplier.name}
                                                </p>
                                                {supplier.taxId && (
                                                    <p className="font-mono text-xs text-muted-foreground">
                                                        RFC: {supplier.taxId}
                                                    </p>
                                                )}
                                            </div>
                                            {supplier.active ? (
                                                <Badge
                                                    variant="outline"
                                                    className="bg-success/10 text-success-text border-success/20 text-xs shrink-0"
                                                >
                                                    Activo
                                                </Badge>
                                            ) : (
                                                <Badge variant="secondary" className="text-xs shrink-0">
                                                    Inactivo
                                                </Badge>
                                            )}
                                        </div>

                                        <div className="space-y-1.5 text-xs text-muted-foreground">
                                            <div className="flex items-center gap-1.5">
                                                <CalendarClock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                                <span>
                                                    {paymentConditionsLabel(
                                                        supplier.paymentTermsDays,
                                                        supplier.paymentMethod
                                                    )}
                                                </span>
                                            </div>
                                            <div className="flex flex-wrap items-center gap-2">
                                                {supplier.payeeName ? (
                                                    <Badge variant="secondary" className="text-xs font-normal">
                                                        CxP: {supplier.payeeName}
                                                    </Badge>
                                                ) : (
                                                    <span>CxP: Sin vincular</span>
                                                )}
                                                {hasShortage && variance && (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleView(supplier, "evaluation")}
                                                        className="inline-flex items-center rounded-full border border-destructive/30 bg-destructive/10 px-2 py-0.5 font-mono text-xs font-semibold text-destructive"
                                                    >
                                                        −{variance.shortagePct.toFixed(1)}% faltante
                                                    </button>
                                                )}
                                            </div>
                                        </div>

                                        <div className="flex flex-wrap items-center gap-2 pt-1">
                                            <Button
                                                variant="outline"
                                                className="flex-1 min-h-11 gap-1.5"
                                                onClick={() => handleView(supplier)}
                                            >
                                                <Eye className="w-4 h-4" aria-hidden="true" />
                                                Ver
                                            </Button>
                                            <Button
                                                variant="outline"
                                                className="flex-1 min-h-11 gap-1.5"
                                                onClick={() => handleEdit(supplier)}
                                            >
                                                <Edit className="w-4 h-4" aria-hidden="true" />
                                                Editar
                                            </Button>
                                            {whatsAppHref && (
                                                <Button
                                                    asChild
                                                    variant="outline"
                                                    className="min-h-11 px-3 text-success-text"
                                                >
                                                    <a
                                                        href={whatsAppHref}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        aria-label={`Enviar WhatsApp a ${supplier.name}`}
                                                    >
                                                        <MessageCircle className="w-4 h-4" aria-hidden="true" />
                                                    </a>
                                                </Button>
                                            )}
                                            {supplier.active && (
                                                <Button
                                                    variant="outline"
                                                    className="min-h-11 px-3 text-destructive hover:text-destructive"
                                                    onClick={() => setPendingDeactivate(supplier)}
                                                    aria-label={`Desactivar ${supplier.name}`}
                                                >
                                                    <PowerOff className="w-4 h-4" aria-hidden="true" />
                                                </Button>
                                            )}
                                        </div>
                                    </CardContent>
                                </Card>
                            );
                        })}
                    </div>
                </>
            )}

            {/* Detail Dialog */}
            {isDetailOpen && selectedSupplier && (
                <SupplierDetail
                    supplier={selectedSupplier}
                    open={isDetailOpen}
                    initialTab={detailInitialTab}
                    onOpenChange={setIsDetailOpen}
                    onEdit={() => {
                        setIsDetailOpen(false);
                        handleEdit(selectedSupplier);
                    }}
                />
            )}

            {/* Deactivate Confirmation Dialog */}
            <AlertDialog
                open={Boolean(pendingDeactivate)}
                onOpenChange={(nextOpen) => {
                    if (!nextOpen && !deactivating) setPendingDeactivate(null);
                }}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>¿Desactivar proveedor?</AlertDialogTitle>
                        <AlertDialogDescription>
                            <strong>{pendingDeactivate?.name}</strong> dejará de aparecer como opción
                            para nuevas órdenes de compra. Se conservará todo su historial de compras,
                            recepciones y cuentas por pagar, y podrás reactivarlo desde el filtro{" "}
                            <em>Inactivos</em>.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={deactivating}>Cancelar</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={(e) => {
                                e.preventDefault();
                                handleConfirmDeactivate();
                            }}
                            disabled={deactivating}
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                        >
                            {deactivating ? "Desactivando..." : "Desactivar proveedor"}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    );
}
