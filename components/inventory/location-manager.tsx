"use client";

import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import {
    Plus,
    Search,
    Loader2,
    Warehouse,
    Edit,
    Trash2,
    Package,
} from "lucide-react";
import { toast } from "sonner";
import { LOCATION_TYPES, ORG_TYPES } from "@/lib/inventory/constants";
import { useBranch } from "@/lib/branch-context";

interface LocationProduct {
    id: string;
    name: string;
    sku?: string | null;
    unit?: string | null;
    category?: string | null;
    storageArea?: string | null;
}

interface StorageLocation {
    id: string;
    name: string;
    type: string;
    orgType: string | null;
    sortOrder?: number | null;
    active: boolean;
    createdAt: string;
    updatedAt: string;
}

export function LocationManager() {
    const [locations, setLocations] = useState<StorageLocation[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState("");
    const [isFormOpen, setIsFormOpen] = useState(false);
    const [editingLocation, setEditingLocation] = useState<StorageLocation | null>(null);
    const [formName, setFormName] = useState("");
    const [formType, setFormType] = useState("DRY_STORAGE");
    const [formOrgType, setFormOrgType] = useState("CENTRAL");
    const [formSortOrder, setFormSortOrder] = useState("");
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [products, setProducts] = useState<LocationProduct[]>([]);
    const [assignLocation, setAssignLocation] = useState<StorageLocation | null>(null);
    const [assignSearch, setAssignSearch] = useState("");
    const [selectedProductIds, setSelectedProductIds] = useState<Set<string>>(new Set());
    const [savingProducts, setSavingProducts] = useState(false);
    const { selectedBranchId } = useBranch();

    const fetchProducts = async () => {
        try {
            const url = selectedBranchId
                ? `/api/inventory/products?branchId=${encodeURIComponent(selectedBranchId)}`
                : "/api/inventory/products";
            const res = await fetch(url);
            if (res.ok) {
                const data = await res.json();
                setProducts(Array.isArray(data) ? data : []);
            }
        } catch {
            // non-blocking
        }
    };

    const fetchLocations = async () => {
        setLoading(true);
        try {
            const params = new URLSearchParams();
            if (selectedBranchId) params.set("branchId", selectedBranchId);
            if (searchTerm) params.set("search", searchTerm);
            const response = await fetch(`/api/inventory/storage-locations?${params.toString()}`);
            const result = await response.json();
            if (response.ok) {
                setLocations(result.locations);
            } else {
                toast.error(result.error || "Error al cargar ubicaciones");
            }
        } catch {
            toast.error("Error al cargar ubicaciones");
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchLocations();
        fetchProducts();
    }, [selectedBranchId]);

    const openAssignProducts = (location: StorageLocation) => {
        setAssignLocation(location);
        setAssignSearch("");
        const assigned = new Set(
            products
                .filter((p) => p.storageArea?.trim().toLowerCase() === location.name.trim().toLowerCase())
                .map((p) => p.id),
        );
        setSelectedProductIds(assigned);
    };

    const toggleProductAssignment = (productId: string) => {
        setSelectedProductIds((prev) => {
            const next = new Set(prev);
            if (next.has(productId)) next.delete(productId);
            else next.add(productId);
            return next;
        });
    };

    const handleSaveProductAssignments = async () => {
        if (!assignLocation) return;
        const locName = assignLocation.name.trim();
        const locNameLower = locName.toLowerCase();

        const toAssign = products.filter(
            (p) => selectedProductIds.has(p.id) && p.storageArea?.trim().toLowerCase() !== locNameLower,
        );
        const toUnassign = products.filter(
            (p) => !selectedProductIds.has(p.id) && p.storageArea?.trim().toLowerCase() === locNameLower,
        );

        if (toAssign.length === 0 && toUnassign.length === 0) {
            setAssignLocation(null);
            return;
        }

        setSavingProducts(true);
        try {
            const requests = [
                ...toAssign.map((p) =>
                    fetch(`/api/inventory/products/${p.id}`, {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ storageArea: locName }),
                    }),
                ),
                ...toUnassign.map((p) =>
                    fetch(`/api/inventory/products/${p.id}`, {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ storageArea: null }),
                    }),
                ),
            ];

            const responses = await Promise.all(requests);
            const failed = responses.filter((r) => !r.ok).length;
            if (failed > 0) {
                toast.error(`No se pudieron actualizar ${failed} producto(s)`);
            } else {
                toast.success(`Productos actualizados en "${locName}"`);
            }
            await fetchProducts();
            setAssignLocation(null);
        } catch {
            toast.error("Error al guardar asignación de productos");
        } finally {
            setSavingProducts(false);
        }
    };

    const resetForm = () => {
        setFormName("");
        setFormType("DRY_STORAGE");
        setFormOrgType("CENTRAL");
        setFormSortOrder("");
    };

    const openEdit = (location: StorageLocation) => {
        setEditingLocation(location);
        setFormName(location.name);
        setFormType(location.type);
        setFormOrgType(location.orgType || "CENTRAL");
        setFormSortOrder(location.sortOrder != null ? String(location.sortOrder) : "");
        setIsFormOpen(true);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!formName.trim()) {
            toast.error("El nombre es requerido");
            return;
        }

        setIsSubmitting(true);
        try {
            const url = editingLocation
                ? `/api/inventory/storage-locations/${editingLocation.id}`
                : "/api/inventory/storage-locations";
            const method = editingLocation ? "PATCH" : "POST";

            const parsedSort = formSortOrder.trim() === "" ? null : Number(formSortOrder);
            const response = await fetch(url, {
                method,
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: formName.trim(),
                    type: formType,
                    orgType: formOrgType,
                    sortOrder: parsedSort !== null && Number.isInteger(parsedSort) && parsedSort >= 0 ? parsedSort : null,
                    ...(!editingLocation && selectedBranchId ? { branchId: selectedBranchId } : {}),
                }),
            });

            const result = await response.json();
            if (response.ok) {
                toast.success(editingLocation ? "Ubicación actualizada" : "Ubicación creada");
                setIsFormOpen(false);
                setEditingLocation(null);
                resetForm();
                fetchLocations();
            } else {
                toast.error(result.error || "Error al guardar");
            }
        } catch {
            toast.error("Error al guardar ubicación");
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleDelete = async (id: string, name: string) => {
        if (!confirm(`¿Eliminar "${name}"?`)) return;
        try {
            const response = await fetch(`/api/inventory/storage-locations/${id}`, {
                method: "DELETE",
            });
            if (response.ok) {
                toast.success("Ubicación eliminada");
                fetchLocations();
            } else {
                const result = await response.json();
                toast.error(result.error || "Error al eliminar");
            }
        } catch {
            toast.error("Error al eliminar ubicación");
        }
    };

    const getTypeLabel = (type: string) => {
        return LOCATION_TYPES.find(t => t.value === type)?.label || type;
    };

    const filteredLocations = locations.filter(loc => {
        if (!searchTerm) return true;
        const q = searchTerm.toLowerCase();
        return loc.name.toLowerCase().includes(q) || loc.type.toLowerCase().includes(q);
    });

    const typeBadgeVariant = (type: string) => {
        const coldTypes = ["REFRIGERATOR", "FREEZER"];
        return coldTypes.includes(type) ? "secondary" as const : "outline" as const;
    };

    return (
        <div className="space-y-4">
            <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-2 flex-1">
                    <div className="relative flex-1 max-w-sm">
                        <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                        <Input
                            placeholder="Buscar ubicaciones..."
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            className="pl-8"
                        />
                    </div>
                    <Button variant="outline" onClick={fetchLocations} disabled={loading}>
                        <Search className="w-4 h-4" />
                    </Button>
                </div>
                <Dialog open={isFormOpen} onOpenChange={(open) => {
                    setIsFormOpen(open);
                    if (!open) { setEditingLocation(null); resetForm(); }
                }}>
                    <DialogTrigger asChild>
                        <Button className="gap-2">
                            <Plus className="w-4 h-4" />
                            Nueva Ubicación
                        </Button>
                    </DialogTrigger>
                    <DialogContent>
                        <DialogHeader>
                            <DialogTitle>{editingLocation ? "Editar Ubicación" : "Nueva Ubicación"}</DialogTitle>
                            <DialogDescription>
                                {editingLocation ? "Actualiza los datos de la ubicación" : "Agrega una nueva ubicación de almacenamiento"}
                            </DialogDescription>
                        </DialogHeader>
                        <form onSubmit={handleSubmit} className="space-y-4">
                            <div className="space-y-2">
                                <Label htmlFor="name">Nombre *</Label>
                                <Input
                                    id="name"
                                    value={formName}
                                    onChange={(e) => setFormName(e.target.value)}
                                    placeholder="Ej. Refrigerador Cocina Principal"
                                    required
                                />
                            </div>
                            <div className="space-y-2">
                                <Label>Tipo</Label>
                                <Select value={formType} onValueChange={setFormType}>
                                    <SelectTrigger>
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {LOCATION_TYPES.map((t) => (
                                            <SelectItem key={t.value} value={t.value}>
                                                {t.label}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="space-y-2">
                                <Label>Ámbito</Label>
                                <Select value={formOrgType} onValueChange={setFormOrgType}>
                                    <SelectTrigger>
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {ORG_TYPES.map((t) => (
                                            <SelectItem key={t.value} value={t.value}>
                                                {t.label}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="sortOrder">Orden de recorrido (Shelf-to-Sheet)</Label>
                                <Input
                                    id="sortOrder"
                                    type="number"
                                    min="0"
                                    max="9999"
                                    step="1"
                                    value={formSortOrder}
                                    onChange={(e) => setFormSortOrder(e.target.value)}
                                    placeholder="Ej. 1 = Cámara fría, 2 = Congelador..."
                                />
                            </div>
                            <DialogFooter>
                                <Button type="button" variant="outline" onClick={() => { setIsFormOpen(false); setEditingLocation(null); resetForm(); }}>
                                    Cancelar
                                </Button>
                                <Button type="submit" disabled={isSubmitting}>
                                    {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                    {editingLocation ? "Actualizar" : "Crear"}
                                </Button>
                            </DialogFooter>
                        </form>
                    </DialogContent>
                </Dialog>
            </div>

            {loading ? (
                <Card>
                    <CardContent className="p-8 text-center text-muted-foreground">
                        <Loader2 className="w-8 h-8 animate-spin mx-auto mb-2" />
                        Cargando ubicaciones...
                    </CardContent>
                </Card>
            ) : filteredLocations.length === 0 ? (
                <Card>
                    <CardContent className="p-8 text-center">
                        <Warehouse className="w-12 h-12 mx-auto mb-4 text-muted-foreground" />
                        <h3 className="text-lg font-semibold mb-2">No hay ubicaciones</h3>
                        <p className="text-muted-foreground mb-4">
                            {searchTerm
                                ? "No se encontraron ubicaciones que coincidan con tu búsqueda."
                                : "Agrega ubicaciones de almacenamiento para mejorar la trazabilidad."
                            }
                        </p>
                        {!searchTerm && (
                            <Button onClick={() => setIsFormOpen(true)}>
                                <Plus className="w-4 h-4 mr-2" />
                                Agregar Ubicación
                            </Button>
                        )}
                    </CardContent>
                </Card>
            ) : (
                <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                    {filteredLocations.map((location) => {
                        const assignedCount = products.filter(
                            (p) => p.storageArea?.trim().toLowerCase() === location.name.trim().toLowerCase(),
                        ).length;
                        return (
                        <Card key={location.id}>
                            <CardHeader className="pb-2">
                                <div className="flex items-start justify-between">
                                    <div className="space-y-1 flex-1">
                                        <div className="flex items-center gap-2">
                                            {location.sortOrder != null && (
                                                <Badge variant="secondary" className="text-xs font-mono">
                                                    #{location.sortOrder}
                                                </Badge>
                                            )}
                                            <CardTitle className="text-lg">{location.name}</CardTitle>
                                            {!location.active && (
                                                <Badge variant="destructive" className="text-xs">Inactivo</Badge>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            </CardHeader>
                            <CardContent>
                                <div className="flex items-center gap-2 flex-wrap">
                                    <Badge variant={typeBadgeVariant(location.type)}>
                                        {getTypeLabel(location.type)}
                                    </Badge>
                                    {location.orgType && (
                                        <Badge variant="outline">
                                            {ORG_TYPES.find(t => t.value === location.orgType)?.label || location.orgType}
                                        </Badge>
                                    )}
                                    <Badge variant="secondary" className="gap-1">
                                        <Package className="w-3 h-3" />
                                        {assignedCount} {assignedCount === 1 ? "producto" : "productos"}
                                    </Badge>
                                </div>
                                <div className="flex items-center gap-2 pt-4">
                                    <Button variant="secondary" size="sm" className="flex-1" onClick={() => openAssignProducts(location)}>
                                        <Package className="w-3 h-3 mr-1" /> Productos
                                    </Button>
                                    <Button variant="outline" size="sm" onClick={() => openEdit(location)} aria-label={`Editar ${location.name}`}>
                                        <Edit className="w-3 h-3" />
                                    </Button>
                                    <Button variant="outline" size="sm" onClick={() => handleDelete(location.id, location.name)} aria-label={`Eliminar ${location.name}`}>
                                        <Trash2 className="w-3 h-3" />
                                    </Button>
                                </div>
                            </CardContent>
                        </Card>
                        );
                    })}
                </div>
            )}

            <Dialog open={assignLocation !== null} onOpenChange={(open) => { if (!open) setAssignLocation(null); }}>
                <DialogContent className="sm:max-w-lg max-h-[85vh] flex flex-col">
                    <DialogHeader>
                        <DialogTitle>Productos en {assignLocation?.name}</DialogTitle>
                        <DialogDescription>
                            Selecciona los productos que se guardan en esta ubicación de almacenamiento.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="relative">
                        <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                        <Input
                            placeholder="Buscar producto por nombre o SKU..."
                            value={assignSearch}
                            onChange={(e) => setAssignSearch(e.target.value)}
                            className="pl-8 h-9"
                        />
                    </div>
                    <div className="flex-1 overflow-y-auto border rounded-md divide-y max-h-[360px]">
                        {products
                            .filter((p) => {
                                if (!assignSearch.trim()) return true;
                                const q = assignSearch.toLowerCase();
                                return (
                                    p.name.toLowerCase().includes(q) ||
                                    p.sku?.toLowerCase().includes(q) ||
                                    p.category?.toLowerCase().includes(q)
                                );
                            })
                            .map((product) => {
                                const checked = selectedProductIds.has(product.id);
                                const otherLocation =
                                    product.storageArea &&
                                    assignLocation &&
                                    product.storageArea.trim().toLowerCase() !== assignLocation.name.trim().toLowerCase()
                                        ? product.storageArea
                                        : null;
                                return (
                                    <label
                                        key={product.id}
                                        className="flex items-center gap-3 px-3 py-2.5 hover:bg-muted/40 cursor-pointer text-sm"
                                    >
                                        <Checkbox
                                            checked={checked}
                                            onCheckedChange={() => toggleProductAssignment(product.id)}
                                        />
                                        <div className="flex-1 min-w-0">
                                            <div className="font-medium truncate">{product.name}</div>
                                            <div className="text-xs text-muted-foreground flex items-center gap-2">
                                                {product.sku && <span className="font-mono">{product.sku}</span>}
                                                {product.unit && <span>{product.unit}</span>}
                                                {otherLocation && (
                                                    <span className="text-amber-600 dark:text-amber-400">
                                                        Actualmente en: {otherLocation}
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                    </label>
                                );
                            })}
                        {products.length === 0 && (
                            <p className="p-6 text-center text-sm text-muted-foreground">
                                No hay productos registrados en el catálogo.
                            </p>
                        )}
                    </div>
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={() => setAssignLocation(null)}>
                            Cancelar
                        </Button>
                        <Button type="button" onClick={handleSaveProductAssignments} disabled={savingProducts}>
                            {savingProducts && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                            Guardar ({selectedProductIds.size})
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
