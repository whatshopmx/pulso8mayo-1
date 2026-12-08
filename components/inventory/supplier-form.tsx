"use client";

import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import { SUPPLIER_PAYMENT_METHOD_OPTIONS } from "@/lib/inventory/supplier-payment";
import { AlertCircle, Loader2 } from "lucide-react";
import { toast } from "sonner";

interface Supplier {
    id?: string;
    name: string;
    contactName?: string;
    email?: string;
    phone?: string;
    address?: string;
    taxId?: string;
    active?: boolean;
    matchTolerancePercent?: number;
    /** Días de crédito acordados. 0 = pago de contado. */
    paymentTermsDays?: number;
    /** Forma de pago acordada. null/undefined = sin especificar. */
    paymentMethod?: string | null;
    payeeId?: string | null;
}

interface SupplierFormProps {
    supplier?: Supplier;
    onSuccess?: () => void;
    onCancel?: () => void;
}

interface FieldErrors {
    name?: string;
    taxId?: string;
    email?: string;
    matchTolerancePercent?: string;
    paymentTermsDays?: string;
}

const RFC_REGEX = /^[A-Z&Ñ]{3,4}\d{6}[A-Z0-9]{3}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function SupplierForm({ supplier, onSuccess, onCancel }: SupplierFormProps) {
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [payeesList, setPayeesList] = useState<Array<{ id: string; name: string }>>([]);
    const [payeesError, setPayeesError] = useState(false);
    const [errors, setErrors] = useState<FieldErrors>({});

    const [formData, setFormData] = useState<Supplier>({
        name: "",
        contactName: "",
        email: "",
        phone: "",
        address: "",
        taxId: "",
        active: true,
        matchTolerancePercent: 5,
        paymentTermsDays: 0,
        paymentMethod: null,
        payeeId: null,
    });

    // Keep numeric inputs as strings while editing so clearing doesn't snap to 0
    const [toleranceInput, setToleranceInput] = useState("5");
    const [termsInput, setTermsInput] = useState("0");

    useEffect(() => {
        const controller = new AbortController();
        fetch("/api/finance/payees", { signal: controller.signal })
            .then((r) => (r.ok ? r.json() : Promise.reject()))
            .then((data) => {
                if (data?.success && Array.isArray(data.data)) {
                    setPayeesList(data.data);
                }
            })
            .catch((err) => {
                if ((err as Error)?.name !== "AbortError") {
                    setPayeesError(true);
                }
            });
        return () => controller.abort();
    }, []);

    useEffect(() => {
        if (supplier) {
            const tolerance = supplier.matchTolerancePercent !== undefined ? supplier.matchTolerancePercent : 5;
            const terms = supplier.paymentTermsDays ?? 0;
            setFormData({
                ...supplier,
                active: supplier.active !== undefined ? supplier.active : true,
                matchTolerancePercent: tolerance,
                paymentTermsDays: terms,
                paymentMethod: supplier.paymentMethod ?? null,
                payeeId: supplier.payeeId ?? null,
            });
            setToleranceInput(String(tolerance));
            setTermsInput(String(terms));
            setErrors({});
        }
    }, [supplier]);

    const parsedTerms = termsInput === "" ? 0 : Number(termsInput);
    const initialTerms = supplier?.paymentTermsDays ?? 0;
    const isChangingExistingTerms =
        Boolean(supplier?.id) &&
        !Number.isNaN(parsedTerms) &&
        parsedTerms !== initialTerms;

    const validate = (): FieldErrors => {
        const next: FieldErrors = {};
        if (!formData.name.trim()) {
            next.name = "Ingresa el nombre o razón social del proveedor.";
        }
        const cleanTaxId = (formData.taxId || "").trim().toUpperCase();
        if (cleanTaxId && !RFC_REGEX.test(cleanTaxId)) {
            next.taxId = "RFC inválido (debe tener 12 o 13 caracteres, ej. ABC123456XYZ).";
        }
        const cleanEmail = (formData.email || "").trim();
        if (cleanEmail && !EMAIL_REGEX.test(cleanEmail)) {
            next.email = "Ingresa un correo electrónico válido.";
        }
        const tol = toleranceInput === "" ? 5 : Number(toleranceInput);
        if (Number.isNaN(tol) || tol < 0 || tol > 100) {
            next.matchTolerancePercent = "Debe ser un valor entre 0 y 100.";
        }
        const terms = termsInput === "" ? 0 : Number(termsInput);
        if (Number.isNaN(terms) || terms < 0 || terms > 180) {
            next.paymentTermsDays = "Debe ser un valor entre 0 y 180 días.";
        }
        return next;
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        const nextErrors = validate();
        setErrors(nextErrors);
        if (Object.keys(nextErrors).length > 0) {
            return;
        }

        const payload: Supplier = {
            ...formData,
            name: formData.name.trim(),
            taxId: formData.taxId ? formData.taxId.trim().toUpperCase() : "",
            email: formData.email ? formData.email.trim() : "",
            matchTolerancePercent: toleranceInput === "" ? 5 : Number(toleranceInput),
            paymentTermsDays: termsInput === "" ? 0 : Number(termsInput),
        };

        setIsSubmitting(true);

        try {
            const url = supplier?.id
                ? `/api/inventory/suppliers/${supplier.id}`
                : "/api/inventory/suppliers";

            const method = supplier?.id ? "PATCH" : "POST";

            const response = await fetch(url, {
                method,
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
            });

            const result = await response.json();

            if (response.ok) {
                toast.success(supplier?.id ? "Proveedor actualizado" : "Proveedor creado");
                onSuccess?.();
            } else {
                toast.error(result.error || "No se pudo guardar el proveedor");
            }
        } catch (error) {
            console.error("Save supplier error:", error);
            toast.error("Error de red al guardar el proveedor");
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <form onSubmit={handleSubmit} noValidate className="space-y-6">
            {/* Sección 1: Datos Fiscales y Contacto */}
            <fieldset className="space-y-4">
                <legend className="text-sm font-semibold text-foreground">
                    Datos Fiscales y Contacto
                </legend>
                <div className="grid gap-4 md:grid-cols-2">
                    <div className="space-y-1.5 md:col-span-2">
                        <Label htmlFor="name">Nombre / Razón Social *</Label>
                        <Input
                            id="name"
                            value={formData.name}
                            onChange={(e) => {
                                setFormData({ ...formData, name: e.target.value });
                                if (errors.name) setErrors({ ...errors, name: undefined });
                            }}
                            placeholder="Ej. Distribuidora ABC S.A. de C.V."
                            aria-invalid={Boolean(errors.name)}
                            aria-describedby={errors.name ? "name-error" : undefined}
                            required
                        />
                        {errors.name && (
                            <p id="name-error" className="text-sm text-destructive">
                                {errors.name}
                            </p>
                        )}
                    </div>

                    <div className="space-y-1.5">
                        <Label htmlFor="taxId">RFC</Label>
                        <Input
                            id="taxId"
                            value={formData.taxId || ""}
                            onChange={(e) => {
                                const cleaned = e.target.value
                                    .toUpperCase()
                                    .replace(/[^A-Z0-9&Ñ]/g, "");
                                setFormData({ ...formData, taxId: cleaned });
                                if (errors.taxId) setErrors({ ...errors, taxId: undefined });
                            }}
                            placeholder="Ej. ABC123456XYZ"
                            maxLength={13}
                            className="font-mono uppercase"
                            aria-invalid={Boolean(errors.taxId)}
                            aria-describedby={errors.taxId ? "taxId-error" : undefined}
                        />
                        {errors.taxId && (
                            <p id="taxId-error" className="text-sm text-destructive">
                                {errors.taxId}
                            </p>
                        )}
                    </div>

                    <div className="space-y-1.5">
                        <Label htmlFor="contactName">Nombre de Contacto</Label>
                        <Input
                            id="contactName"
                            value={formData.contactName || ""}
                            onChange={(e) => setFormData({ ...formData, contactName: e.target.value })}
                            placeholder="Ej. Juan Pérez"
                        />
                    </div>

                    <div className="space-y-1.5">
                        <Label htmlFor="email">Email</Label>
                        <Input
                            id="email"
                            type="email"
                            value={formData.email || ""}
                            onChange={(e) => {
                                setFormData({ ...formData, email: e.target.value });
                                if (errors.email) setErrors({ ...errors, email: undefined });
                            }}
                            placeholder="contacto@proveedor.com"
                            aria-invalid={Boolean(errors.email)}
                            aria-describedby={errors.email ? "email-error" : undefined}
                        />
                        {errors.email && (
                            <p id="email-error" className="text-sm text-destructive">
                                {errors.email}
                            </p>
                        )}
                    </div>

                    <div className="space-y-1.5">
                        <Label htmlFor="phone">Teléfono / WhatsApp</Label>
                        <Input
                            id="phone"
                            type="tel"
                            value={formData.phone || ""}
                            onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                            placeholder="Ej. 55 1234 5678"
                        />
                    </div>

                    <div className="space-y-1.5 md:col-span-2">
                        <Label htmlFor="address">Dirección</Label>
                        <Input
                            id="address"
                            value={formData.address || ""}
                            onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                            placeholder="Ej. Av. Principal 123, Col. Centro, CDMX"
                        />
                    </div>
                </div>
            </fieldset>

            {/* Sección 2: Condiciones Comerciales y CxP */}
            <fieldset className="space-y-4 border-t border-border pt-5">
                <legend className="text-sm font-semibold text-foreground">
                    Condiciones Comerciales y CxP
                </legend>
                <div className="grid gap-4 md:grid-cols-2">
                    <div className="space-y-1.5">
                        <Label htmlFor="paymentTermsDays">Días de crédito</Label>
                        <Input
                            id="paymentTermsDays"
                            type="number"
                            min={0}
                            max={180}
                            value={termsInput}
                            onChange={(e) => {
                                setTermsInput(e.target.value);
                                if (errors.paymentTermsDays) {
                                    setErrors({ ...errors, paymentTermsDays: undefined });
                                }
                            }}
                            placeholder="Ej. 30"
                            aria-invalid={Boolean(errors.paymentTermsDays)}
                            aria-describedby={
                                errors.paymentTermsDays ? "paymentTermsDays-error" : "paymentTermsDays-help"
                            }
                        />
                        {errors.paymentTermsDays ? (
                            <p id="paymentTermsDays-error" className="text-sm text-destructive">
                                {errors.paymentTermsDays}
                            </p>
                        ) : (
                            <p id="paymentTermsDays-help" className="text-xs text-muted-foreground">
                                {parsedTerms === 0
                                    ? "0 = pago de contado: la factura vence el día que se emite."
                                    : `La factura vencerá ${parsedTerms} días después de su fecha de emisión.`}
                            </p>
                        )}
                        {isChangingExistingTerms && (
                            <div className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/10 p-2.5 text-xs text-warning-text">
                                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                                <span>
                                    Al cambiar los días de crédito se recalculará la fecha de vencimiento de
                                    las facturas pendientes de pago en CxP.
                                </span>
                            </div>
                        )}
                    </div>

                    <div className="space-y-1.5">
                        <Label htmlFor="paymentMethod">Forma de pago</Label>
                        <Select
                            value={formData.paymentMethod ?? "UNSET"}
                            onValueChange={(v) =>
                                setFormData({ ...formData, paymentMethod: v === "UNSET" ? null : v })
                            }
                        >
                            <SelectTrigger id="paymentMethod">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="UNSET">Sin especificar</SelectItem>
                                {SUPPLIER_PAYMENT_METHOD_OPTIONS.map((o) => (
                                    <SelectItem key={o.value} value={o.value}>
                                        {o.label}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        <p className="text-xs text-muted-foreground">
                            Con qué se le paga; los días de crédito dicen cuándo. Catálogo de formas de pago del SAT.
                        </p>
                    </div>

                    <div className="space-y-1.5 md:col-span-2">
                        <Label htmlFor="payeeId">Contraparte de pago (CxP)</Label>
                        <Select
                            value={formData.payeeId ?? "UNSET"}
                            onValueChange={(v) =>
                                setFormData({ ...formData, payeeId: v === "UNSET" ? null : v })
                            }
                        >
                            <SelectTrigger id="payeeId">
                                <SelectValue placeholder="Sin vincular" />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="UNSET">Sin vincular</SelectItem>
                                {payeesList.map((p) => (
                                    <SelectItem key={p.id} value={p.id}>
                                        {p.name}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        <p className="text-xs text-muted-foreground">
                            {payeesError
                                ? "No se pudo cargar el catálogo de contrapartes de Finanzas."
                                : "Vincula este proveedor con su contraparte en Finanzas para agrupar la CxP."}
                        </p>
                    </div>
                </div>
            </fieldset>

            {/* Sección 3: Control de Recepción y Estado */}
            <fieldset className="space-y-4 border-t border-border pt-5">
                <legend className="text-sm font-semibold text-foreground">
                    Control de Recepción y Estado
                </legend>
                <div className="grid gap-4 md:grid-cols-2 items-start">
                    <div className="space-y-1.5">
                        <Label htmlFor="matchTolerancePercent">Tolerancia de Desvío (%)</Label>
                        <Input
                            id="matchTolerancePercent"
                            type="number"
                            min={0}
                            max={100}
                            value={toleranceInput}
                            onChange={(e) => {
                                setToleranceInput(e.target.value);
                                if (errors.matchTolerancePercent) {
                                    setErrors({ ...errors, matchTolerancePercent: undefined });
                                }
                            }}
                            placeholder="Ej. 5"
                            aria-invalid={Boolean(errors.matchTolerancePercent)}
                            aria-describedby={
                                errors.matchTolerancePercent
                                    ? "matchTolerancePercent-error"
                                    : "matchTolerancePercent-help"
                            }
                        />
                        {errors.matchTolerancePercent ? (
                            <p id="matchTolerancePercent-error" className="text-sm text-destructive">
                                {errors.matchTolerancePercent}
                            </p>
                        ) : (
                            <p id="matchTolerancePercent-help" className="text-xs text-muted-foreground">
                                Diferencia máxima permitida entre lo ordenado/facturado y lo recibido antes de marcar alerta.
                            </p>
                        )}
                    </div>

                    <div className="flex items-center justify-between rounded-lg border border-border p-3 bg-muted/20 md:mt-6">
                        <div className="space-y-0.5">
                            <Label htmlFor="active" className="text-sm font-medium">
                                Estado del Proveedor
                            </Label>
                            <p className="text-xs text-muted-foreground">
                                Disponible para nuevas órdenes de compra
                            </p>
                        </div>
                        <Switch
                            id="active"
                            checked={formData.active !== undefined ? formData.active : true}
                            onCheckedChange={(checked) => setFormData({ ...formData, active: checked })}
                        />
                    </div>
                </div>
            </fieldset>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center gap-2 pt-2 border-t border-border">
                <Button
                    type="button"
                    variant="outline"
                    onClick={onCancel}
                    disabled={isSubmitting}
                    className="min-h-11 sm:min-h-9"
                >
                    Cancelar
                </Button>
                <Button
                    type="submit"
                    disabled={isSubmitting}
                    className="flex-1 min-h-11 sm:min-h-9"
                >
                    {isSubmitting ? (
                        <>
                            <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />
                            Guardando...
                        </>
                    ) : (
                        supplier?.id ? "Actualizar Proveedor" : "Crear Proveedor"
                    )}
                </Button>
            </div>
        </form>
    );
}
