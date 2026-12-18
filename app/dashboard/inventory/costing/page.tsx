"use client";

import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PageHeader } from "@/components/shared";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { Loader2, RefreshCw, Building2 } from "lucide-react";

interface BranchConfig {
    branchId: string;
    branchName: string;
    costingMethod: 'LAST_COST' | 'AVERAGE_COST';
    effectiveFrom: 'BRANCH' | 'COMPANY';
}

export default function CostingSettingsPage() {
    const [configs, setConfigs] = useState<BranchConfig[]>([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState<string | null>(null);
    const [reason, setReason] = useState("");
    const [reasonError, setReasonError] = useState<string | null>(null);

    const fetchConfigs = async () => {
        setLoading(true);
        try {
            const res = await fetch("/api/inventory/costing/config");
            const data = await res.json();
            if (res.ok) setConfigs(data.configs || []);
            else toast.error(data.error || "Error al cargar configuración");
        } catch {
            toast.error("Error de red");
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => { fetchConfigs(); }, []);

    const validateReason = (): string | null => {
        const trimmed = reason.trim();
        if (trimmed.length < 4) {
            const msg = "Escribe un motivo de al menos 4 caracteres antes de modificar el método de costeo.";
            setReasonError(msg);
            toast.error(msg);
            return null;
        }
        setReasonError(null);
        return trimmed;
    };

    const updateMethod = async (branchId: string, method: string) => {
        const validReason = validateReason();
        if (!validReason) return;
        setSaving(branchId);
        try {
            const res = await fetch("/api/inventory/costing/config", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ branchId, method, reason: validReason }),
            });
            if (res.ok) {
                setReason("");
                toast.success("Método de costeo actualizado");
                fetchConfigs();
            } else {
                const data = await res.json();
                const msg = data.error || "Error al actualizar";
                setReasonError(msg);
                toast.error(msg);
            }
        } catch {
            toast.error("Error de red");
        } finally {
            setSaving(null);
        }
    };

    const resetMethod = async (branchId: string) => {
        const validReason = validateReason();
        if (!validReason) return;
        setSaving(branchId);
        try {
            const res = await fetch("/api/inventory/costing/config", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ branchId, reset: true, reason: validReason }),
            });
            if (res.ok) {
                setReason("");
                toast.success("Método restablecido al valor de la compañía");
                fetchConfigs();
            } else {
                const data = await res.json();
                const msg = data.error || "Error al restablecer";
                setReasonError(msg);
                toast.error(msg);
            }
        } catch {
            toast.error("Error de red");
        } finally {
            setSaving(null);
        }
    };

    return (
        <div className="space-y-6">
            <PageHeader
                title="Configuración de Costeo"
                description="Elige el método de costeo por sucursal — Último Costo (LAST_COST) o Costo Promedio (AVERAGE_COST)"
                actions={
                    <Button variant="outline" size="icon" onClick={fetchConfigs} disabled={loading}>
                        <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
                    </Button>
                }
            />

            <Card>
                <CardHeader>
                    <CardTitle>Métodos por Sucursal</CardTitle>
                    <CardDescription>
                        Cada sucursal puede usar un método distinto. Si no se configura, usa el método de la compañía.
                    </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                    <div className="space-y-2 max-w-xl">
                        <Label htmlFor="costing-change-reason">Motivo del cambio</Label>
                        <Input
                            id="costing-change-reason"
                            value={reason}
                            onChange={(e) => {
                                setReason(e.target.value);
                                if (reasonError) setReasonError(null);
                            }}
                            placeholder="Ej. Ajuste a costo promedio por cierre de auditoría"
                            disabled={saving !== null}
                        />
                        {reasonError && (
                            <p role="alert" className="text-sm text-destructive">
                                {reasonError}
                            </p>
                        )}
                    </div>
                    {loading ? (
                        <div className="flex items-center justify-center py-12">
                            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                        </div>
                    ) : (
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead>
                                    <tr className="border-b text-muted-foreground">
                                        <th className="text-left py-2 px-2">Sucursal</th>
                                        <th className="text-left py-2 px-2">Método Actual</th>
                                        <th className="text-left py-2 px-2">Origen</th>
                                        <th className="text-right py-2 px-2">Acción</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {configs.map(c => (
                                        <tr key={c.branchId} className="border-b hover:bg-muted/50">
                                            <td className="py-2 px-2 font-medium">
                                                <div className="flex items-center gap-2">
                                                    <Building2 className="h-4 w-4 text-muted-foreground" />
                                                    {c.branchName}
                                                </div>
                                            </td>
                                            <td className="py-2 px-2">
                                                <Badge variant={c.costingMethod === 'AVERAGE_COST' ? "secondary" : "outline"}>
                                                    {c.costingMethod === 'AVERAGE_COST' ? "Costo Promedio" : "Último Costo"}
                                                </Badge>
                                            </td>
                                            <td className="py-2 px-2 text-muted-foreground">
                                                {c.effectiveFrom === 'BRANCH' ? "Sucursal" : "Compañía"}
                                            </td>
                                            <td className="text-right py-2 px-2">
                                                <div className="flex items-center justify-end gap-2">
                                                    <Select
                                                        value={c.costingMethod}
                                                        onValueChange={(val) => updateMethod(c.branchId, val)}
                                                        disabled={saving === c.branchId}
                                                    >
                                                        <SelectTrigger className="w-44 h-8">
                                                            <SelectValue />
                                                        </SelectTrigger>
                                                        <SelectContent>
                                                            <SelectItem value="LAST_COST">Último Costo</SelectItem>
                                                            <SelectItem value="AVERAGE_COST">Costo Promedio</SelectItem>
                                                        </SelectContent>
                                                    </Select>
                                                    {c.effectiveFrom === 'BRANCH' && (
                                                        <Button
                                                            variant="ghost"
                                                            size="sm"
                                                            onClick={() => resetMethod(c.branchId)}
                                                            disabled={saving === c.branchId}
                                                            className="text-xs text-muted-foreground"
                                                        >
                                                            Restablecer
                                                        </Button>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </CardContent>
            </Card>
        </div>
    );
}
