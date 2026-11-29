"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { formatDistanceToNowStrict, parseISO } from "date-fns"
import { es } from "date-fns/locale"
import { toast } from "sonner"
import { AlertTriangle, ArrowLeftRight, Check, Clock, Loader2, X } from "lucide-react"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
    Sheet,
    SheetContent,
    SheetClose,
    SheetDescription,
    SheetHeader,
    SheetTitle,
} from "@/components/ui/sheet"
import { ScrollArea } from "@/components/ui/scroll-area"

export type LaborQueueKind = "approval" | "swap" | "leave"

export interface LaborQueueItem {
    id: string
    kind: LaborQueueKind
    /** Qué se está pidiendo: título de la aprobación, motivo, tipo de permiso. */
    label: string
    /** Contexto opcional: descripción, notas. */
    detail: string | null
    employeeName: string | null
    /** ISO string: se serializa en el servidor y se formatea en el cliente. */
    createdAt: string
}

export interface LaborQueueCounts {
    approvals: number
    swaps: number
    leaves: number
    incidents: number
}

interface LaborQuickActionDrawerProps {
    counts: LaborQueueCounts
    items: {
        approvals: LaborQueueItem[]
        swaps: LaborQueueItem[]
        leaves: LaborQueueItem[]
    }
}

type TabKey = "approvals" | "swaps" | "leaves"

const TABS: { key: TabKey; label: string; href: string; emptyHint: string }[] = [
    {
        key: "approvals",
        label: "Aprobaciones",
        href: "/dashboard/labor/approvals",
        emptyHint: "No hay aprobaciones pendientes. Los retardos, overtime y ajustes que requieran firma aparecerán aquí.",
    },
    {
        key: "swaps",
        label: "Intercambios",
        href: "/dashboard/labor/shift-changes",
        emptyHint: "Nadie ha pedido cambiar turno. Cuando un colaborador proponga un cambio, llegará aquí.",
    },
    {
        key: "leaves",
        label: "Permisos",
        href: "/dashboard/labor/leave",
        emptyHint: "Sin solicitudes de permiso pendientes.",
    },
]

function relativeAge(iso: string) {
    try {
        return `hace ${formatDistanceToNowStrict(parseISO(iso), { locale: es })}`
    } catch {
        return ""
    }
}

