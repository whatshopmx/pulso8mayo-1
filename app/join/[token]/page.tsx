"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";
import { apiErrorMessage } from "@/lib/api/error";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

export default function JoinPage() {
    const params = useParams();
    const searchParams = useSearchParams();
    const router = useRouter();
    const { data: session, isPending: sessionPending } = authClient.useSession();
    const sessionUser = session?.user ?? null;

    const [submitting, setSubmitting] = useState(false);
    const [branchInfo, setBranchInfo] = useState<{ branchName: string; companyName: string; role: string } | null>(null);
    const [error, setError] = useState("");
    const [submitError, setSubmitError] = useState<string | null>(null);

    // Form state
    const [name, setName] = useState("");
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [phone, setPhone] = useState("");

    useEffect(() => {
        if (sessionUser?.name && !name) {
            setName(sessionUser.name);
        }
    }, [sessionUser?.name, name]);

    useEffect(() => {
        // Pre-fill email and phone from query params if exists
        const emailParam = searchParams.get("email");
        if (emailParam) setEmail(emailParam);

        const phoneParam = searchParams.get("phone");
        if (phoneParam) setPhone(phoneParam);

        // Fetch branch info from token
        async function fetchBranchInfo() {
            try {
                const token = params?.token;
                if (!token) return;

                const res = await fetch(`/api/join/info?token=${encodeURIComponent(String(token))}`);
                if (!res.ok) {
                    setError("Enlace de invitación inválido");
                    return;
                }

                const data = await res.json();
                setBranchInfo(data.data);
            } catch (err) {
                console.error(err);
                setError("Error al verificar la invitación");
            }
        }
        fetchBranchInfo();
    }, [params, searchParams]);

    const handleJoin = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (submitting) return;
        setSubmitting(true);
        setSubmitError(null);
        try {
            const token = Array.isArray(params?.token) ? params.token[0] : params?.token;
            const targetEmail = sessionUser?.email ?? email.trim();
            const targetName = name.trim() || sessionUser?.name || "";

            const res = await fetch("/api/join", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: targetName,
                    email: targetEmail,
                    ...(sessionUser ? {} : { password }),
                    inviteToken: token,
                    phone: phone || undefined,
                })
            });

            const payload = await res.json().catch(() => null);
            if (!res.ok) {
                const message = apiErrorMessage(payload, "No se pudo completar la invitación");
                setSubmitError(message);
                toast.error(message);
                return;
            }

            if (payload?.data?.existing) {
                toast.success("Tu cuenta ha sido vinculada a la sucursal.");
                router.push("/dashboard");
            } else {
                const signInResult = await authClient.signIn.email({
                    email: targetEmail,
                    password,
                });
                if (signInResult?.error) {
                    toast.success("Cuenta creada y vinculada. Inicia sesión para continuar.");
                    router.push("/sign-in");
                } else {
                    router.push("/dashboard");
                }
            }

        } catch (err: unknown) {
            const message = err instanceof Error && err.message ? err.message : "No se pudo completar la invitación";
            setSubmitError(message);
            toast.error(message);
        } finally {
            setSubmitting(false);
        }
    };

    const handleSignOut = async () => {
        setSubmitError(null);
        await authClient.signOut();
        setName("");
    };

    if (error) {
        return (
            <main className="min-h-screen flex items-center justify-center bg-gray-50 p-4">
                <Card className="w-full max-w-md">
                    <CardHeader>
                        <CardTitle className="text-red-600">Error</CardTitle>
                        <CardDescription>{error}</CardDescription>
                    </CardHeader>
                    <CardContent>
                        <Button onClick={() => router.push("/sign-in")}>
                            Ir al inicio de sesión
                        </Button>
                    </CardContent>
                </Card>
            </main>
        );
    }

    if (!branchInfo || sessionPending) {
        return (
            <main className="min-h-screen flex items-center justify-center">
                <Loader2 className="h-8 w-8 animate-spin" />
            </main>
        );
    }

    return (
        <main className="min-h-screen flex items-center justify-center bg-gray-50 p-4">
            <Card className="w-full max-w-md">
                <CardHeader>
                    <CardTitle>
                        {branchInfo.role === "GERENTE"
                            ? "Únete como Gerente"
                            : "Únete al equipo"}
                    </CardTitle>
                    <CardDescription>
                        {branchInfo.role === "GERENTE"
                            ? <>Has sido invitado como gerente de <strong>{branchInfo.branchName}</strong>{branchInfo.companyName && ` en ${branchInfo.companyName}`}.
                            </>
                            : <>Has sido invitado a unirte al equipo de <strong>{branchInfo.branchName}</strong>{branchInfo.companyName && ` en ${branchInfo.companyName}`}.
                            </>
                        }
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <form onSubmit={handleJoin} className="space-y-4" aria-busy={submitting}>
                        {sessionUser ? (
                            <>
                                <div className="rounded-md border bg-muted/40 p-3 text-sm space-y-1">
                                    <p className="font-medium">Sesión activa</p>
                                    <p className="text-muted-foreground break-all">{sessionUser.email}</p>
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="join-name">Nombre Completo</Label>
                                    <Input
                                        id="join-name"
                                        value={name}
                                        onChange={e => setName(e.target.value)}
                                        placeholder="Tu nombre"
                                        disabled={submitting}
                                    />
                                </div>
                            </>
                        ) : (
                            <>
                                <div className="space-y-2">
                                    <Label htmlFor="join-name">Nombre Completo</Label>
                                    <Input
                                        id="join-name"
                                        value={name}
                                        onChange={e => setName(e.target.value)}
                                        placeholder="Tu nombre"
                                        required
                                        disabled={submitting}
                                    />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="join-email">Correo Electrónico</Label>
                                    <Input
                                        id="join-email"
                                        value={email}
                                        onChange={e => setEmail(e.target.value)}
                                        type="email"
                                        placeholder="tu@email.com"
                                        required
                                        disabled={submitting}
                                    />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="join-password">Contraseña</Label>
                                    <Input
                                        id="join-password"
                                        value={password}
                                        onChange={e => setPassword(e.target.value)}
                                        type="password"
                                        required
                                        disabled={submitting}
                                    />
                                </div>
                            </>
                        )}

                        {submitError && (
                            <p role="alert" className="text-sm text-destructive">
                                {submitError}
                            </p>
                        )}

                        <Button className="w-full" type="submit" disabled={submitting}>
                            {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                            {sessionUser
                                ? (branchInfo.role === "GERENTE" ? "Aceptar como Gerente" : "Aceptar invitación")
                                : (branchInfo.role === "GERENTE" ? "Registrarse como Gerente" : "Registrarse y Unirse")}
                        </Button>

                        {sessionUser ? (
                            <div className="text-center">
                                <Button
                                    type="button"
                                    variant="link"
                                    size="sm"
                                    onClick={handleSignOut}
                                    disabled={submitting}
                                >
                                    ¿No es tu cuenta? Cerrar sesión
                                </Button>
                            </div>
                        ) : (
                            <p className="text-sm text-center text-muted-foreground">
                                ¿Ya tienes cuenta?{" "}
                                <Link href="/sign-in" className="text-primary underline underline-offset-4">
                                    Inicia sesión para aceptar esta invitación
                                </Link>
                            </p>
                        )}
                    </form>
                </CardContent>
            </Card>
        </main>
    );
}
