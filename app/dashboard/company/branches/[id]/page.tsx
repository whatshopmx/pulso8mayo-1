"use client";

import { useEffect, useState, use } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "sonner";
import { Loader2, MapPin, Users, UserCog, Calendar, Clock, QrCode, Mail, Send, MessageCircle, Copy } from "lucide-react";
import { updateBranchSchema } from "@/lib/validations/branch";
import { QRCodeGenerator } from "@/components/qr-code-generator";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { BranchManagerSelector } from "@/components/branch-manager-selector";
import { OperatingHoursPicker } from "@/components/operating-hours-picker";
import { HolidaysManager } from "@/components/holidays-manager";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { configChangeReasonSchema } from "@/lib/company/config-change-reason";
import { apiErrorMessage } from "@/lib/api/error";
import { BranchHistory } from "@/components/company/branch-history";

const emptyBranchForm = { name:"", address:"", imssRegistroPatronal:"", timezone:"America/Mexico_City",
    operatingHours:undefined, managerId:null, ownershipType:"OWNED" as const, franchiseeUserId:null };
const saveMessage = (error: unknown, fallback: string) => error instanceof Error && !(error instanceof TypeError) ? error.message : fallback;

interface Branch {
    id: string;
    name: string;
    address: string | null;
    timezone: string;
    imssRegistroPatronal: string | null;
    operatingHours: any;
    location: any;
    managerId: string | null;
    inviteToken: string;
    managerInviteToken: string;
    active: boolean;
    /** C22 — la propiedad capturada de la sucursal. Antes siempre `OWNED`. */
    ownershipType: "OWNED" | "FRANCHISE";
    franchiseeUserId: string | null;
manager?: {
    id: string;
    name: string | null;
    email: string;
    role: string;
  } | null;
}

interface Employee {
    id: string;
    name: string | null;
    email: string;
    role: string;
}

/** Candidatos a franquiciatario: los gerentes y administradores de la empresa. */
interface FranchiseeCandidate {
    id: string;
    name: string | null;
    email: string;
}

const branchFormValues = (branch: Branch) => ({ name:branch.name, address:branch.address || "",
    imssRegistroPatronal:branch.imssRegistroPatronal || "", timezone:branch.timezone || "America/Mexico_City",
    operatingHours:branch.operatingHours ?? undefined, managerId:branch.managerId || null,
    ownershipType:branch.ownershipType || "OWNED", franchiseeUserId:branch.franchiseeUserId || null });