function decide(kind: LaborQueueKind, id: string, approve: boolean): Promise<Response> {
    if (kind === "swap") {
        return fetch("/api/shift-change-requests", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                id,
                action: "manager_decision",
                approved: approve,
                rejectionReason: approve ? undefined : "Rechazado desde el panel operativo",
            }),
        })
    }
    if (kind === "leave") {
        return fetch(
            `/api/leave/requests?id=${encodeURIComponent(id)}&action=${approve ? "approve" : "reject"}`,
            {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(approve ? {} : { rejectionReason: "Rechazado desde el panel operativo" }),
            }
        )
    }
    return fetch(`/api/approvals?id=${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            status: approve ? "APPROVED" : "REJECTED",
            ...(approve ? {} : { rejectionReason: "Rechazado desde el panel operativo" }),
        }),
    })
}

export function LaborQuickActionDrawer({ counts, items }: LaborQuickActionDrawerProps) {
    const router = useRouter()
    const triggerRef = React.useRef<HTMLButtonElement>(null)
    const filtersRef = React.useRef<HTMLDivElement>(null)
    const inFlight = React.useRef(new Set<string>())
    const [open, setOpen] = React.useState(false)
    const [tab, setTab] = React.useState<TabKey>("approvals")
    const [busy, setBusy] = React.useState<Record<string, boolean>>({})
    const [resolved, setResolved] = React.useState<Record<string, boolean>>({})

    const remainingCounts = {
        approvals: Math.max(0, counts.approvals - items.approvals.filter(item => resolved[item.id]).length),
        swaps: Math.max(0, counts.swaps - items.swaps.filter(item => resolved[item.id]).length),
        leaves: Math.max(0, counts.leaves - items.leaves.filter(item => resolved[item.id]).length),
    }
    const total = remainingCounts.approvals + remainingCounts.swaps + remainingCounts.leaves

    // Alt+A era un atajo escrito a ciegas: sin comprobación de foco se disparaba
    // mientras el usuario escribía, y con Cmd/Ctrl+A además pisaba "seleccionar
    // todo" del sistema. Ahora es solo Alt+A y se rinde ante un campo de texto.
    React.useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (!event.altKey || event.metaKey || event.ctrlKey) return
            if (event.key.toLowerCase() !== "a") return
            const el = document.activeElement as HTMLElement | null
            if (el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable)) return
            event.preventDefault()
            setOpen((prev) => !prev)
        }
        window.addEventListener("keydown", onKeyDown)
        return () => window.removeEventListener("keydown", onKeyDown)
    }, [])

    const handleDecision = async (item: LaborQueueItem, approve: boolean) => {
        if (inFlight.current.has(item.id)) return
        inFlight.current.add(item.id)
        setBusy((prev) => ({ ...prev, [item.id]: true }))
        try {
            const response = await decide(item.kind, item.id, approve)
            if (!response.ok) {
                const payload = await response.json().catch(() => null)
                throw new Error(typeof payload?.error === "string" ? payload.error : payload?.error?.message || "No se pudo registrar la decisión")
            }
            if (document.activeElement?.closest("[data-queue-item]")?.getAttribute("data-queue-item") === item.id) {
                filtersRef.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus()
            }
            setResolved((prev) => ({ ...prev, [item.id]: true }))
            toast.success(approve ? "Aprobado" : "Rechazado", {
                description: item.employeeName ? item.label + " · " + item.employeeName : item.label,
            })
            router.refresh()
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "No se pudo registrar la decisión")
        } finally {
            inFlight.current.delete(item.id)
            setBusy((prev) => {
                const next = { ...prev }
                delete next[item.id]
                return next
            })
        }
    }

    const activeTab = TABS.find((t) => t.key === tab)!
    const rows = items[tab].filter((item) => !resolved[item.id])
    const remaining = remainingCounts[tab]
    const hidden = Math.max(0, remaining - rows.length)

    return (
        <>
            <Button
                ref={triggerRef}
                variant="outline"
                onClick={() => setOpen(true)}
                className="min-h-11 gap-2"
                aria-haspopup="dialog"
                aria-expanded={open}
            >
                <span className="relative flex h-2 w-2">
                    {total > 0 && (
                        <span className="absolute inline-flex h-full w-full rounded-full bg-destructive/40" aria-hidden />
                    )}
                    <span
                        className={cn(
                            "relative inline-flex h-2 w-2 rounded-full",
                            total > 0 ? "bg-destructive" : "bg-muted-foreground/40"
                        )}
                        aria-hidden
                    />
                </span>
                Acciones rápidas
                {total > 0 && (
                    <Badge variant="secondary" className="ml-1 tabular-nums">
                        {total}
                    </Badge>
                )}
                <span className="sr-only">
                    {total > 0
                        ? `${total} pendientes: ${remainingCounts.approvals} aprobaciones, ${remainingCounts.swaps} intercambios, ${remainingCounts.leaves} permisos`
                        : "Sin pendientes"}
                </span>
            </Button>

            <Sheet open={open} onOpenChange={setOpen}>
                <SheetContent side="right" showCloseButton={false} onCloseAutoFocus={event => { event.preventDefault(); triggerRef.current?.focus() }} className="w-full sm:max-w-md flex flex-col p-0">
                    <SheetClose asChild>
                        <Button type="button" variant="ghost" size="icon" className="absolute right-2 top-2 size-11" aria-label="Cerrar pendientes">
                            <X aria-hidden />
                        </Button>
                    </SheetClose>
                    <SheetHeader className="p-5 pr-16 pb-3 border-b border-border">
                        <SheetTitle>Pendientes de hoy</SheetTitle>
                        <SheetDescription>
                            {total > 0
                                ? `${total} ${total === 1 ? "solicitud espera" : "solicitudes esperan"} tu decisión.`
                                : "Nada pendiente. Buen momento para revisar el cumplimiento de la semana."}
                        </SheetDescription>
                    </SheetHeader>

                    <div ref={filtersRef} className="flex gap-1 p-3 border-b border-border" role="group" aria-label="Filtrar pendientes">
                        {TABS.map((t) => {
                            const count = remainingCounts[t.key]
                            const selected = tab === t.key
                            return (
                                <button
                                    key={t.key}
                                    type="button"
                                    onClick={() => setTab(t.key)}
                                    aria-pressed={selected}
                                    className={cn(
                                        "min-w-0 flex-1 min-h-11 rounded-md px-2 text-xs font-medium transition-colors",
                                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                        selected
                                            ? "bg-foreground text-background"
                                            : "text-muted-foreground hover:bg-muted hover:text-foreground"
                                    )}
                                >
                                    {t.label}
                                    <span className="ml-1 tabular-nums opacity-70">{count}</span>
                                </button>
                            )
                        })}
                    </div>

                    <ScrollArea className="min-h-0 flex-1">
                        {rows.length === 0 ? (
                            <div className="p-6 text-center">
                                <p className="text-sm text-muted-foreground">{activeTab.emptyHint}</p>
                            </div>
                        ) : (
                            <ul className="divide-y divide-border">
                                {rows.map((item) => {
                                    const isBusy = busy[item.id]
                                    return (
                                        <li key={item.id} data-queue-item={item.id} className="p-4">
                                            <div className="flex items-start justify-between gap-3">
                                                <div className="min-w-0">
                                                    <p className="text-sm font-medium text-foreground line-clamp-2">
                                                        {item.label}
                                                    </p>
                                                    <p className="mt-0.5 text-xs text-muted-foreground truncate">
                                                        {item.employeeName ?? "Colaborador sin asignar"}
                                                    </p>
                                                    {item.detail && (
                                                        <p className="mt-1 text-xs text-muted-foreground line-clamp-2">
                                                            {item.detail}
                                                        </p>
                                                    )}
                                                    <p className="mt-1.5 flex items-center gap-1 text-xs text-muted-foreground">
                                                        <Clock className="h-3 w-3" aria-hidden />
                                                        <span>{relativeAge(item.createdAt)}</span>
                                                    </p>
                                                </div>
                                            </div>
                                            <div className="mt-3 flex gap-2">
                                                <Button
                                                    size="sm"
                                                    className="min-h-11 flex-1 gap-1"
                                                    disabled={isBusy}
                                                    onClick={() => handleDecision(item, true)}
                                                >
                                                    {isBusy ? (
                                                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                                                    ) : (
                                                        <Check className="h-3.5 w-3.5" aria-hidden />
                                                    )}
                                                    Aprobar
                                                    <span className="sr-only"> {item.label}</span>
                                                </Button>
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    className="min-h-11 flex-1 gap-1"
                                                    disabled={isBusy}
                                                    onClick={() => handleDecision(item, false)}
                                                >
                                                    <X className="h-3.5 w-3.5" aria-hidden />
                                                    Rechazar
                                                    <span className="sr-only"> {item.label}</span>
                                                </Button>
                                            </div>
                                        </li>
                                    )
                                })}
                            </ul>
                        )}
                        {hidden > 0 && (
                            <div className="px-4 pb-4">
                                <Button variant="ghost" size="sm" className="min-h-11 w-full" asChild>
                                    <Link href={activeTab.href}>
                                        Ver {hidden} más en {activeTab.label.toLowerCase()}
                                    </Link>
                                </Button>
                            </div>
                        )}
                    </ScrollArea>

                    <div className="border-t border-border p-3">
                        <Button variant="outline" size="sm" className="min-h-11 w-full gap-2" asChild>
                            <Link href="/dashboard/labor/approvals">
                                <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden />
                                Abrir bandeja completa
                            </Link>
                        </Button>
                    </div>
                </SheetContent>
            </Sheet>
        </>
    )
}

export function LaborQuickActionHint({ incidents }: { incidents: number }) {
    if (incidents <= 0) return null
    return (
        <Link
            href="/dashboard/labor/violations"
            className="inline-flex items-center gap-1.5 rounded-md border border-warning/30 bg-warning/10 px-2.5 py-1 text-xs font-medium text-warning-text transition-colors hover:bg-warning/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
            {incidents} incidencia{incidents === 1 ? "" : "s"} de cumplimiento
        </Link>
    )
}