export default function BranchDetailsPage({ params }: { params: Promise<{ id: string }> }) {
    const resolvedParams = use(params);
    const router = useRouter();
    const [saving, setSaving] = useState(false);
    const [branch, setBranch] = useState<Branch | null>(null);
    const [employees, setEmployees] = useState<Employee[]>([]);
    const [companyId, setCompanyId] = useState<string>("");
    const [branchLoading, setBranchLoading] = useState(true);
    const [franchiseeCandidates, setFranchiseeCandidates] = useState<FranchiseeCandidate[]>([]);
    const [reason, setReason] = useState("");
    const [reasonError, setReasonError] = useState("");
    const [saveError, setSaveError] = useState("");
    const [historyVersion, setHistoryVersion] = useState(0);
    const [deactivateOpen, setDeactivateOpen] = useState(false);
    const [createRequestId, setCreateRequestId] = useState(() => crypto.randomUUID());
    useEffect(() => { if (resolvedParams?.id === "new") setCreateRequestId(crypto.randomUUID()); }, [resolvedParams?.id]);
    
    // UI State
    const [activeTab, setActiveTab] = useState("general");
    const [inviteManagerOpen, setInviteManagerOpen] = useState(false);
    const [inviteEmail, setInviteEmail] = useState("");
    const [invitePhone, setInvitePhone] = useState("");
    const [whatsappPulsoPhone, setWhatsappPulsoPhone] = useState<string | null>(null);

    const form = useForm<z.input<typeof updateBranchSchema>, unknown, z.output<typeof updateBranchSchema>>({
        resolver: zodResolver(updateBranchSchema),
        defaultValues: emptyBranchForm,
    });
    const { dirtyFields } = form.formState;

    useEffect(() => {
        async function loadBranch() {
            try {
                const id = resolvedParams?.id;
                if (!id) return;

                if (id === 'new') {
                    const response = await fetch("/api/company");
                    const body = await response.json();
                    if (!response.ok || !body.success) throw new Error(apiErrorMessage(body,"No se pudo cargar la empresa."));
                    setCompanyId(body.data.id); setBranch(null); form.reset(emptyBranchForm);
                    setBranchLoading(false);
                    return;
                }

                setBranchLoading(true);
                const res = await fetch(`/api/branches/${id}`);
                if (!res.ok) throw new Error("Failed to load");
                const response = await res.json();
                const data = response.data;

                setBranch(data);
                setCompanyId(data.companyId);

                form.reset(branchFormValues(data));
            } catch (e) {
                console.error(e);
                toast.error("Error loading branch");
            } finally {
                setBranchLoading(false);
            }
        }
        loadBranch();
    }, [resolvedParams, form]);

    useEffect(() => {
        async function loadEmployees() {
            if (resolvedParams?.id === 'new') return;
            
            try {
                const res = await fetch(`/api/branches/${resolvedParams?.id}/employees`);
                if (!res.ok) return;
                const response = await res.json();
                setEmployees(response.data || []);
            } catch (e) {
                console.error(e);
            }
        }
        loadEmployees();
    }, [resolvedParams]);

    // C22 — quién puede figurar como franquiciatario responsable: los gerentes
    // y administradores de la empresa, los mismos que pueden llevar una
    // sucursal. Es la lista que ya usa el selector de gerente.
    useEffect(() => {
        async function loadFranchisees() {
            try {
                const res = await fetch("/api/branches/managers");
                if (!res.ok) return;
                const response = await res.json();
                setFranchiseeCandidates(response.data || []);
            } catch (e) {
                console.error(e);
            }
        }
        loadFranchisees();
    }, []);

    useEffect(() => {
        async function loadWhatsappPhone() {
            try {
                const res = await fetch("/api/whatsapp/session");
                if (res.ok) {
                    const data = await res.json();
                    if (data.session?.phoneNumber) {
                        setWhatsappPulsoPhone(data.session.phoneNumber);
                    }
                }
            } catch (e) {
                console.error("Error fetching WhatsApp phone:", e);
            }
        }
        if (resolvedParams?.id !== 'new') {
            loadWhatsappPhone();
        }
    }, [resolvedParams]);

    function readReason() {
        setReasonError(""); setSaveError("");
        const parsed = configChangeReasonSchema.safeParse(reason);
        if (!parsed.success) {
            setReasonError(parsed.error.issues[0].message);
            requestAnimationFrame(() => document.getElementById("branch-change-reason")?.focus());
            return null;
        }
        return parsed.data;
    }
    async function onSubmit(data: z.infer<typeof updateBranchSchema>) {
        const id = resolvedParams?.id;
        const isNew = id === 'new';
        const changes = isNew ? data : Object.fromEntries(Object.entries(data).filter(([field]) => dirtyFields[field as keyof typeof dirtyFields]));
        if (!isNew && !Object.keys(changes).length) { toast.info("No hay cambios pendientes."); return; }
        const changeReason = readReason();
        if (!changeReason || saving) return;
        setSaving(true);

        try {
            const res = await fetch(isNew ? '/api/branches' : `/api/branches/${id}`, {
                method: isNew ? 'POST' : 'PATCH',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ ...changes, reason: changeReason, ...(isNew ? { requestId: createRequestId } : {}) })
            });
            const response = await res.json();
            if (!res.ok || !response.success) throw new Error(apiErrorMessage(response,"No se pudo guardar la sucursal."));
            setReason(""); setHistoryVersion(value => value + 1);

            if (isNew) {
                toast.success(response.data.replayed ? "Alta de sucursal recuperada" : "Sucursal creada exitosamente");
                router.push(`/dashboard/company/branches/${response.data.id}`);
            } else {
                toast.success("Sucursal actualizada");
                setBranch(response.data);
                form.reset(branchFormValues(response.data));
            }
        } catch (e) {
            const message = saveMessage(e,"No se pudo guardar la sucursal. Intenta de nuevo.");
            setSaveError(message); toast.error(message);
        } finally {
            setSaving(false);
        }
    }

    const handleManagerChange = async (managerId: string | null) => {
        if (saving) return false;
        const changeReason = readReason();
        if (!changeReason) return false;
        
        // Auto-save when manager changes
        if (branch && branch.id !== 'new') {
            setSaving(true);
            try {
                const res = await fetch(`/api/branches/${branch.id}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ managerId, reason: changeReason })
                });
                const response = await res.json();
                if (!res.ok || !response.success) throw new Error(apiErrorMessage(response,"No se pudo actualizar el gerente."));
                setBranch(response.data);
                form.setValue("managerId", response.data.managerId);
                setReason(""); setHistoryVersion(value => value + 1);
                toast.success("Gerente actualizado");
                return true;
            } catch (e) {
                const message = saveMessage(e,"No se pudo actualizar el gerente. Intenta de nuevo.");
                setSaveError(message); toast.error(message);
                return false;
            } finally {
                setSaving(false);
            }
        }
        return false;
    };

    async function deactivateBranch() {
        const changeReason = readReason();
        if (!branch || !changeReason || saving) return;
        setSaving(true);
        try {
            const response = await fetch(`/api/branches/${branch.id}`, { method:"DELETE",
                headers:{"Content-Type":"application/json"}, body:JSON.stringify({reason:changeReason}) });
            const body = await response.json();
            if (!response.ok || !body.success) throw new Error(apiErrorMessage(body,"No se pudo desactivar la sucursal."));
            setBranch(body.data.branch); form.reset(branchFormValues(body.data.branch));
            setReason(""); setDeactivateOpen(false); setHistoryVersion(value => value + 1);
            toast.success("Sucursal desactivada");
        } catch (error) {
            const message = saveMessage(error,"No se pudo desactivar la sucursal. Intenta de nuevo.");
            setSaveError(message); toast.error(message);
        } finally { setSaving(false); }
    }

    const handleOperatingHoursChange = (value: any) => {
        form.setValue("operatingHours", value, { shouldDirty:true });
    };

    const smartLink = typeof window !== 'undefined' && branch?.inviteToken 
        ? `${window.location.origin}/join/${branch.inviteToken}` 
        : '';

    const getInitials = (name: string | null) => {
        if (!name) return "U";
        return name
            .split(" ")
            .map(n => n[0])
            .join("")
            .toUpperCase()
            .slice(0, 2);
    };

    const handleInviteManager = async () => {
        if (!inviteEmail && !invitePhone) {
            toast.error("Ingresa un Email o WhatsApp para enviar la invitación");
            return;
        }

        try {
            setSaving(true);
            
            if (inviteEmail) {
                const res = await fetch("/api/branches/invite-manager", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        branchId: branch.id,
                        email: inviteEmail,
                    }),
                });

                const result = await res.json();

                if (!res.ok) {
                    throw new Error(result.message || "Failed to send invitation");
                }
            }

            toast.success("Invitación de Gerente enviada exitosamente" + (inviteEmail ? " por Email" : "") + (invitePhone ? " por WhatsApp" : ""));
            setInviteManagerOpen(false);
            setInviteEmail("");
            setInvitePhone("");
        } catch (e) {
            console.error(e);
            toast.error("Error al enviar invitación");
        } finally {
            setSaving(false);
        }
    };

    if (branchLoading) {
        return (
            <div className="flex items-center justify-center min-h-[400px]">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
        );
    }

    const isCreating = resolvedParams?.id === 'new';

    return (
        <div className="space-y-6 max-w-6xl mx-auto">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h1 className="text-3xl font-bold tracking-tight">
                        {isCreating ? 'Nueva Sucursal' : branch?.name || 'Detalles de Sucursal'}
                    </h1>
                    <p className="text-muted-foreground">
                        {isCreating 
                            ? 'Completa la información para crear una nueva sucursal' 
                            : 'Gestiona la configuración y empleados de esta sucursal'}
                    </p>
                </div>
                {!isCreating && branch && (
                    <div className="flex items-center gap-2">
                        <Badge variant={branch?.active ? "default" : "secondary"}>
                            {branch?.active ? "Activa" : "Inactiva"}
                        </Badge>
                        {branch.active && <Button type="button" variant="outline" disabled={saving}
                            onClick={() => { if (readReason()) setDeactivateOpen(true); }}>Desactivar sucursal</Button>}
                    </div>
                )}
            </div>

            <section aria-label="Justificación de la operación" className="space-y-2 rounded-lg border bg-card p-4 sm:p-6">
                <Label htmlFor="branch-change-reason">Motivo del cambio de sucursal</Label>
                <Textarea id="branch-change-reason" value={reason} disabled={saving} maxLength={2000} aria-required="true"
                    aria-invalid={Boolean(reasonError)} aria-describedby="branch-reason-help branch-reason-error"
                    onChange={event => { setReason(event.target.value); setReasonError(""); setSaveError(""); }} />
                <p id="branch-reason-help" className="text-xs text-muted-foreground">Explica el alta, cambio de datos, horarios, gerente o baja en 4 a 1000 caracteres.</p>
                <p id="branch-reason-error" role={reasonError ? "alert" : undefined} className="text-sm text-destructive">{reasonError}</p>
                {saveError && <p role="alert" className="text-sm text-destructive">{saveError}</p>}
            </section>
            <Dialog open={deactivateOpen} onOpenChange={value => { if (!saving) setDeactivateOpen(value); }}>
                <DialogContent className="shadow-none"><DialogHeader><DialogTitle>Desactivar sucursal</DialogTitle>
                    <DialogDescription>La sucursal pasará a inactiva y dejará de aparecer en los selectores operativos.
                        {Object.keys(dirtyFields).length > 0 && " Los cambios pendientes del formulario no se guardarán con esta baja."}</DialogDescription></DialogHeader>
                    <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">Motivo: {reason}</p>
                    {saveError && <p role="alert" className="text-sm text-destructive">{saveError}</p>}
                    <DialogFooter><Button variant="outline" disabled={saving} onClick={() => setDeactivateOpen(false)}>Cancelar</Button>
                        <Button variant="destructive" disabled={saving} onClick={() => void deactivateBranch()}>{saving ? "Desactivando..." : "Confirmar desactivación"}</Button></DialogFooter>
                </DialogContent>
            </Dialog>

            <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
                <TabsList className="flex h-auto w-full flex-wrap justify-start gap-1 lg:w-auto">
                    <TabsTrigger className="flex-none" value="general">Información General</TabsTrigger>
                    <TabsTrigger className="flex-none" value="hours">Horarios</TabsTrigger>
                    <TabsTrigger className="flex-none" value="onboarding">Onboarding</TabsTrigger>
                    <TabsTrigger className="flex-none" value="employees">Empleados</TabsTrigger>
                </TabsList>

                <TabsContent value="general" className="space-y-4">
                    <div className="grid gap-4 md:grid-cols-2">
                        {/* General Information Form */}
                        <Card>
                            <CardHeader>
                                <CardTitle>Información Básica</CardTitle>
                                <CardDescription>Datos principales de la sucursal</CardDescription>
                            </CardHeader>
                            <CardContent>
                                <Form {...form}>
                                    <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
                                        <FormField
                                            control={form.control}
                                            name="name"
                                            render={({ field }) => (
                                                <FormItem>
                                                    <FormLabel>Nombre</FormLabel>
                                                    <FormControl>
                                                        <Input placeholder="Ej. Centro" {...field} />
                                                    </FormControl>
                                                    <FormMessage />
                                                </FormItem>
                                            )}
                                        />
                                        <FormField
                                            control={form.control}
                                            name="address"
                                            render={({ field }) => (
                                                <FormItem>
                                                    <FormLabel>Dirección</FormLabel>
                                                    <FormControl>
                                                        <Input placeholder="Calle 123..." {...field} />
                                                    </FormControl>
                                                    <FormMessage />
                                                </FormItem>
                                            )}
                                        />
                                        <FormField
                                            control={form.control}
                                            name="imssRegistroPatronal"
                                            render={({ field }) => (
                                                <FormItem>
                                                    <FormLabel>Registro patronal IMSS</FormLabel>
                                                    <FormControl>
                                                        <Input {...field} value={field.value ?? ""} maxLength={11} autoCapitalize="characters" placeholder="A1234567890" />
                                                    </FormControl>
                                                    <FormDescription>11 caracteres de la tarjeta patronal de esta sucursal. Requerido para generar movimientos IMSS.</FormDescription>
                                                    <FormMessage />
                                                </FormItem>
                                            )}
                                        />
                                        <FormField
                                            control={form.control}
                                            name="timezone"
                                            render={({ field }) => (
                                                <FormItem>
                                                    <FormLabel>Zona Horaria</FormLabel>
                                                    <FormControl>
                                                        <Input {...field} disabled />
                                                    </FormControl>
                                                    <FormMessage />
                                                </FormItem>
                                            )}
                                        />
                                        {/* C22 — la propiedad decide a qué red
                                            pertenece la sucursal y, en una
                                            franquicia, quién es su responsable. */}
                                        <FormField
                                            control={form.control}
                                            name="ownershipType"
                                            render={({ field }) => (
                                                <FormItem>
                                                    <FormLabel>Propiedad de la sucursal</FormLabel>
                                                    <FormControl>
                                                        <Select
                                                            value={field.value ?? "OWNED"}
                                                            onValueChange={(valor) => {
                                                                field.onChange(valor);
                                                                // Volver a "propia" limpia al
                                                                // responsable: dejarlo puesto sería
                                                                // un dato que el filtro leería si
                                                                // alguien la reclasifica.
                                                                if (valor === "OWNED") {
                                                                    form.setValue("franchiseeUserId", null, { shouldDirty:true });
                                                                }
                                                            }}
                                                        >
                                                            <SelectTrigger id="ownershipType" aria-label="Propiedad de la sucursal">
                                                                <SelectValue />
                                                            </SelectTrigger>
                                                            <SelectContent>
                                                                <SelectItem value="OWNED">Sucursal propia</SelectItem>
                                                                <SelectItem value="FRANCHISE">Sucursal franchizada</SelectItem>
                                                            </SelectContent>
                                                        </Select>
                                                    </FormControl>
                                                    <FormDescription>
                                                        Define en qué red se mide esta sucursal. Una
                                                        sucursal propia y una franquiciada no comparten
                                                        promedio: son economías distintas.
                                                    </FormDescription>
                                                    <FormMessage />
                                                </FormItem>
                                            )}
                                        />
                                        {form.watch("ownershipType") === "FRANCHISE" && (
                                            <FormField
                                                control={form.control}
                                                name="franchiseeUserId"
                                                render={({ field }) => (
                                                    <FormItem>
                                                        <FormLabel>Franquiciatario responsable</FormLabel>
                                                        <FormControl>
                                                            <Select
                                                                value={field.value ?? ""}
                                                                onValueChange={field.onChange}
                                                            >
                                                                <SelectTrigger id="franchiseeUserId">
                                                                    <SelectValue placeholder="Elige a quién corresponde" />
                                                                </SelectTrigger>
                                                                <SelectContent>
                                                                    {franchiseeCandidates.map((candidato) => (
                                                                        <SelectItem key={candidato.id} value={candidato.id}>
                                                                            {candidato.name || candidato.email}
                                                                        </SelectItem>
                                                                    ))}
                                                                </SelectContent>
                                                            </Select>
                                                        </FormControl>
                                                        <FormDescription>
                                                            Es la persona que puede ver esta sucursal. Sin
                                                            responsable, el filtro de visibilidad no
                                                            puede mostrarle nada.
                                                        </FormDescription>
                                                        <FormMessage />
                                                    </FormItem>
                                                )}
                                            />
                                        )}
                                        <Button type="submit" disabled={saving}>
                                            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                            Guardar Cambios
                                        </Button>
                                    </form>
                                </Form>
                            </CardContent>
                        </Card>

                        {/* Branch Manager */}
                        {!isCreating && branch && (
                            <fieldset disabled={saving} className="min-w-0 border-0 p-0">
                            <BranchManagerSelector
                                key={`${branch.id}:${branch.managerId ?? "none"}`}
                                disabled={saving}
                                currentManagerId={branch.managerId}
                                currentManager={branch.manager}
                                companyId={companyId}
                                branchId={branch.id}
                                onChange={handleManagerChange}
                            />
                            </fieldset>
                        )}
                    </div>
                </TabsContent>

                <TabsContent value="hours" className="space-y-4">
                    <OperatingHoursPicker
                        value={form.watch("operatingHours")}
                        onChange={handleOperatingHoursChange}
                    />
                    
                    {!isCreating && (
                        <div className="mt-4">
                            <Button onClick={form.handleSubmit(onSubmit)} disabled={saving}>
                                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                Guardar Horarios
                            </Button>
                        </div>
                    )}

                    {!isCreating && (
                        <div className="mt-4">
                            <HolidaysManager companyId={companyId} />
                        </div>
                    )}
                </TabsContent>

                <TabsContent value="onboarding" className="space-y-4">
                    {!isCreating && branch ? (
                        <>
                            <QRCodeGenerator
                                value={smartLink}
                                title="Onboarding de Empleados"
                                description="Comparte este código QR o link con tus empleados para que se unan a esta sucursal"
                                filename={`onboarding-${branch.name?.toLowerCase().replace(/\s+/g, '-')}`}
                            />
                            {branch.inviteToken && (
                                <Card className="bg-muted/50 border-dashed">
                                    <CardHeader>
                                        <CardTitle className="flex items-center gap-2">
                                            <MessageCircle className="h-5 w-5" />
                                            Invitar por WhatsApp
                                        </CardTitle>
                                        <CardDescription>
                                            El empleado envía el código por WhatsApp y recibe automáticamente el link de registro
                                        </CardDescription>
                                    </CardHeader>
                                    <CardContent className="space-y-4">
                                        {whatsappPulsoPhone ? (
                                            <>
                                                <div className="bg-white p-4 rounded-lg border">
                                                    <p className="text-sm text-muted-foreground mb-2">
                                                        Comparte este enlace con el empleado. Al abrirlo, se enviará automáticamente el código de invitación a Pulso.
                                                    </p>
                                                    <a
                                                        href={`https://wa.me/${whatsappPulsoPhone.replace(/\D/g, '')}?text=${encodeURIComponent(branch.inviteToken)}`}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        className="inline-flex items-center gap-2 px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors text-sm font-medium"
                                                    >
                                                        <MessageCircle className="h-4 w-4" />
                                                        Abrir en WhatsApp
                                                    </a>
                                                </div>
                                                <div className="bg-white p-3 rounded-lg border">
                                                    <p className="text-xs font-medium text-muted-foreground mb-1">O copia el código para compartir:</p>
                                                    <div className="flex items-center gap-2">
                                                        <code className="text-sm p-2 font-mono bg-gray-50 rounded border flex-1 break-all">
                                                            {branch.inviteToken}
                                                        </code>
                                                        <Button
                                                            size="sm"
                                                            variant="outline"
                                                            onClick={() => {
                                                                navigator.clipboard.writeText(
                                                                    whatsappPulsoPhone
                                                                        ? `Envía este código al WhatsApp de Pulso (${whatsappPulsoPhone}): ${branch.inviteToken}`
                                                                        : branch.inviteToken
                                                                );
                                                                toast.success("Copiado al portapapeles");
                                                            }}
                                                        >
                                                            <Copy className="h-3 w-3 mr-1" />
                                                            Copiar
                                                        </Button>
                                                    </div>
                                                </div>
                                                <div className="text-xs text-muted-foreground bg-muted/50 p-3 rounded">
                                                    <p className="font-medium mb-1">¿Cómo funciona?</p>
                                                    <ol className="list-decimal list-inside space-y-1">
                                                        <li>El empleado abre el enlace de WhatsApp o envía el código</li>
                                                        <li>Pulso recibe el código y vincula su número</li>
                                                        <li>Recibe automáticamente el link de registro</li>
                                                        <li>Completa su perfil y queda asignado a esta sucursal</li>
                                                    </ol>
                                                </div>
                                            </>
                                        ) : (
                                            <div className="text-center py-4 text-muted-foreground">
                                                <MessageCircle className="h-8 w-8 mx-auto mb-2 opacity-50" />
                                                <p className="text-sm">No hay una sesión de WhatsApp activa</p>
                                                <p className="text-xs mt-1">
                                                    Configura WhatsApp en{" "}
                                                    <Button variant="link" size="sm" className="h-auto p-0" onClick={() => router.push("/dashboard/company/whatsapp")}>
                                                        Configuración
                                                    </Button>
                                                </p>
                                            </div>
                                        )}
                                    </CardContent>
                                </Card>
                            )}
                        </>
                    ) : (
                        <Card>
                            <CardHeader>
                                <CardTitle>Onboarding no disponible</CardTitle>
                                <CardDescription>
                                    Debes crear la sucursal primero para acceder al onboarding
                                </CardDescription>
                            </CardHeader>
                        </Card>
                    )}
                </TabsContent>

                <TabsContent value="employees" className="space-y-4">
                    {!isCreating ? (
                        <Card>
                            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
                                <div className="flex items-center gap-2">
                                    <Users className="h-5 w-5" />
                                    <div>
                                        <CardTitle>Empleados de la Sucursal</CardTitle>
                                        <CardDescription>
                                            Lista de empleados asignados a esta sucursal
                                        </CardDescription>
                                    </div>
                                </div>
                                <div className="flex items-center gap-2">
                                    <Badge variant="secondary" className="hidden sm:inline-flex">
                                        {employees.length} empleado{employees.length !== 1 ? 's' : ''}
                                    </Badge>
                                    <Button variant="outline" size="sm" onClick={() => setActiveTab("onboarding")}>
                                        <QrCode className="mr-2 h-4 w-4" />
                                        Invitar Empleados
                                    </Button>
                                    <Button size="sm" onClick={() => setInviteManagerOpen(true)}>
                                        <Mail className="mr-2 h-4 w-4" />
                                        Invitar Gerente
                                    </Button>
                                </div>
                            </CardHeader>
                            <CardContent>
                                {employees.length === 0 ? (
                                    <div className="text-center text-muted-foreground py-8">
                                        <Users className="h-12 w-12 mx-auto mb-4 opacity-50" />
                                        <p className="text-lg font-medium">No hay empleados aún</p>
                                        <p className="text-sm mt-1">
                                            Comparte el código QR de onboarding para agregar empleados
                                        </p>
                                    </div>
                                ) : (
                                    <div className="space-y-2">
                                        {employees.map((employee) => (
                                            <div
                                                key={employee.id}
                                                className="flex items-center justify-between p-3 rounded-lg border bg-card"
                                            >
                                                <div className="flex items-center gap-3">
                                                    <Avatar className="h-10 w-10">
                                                        <AvatarFallback>
                                                            {getInitials(employee.name)}
                                                        </AvatarFallback>
                                                    </Avatar>
                                                    <div>
                                                        <p className="font-medium">
                                                            {employee.name || "Sin nombre"}
                                                        </p>
                                                        <p className="text-sm text-muted-foreground">
                                                            {employee.email}
                                                        </p>
                                                    </div>
                                                </div>
                                                <Badge variant="outline">{employee.role}</Badge>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </CardContent>
                        </Card>
                    ) : (
                        <Card>
                            <CardHeader>
                                <CardTitle>Empleados no disponible</CardTitle>
                                <CardDescription>
                                    Debes crear la sucursal primero para ver los empleados
                                </CardDescription>
                            </CardHeader>
                        </Card>
                    )}
                </TabsContent>
            </Tabs>
            {!isCreating && branch && <BranchHistory branchId={branch.id} refreshKey={historyVersion} />}

            {/* Invite Manager Dialog */}
            <Dialog open={inviteManagerOpen} onOpenChange={setInviteManagerOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Invitar Gerente de Sucursal</DialogTitle>
                        <DialogDescription>
                            Envía una invitación por Email y/o WhatsApp. El usuario se unirá con rol de GERENTE a esta sucursal.
                        </DialogDescription>
                    </DialogHeader>

                    <div className="space-y-4 py-4">
                        <div className="space-y-2">
                            <Label htmlFor="inviteEmail">Correo Electrónico</Label>
                            <Input
                                id="inviteEmail"
                                type="email"
                                placeholder="gerente@empresa.com"
                                value={inviteEmail}
                                onChange={(e) => setInviteEmail(e.target.value)}
                            />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="invitePhone">Teléfono (WhatsApp)</Label>
                            <Input
                                id="invitePhone"
                                type="tel"
                                placeholder="+52 123 456 7890"
                                value={invitePhone}
                                onChange={(e) => setInvitePhone(e.target.value)}
                            />
                        </div>
                    </div>

                    <DialogFooter>
                        <Button variant="outline" onClick={() => setInviteManagerOpen(false)}>
                            Cancelar
                        </Button>
                        <Button onClick={handleInviteManager} disabled={saving || (!inviteEmail && !invitePhone)}>
                            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
                            Enviar Invitación
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
