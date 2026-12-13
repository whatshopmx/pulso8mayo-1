"use client";

import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { formatCents } from "@/lib/utils";
import {
  computeCashVariance,
  cashVarianceToneClass,
  computeTpvVariance,
  tpvVarianceNote,
} from "@/lib/sales/cash-variance";
import { computeCutPaymentBreakdown } from "@/lib/sales/cut-payment-breakdown";
import { Loader2, Upload, Plus, AlertTriangle, CheckCircle2 } from "lucide-react";
import { DateInput } from "@/components/ui/date-input";

/**
 * Pesos escritos por el usuario → centavos. Devuelve `null` si el campo está
 * vacío o no es un número usable.
 */
function pesosToCents(raw: string): number | null {
  if (raw.trim() === "") return null;
  const parsed = parseFloat(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.round(parsed * 100);
}

interface SalesCutUploadProps {
  branches: { id: string; name: string }[];
  onSuccess?: () => void;
  onUploadSuccess?: () => void;
}

export function SalesCutUpload({ branches, onSuccess, onUploadSuccess }: SalesCutUploadProps) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [isManual, setIsManual] = useState(false);
  const [loading, setLoading] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [branchId, setBranchId] = useState<string>("");
  const [shift, setShift] = useState<"MATUTINO" | "VESPERTINO" | "COMPLETO">("MATUTINO");
  const [businessDate, setBusinessDate] = useState<string>(
    new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" })
  );

  // Manual form fields
  const [totalSales, setTotalSales] = useState<string>("");
  const [cashSales, setCashSales] = useState<string>("");
  const [cardSales, setCardSales] = useState<string>("");
  const [otherPayments, setOtherPayments] = useState<string>("");
  const [cashCounted, setCashCounted] = useState<string>("");
  // Fase 4: conciliación de terminal. Se capturan aquí porque el corte es el
  // único lugar donde ya está la venta con tarjeta contra la que comparan.
  const [tpvDeposit, setTpvDeposit] = useState<string>("");
  const [commission, setCommission] = useState<string>("");
  const [ticketCount, setTicketCount] = useState<string>("");

  // Fase 2 — plataformas activas del grupo. Se cargan del catálogo de canales
  // (Modelo Operativo → Canales de venta) para capturar el desglose por
  // plataforma en el corte manual, en vez de colapsarlo dentro de "Otros".
  const [aggregators, setAggregators] = useState<Array<{ key: string; label: string }>>([]);
  const [aggregatorAmounts, setAggregatorAmounts] = useState<Record<string, string>>({});

  const resetForm = () => {
    setFile(null);
    setBranchId(branches[0]?.id || "");
    setShift("MATUTINO");
    setBusinessDate(new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" }));
    setTotalSales("");
    setCashSales("");
    setCardSales("");
    setOtherPayments("");
    setCashCounted("");
    setTpvDeposit("");
    setCommission("");
    setTicketCount("");
    setAggregatorAmounts({});
  };

  // Las plataformas son una comodidad de captura, no una puerta: si el catálogo
  // no carga, el corte se sigue pudiendo registrar con "Otros".
  useEffect(() => {
    let cancelado = false;
    (async () => {
      try {
        const res = await fetch("/api/company/sales-channels");
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.success) return;
        const activos = (json.data?.channels ?? [])
          .filter((c: { kind?: string; active?: boolean }) => c.kind === "AGGREGATOR" && c.active)
          .map((c: { key: string; label: string }) => ({ key: c.key, label: c.label }));
        if (!cancelado) setAggregators(activos);
      } catch {
        // Sin catálogo: sólo se pierde el desglose, no la captura.
      }
    })();
    return () => {
      cancelado = true;
    };
  }, []);

  // --- Comprobaciones en vivo -------------------------------------------------
  // El único momento en que un error de conteo se puede corregir es mientras el
  // efectivo sigue sobre el mostrador, así que ambas cuentas se resuelven aquí y
  // no en un toast después de guardar.
  const totalCents = pesosToCents(totalSales);
  const cashCents = pesosToCents(cashSales);
  const cardCents = pesosToCents(cardSales);
  const otherBaseCents = pesosToCents(otherPayments);
  const countedCents = pesosToCents(cashCounted);
  const tpvDepositCents = pesosToCents(tpvDeposit);
  const commissionCents = pesosToCents(commission);

  // Cuadre de formas de pago, con el desglose por plataforma activa.
  const aggregatorCentsPorCanal: Record<string, number | null> = {};
  for (const a of aggregators) {
    aggregatorCentsPorCanal[a.key] = pesosToCents(aggregatorAmounts[a.key] ?? "");
  }
  const {
    aggregatorSales,
    otherTotalCents,
    paymentsSumCents: paymentsSum,
    anyEntered: anyPaymentEntered,
  } = computeCutPaymentBreakdown({
    cashCents,
    cardCents,
    otherBaseCents,
    aggregatorCents: aggregatorCentsPorCanal,
  });
  // Mismo margen que aplica el servidor (app/api/sales/cuts/route.ts): ±2%.
  const paymentsGap = totalCents !== null && anyPaymentEntered ? paymentsSum - totalCents : null;
  const paymentsOutOfTolerance =
    totalCents !== null && paymentsGap !== null
      ? Math.abs(paymentsGap) > Math.round(totalCents * 0.02)
      : false;

  const arqueo = computeCashVariance({ cashSales: cashCents, cashCountedCents: countedCents });
  // El servidor rechaza un corte con efectivo declarado y sin arqueo; avisarlo
  // aquí evita que el 400 llegue después de escribir todo el formulario.
  const arqueoMissing = cashCents !== null && cashCents > 0 && countedCents === null;

  // Conciliación de terminal, en vivo y separada del arqueo de efectivo.
  const tpv = computeTpvVariance({
    cardSales: cardCents,
    tpvDepositCents,
    commissionCents,
  });
  // El servidor rechaza un depósito sin venta con tarjeta; avisarlo aquí evita
  // que el 400 llegue después de escribir todo el formulario.
  const tpvSinTarjeta = tpvDepositCents !== null && (cardCents === null || cardCents === 0);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      setFile(e.target.files[0]);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!branchId) {
      toast({ title: "Error", description: "Selecciona una sucursal", variant: "destructive" });
      return;
    }
    if (!businessDate) {
      toast({ title: "Error", description: "Selecciona una fecha operativa", variant: "destructive" });
      return;
    }

    setLoading(true);

    try {
      if (isManual) {
        // Manual entry (POST to /api/sales/cuts)
        if (totalCents === null || totalCents <= 0) {
          toast({ title: "Error", description: "La venta total debe ser mayor a 0", variant: "destructive" });
          setLoading(false);
          return;
        }

        if (arqueoMissing) {
          toast({
            title: "Falta el arqueo",
            description: "Captura el efectivo contado en caja cuando declaras ventas en efectivo.",
            variant: "destructive",
          });
          setLoading(false);
          return;
        }

        if (tpvSinTarjeta) {
          toast({
            title: "Falta la venta con tarjeta",
            description:
              "Capturaste el depósito de la terminal pero no la venta con tarjeta. Sin ella no hay conciliación que hacer.",
            variant: "destructive",
          });
          setLoading(false);
          return;
        }

        const ticketsVal = ticketCount ? parseInt(ticketCount, 10) : null;

        const body = {
          branchId,
          businessDate,
          shift,
          channel: "TOTAL",
          totalSales: totalCents, // in cents
          cashSales: cashCents,
          cardSales: cardCents,
          otherPayments: otherTotalCents,
          aggregatorSales: Object.keys(aggregatorSales).length > 0 ? aggregatorSales : null,
          cashCountedCents: countedCents,
          tpvDepositCents,
          commissionCents,
          ticketCount: ticketsVal && !isNaN(ticketsVal) ? ticketsVal : null,
        };

        const res = await fetch("/api/sales/cuts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });

        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error?.message || data.error || "Error al guardar el corte");
        }

        toast({
          title: data.data.status === "PENDING_REVIEW" ? "Corte guardado con observaciones" : "Corte guardado exitosamente",
          description: data.data.status === "PENDING_REVIEW" 
            ? `Corte guardado pero con observaciones: ${data.data.validationNotes}`
            : "El corte manual ha sido registrado exitosamente.",
        });

        if (onSuccess) onSuccess();
        if (onUploadSuccess) onUploadSuccess();
        setOpen(false);
      } else {
        // File upload (POST to /api/sales/cuts/upload)
        if (!file) {
          toast({ title: "Error", description: "Selecciona un archivo (.xlsx o .csv)", variant: "destructive" });
          setLoading(false);
          return;
        }

        const formData = new FormData();
        formData.append("file", file);
        formData.append("branchId", branchId);
        formData.append("shift", shift);
        if (businessDate) {
          formData.append("businessDate", businessDate);
        }

        const res = await fetch("/api/sales/cuts/upload", {
          method: "POST",
          body: formData,
        });

        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error?.message || data.error || "Error al procesar el archivo");
        }

        toast({
          title: data.data.status === "PENDING_REVIEW" ? "Corte cargado con observaciones" : "Corte cargado exitosamente",
          description: data.data.status === "PENDING_REVIEW" 
            ? `El corte fue cargado pero quedó PENDIENTE DE REVISIÓN: ${data.data.validationNotes || ""}`
            : `Corte procesado con éxito. Canales ingestados: ${data.data.cuts?.map((c: { channel: string }) => c.channel).join(", ")}`,
        });

        if (onSuccess) onSuccess();
        if (onUploadSuccess) onUploadSuccess();
        setOpen(false);
      }
    } catch (err: unknown) {
      console.error(err);
      const errorMessage = err instanceof Error ? err.message : "Error al cargar el corte de ventas";
      toast({
        title: "Error de Ingesta",
        description: errorMessage,
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (v) resetForm(); }}>
      <DialogTrigger asChild>
        <Button className="flex items-center gap-2">
          <Plus className="h-4 w-4" />
          Registrar Corte de Ventas
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>Registrar Corte de Caja</DialogTitle>
          <DialogDescription>
            Carga el reporte de tu POS (.xlsx o .csv) o ingresa los totales manualmente.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="flex gap-2 p-1 bg-muted rounded-md mb-2">
            <Button
              type="button"
              variant={!isManual ? "secondary" : "ghost"}
              className="flex-1 text-sm py-1 h-8"
              onClick={() => setIsManual(false)}
            >
              Carga de Archivo POS
            </Button>
            <Button
              type="button"
              variant={isManual ? "secondary" : "ghost"}
              className="flex-1 text-sm py-1 h-8"
              onClick={() => setIsManual(true)}
            >
              Registro Manual
            </Button>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1">
              <Label htmlFor="branch">Sucursal</Label>
              <Select value={branchId} onValueChange={setBranchId}>
                <SelectTrigger id="branch">
                  <SelectValue placeholder="Selecciona..." />
                </SelectTrigger>
                <SelectContent>
                  {branches.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="shift">Turno</Label>
              <Select value={shift} onValueChange={(v) => setShift(v as "MATUTINO" | "VESPERTINO" | "COMPLETO")}>
                <SelectTrigger id="shift">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="MATUTINO">Matutino</SelectItem>
                  <SelectItem value="VESPERTINO">Vespertino</SelectItem>
                  <SelectItem value="COMPLETO">Completo</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="date">Fecha Operativa</Label>
            <DateInput
              id="date"
              value={businessDate}
              onChange={(e) => setBusinessDate(e.target.value)}
            />
          </div>

          {!isManual ? (
            <div className="space-y-2 border-2 border-dashed border-muted rounded-lg p-6 flex flex-col items-center justify-center text-center cursor-pointer hover:border-primary/50 transition">
              <input
                type="file"
                accept=".xlsx,.xls,.xlsm,.csv,.txt"
                id="file-input"
                className="hidden"
                onChange={handleFileChange}
              />
              <label htmlFor="file-input" className="w-full h-full flex flex-col items-center justify-center cursor-pointer space-y-2">
                <Upload className="h-8 w-8 text-muted-foreground" />
                <span className="text-sm font-medium">
                  {file ? file.name : "Selecciona o arrastra el reporte del POS"}
                </span>
                <span className="text-xs text-muted-foreground">
                  Formatos soportados: Excel (.xlsx, .xlsm) y CSV
                </span>
              </label>
            </div>
          ) : (
            <div className="space-y-3 p-3 bg-muted/40 rounded-lg border">
              <div className="space-y-1">
                <Label htmlFor="totalSales">Venta Total (MXN)*</Label>
                <Input
                  type="number"
                  step="0.01"
                  id="totalSales"
                  placeholder="0.00"
                  value={totalSales}
                  onChange={(e) => setTotalSales(e.target.value)}
                  required
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1">
                  <Label htmlFor="cashSales" className="text-xs">Efectivo (MXN)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    id="cashSales"
                    placeholder="0.00"
                    value={cashSales}
                    onChange={(e) => setCashSales(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="cardSales" className="text-xs">Tarjeta (MXN)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    id="cardSales"
                    placeholder="0.00"
                    value={cardSales}
                    onChange={(e) => setCardSales(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="otherPayments" className="text-xs">Otros (vales, transf.)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    id="otherPayments"
                    placeholder="0.00"
                    value={otherPayments}
                    onChange={(e) => setOtherPayments(e.target.value)}
                  />
                </div>
              </div>

              {/* Fase 2 — desglose por plataforma. Sólo las activas del catálogo de
                  canales: lo que el POS liquida aparte se captura aquí. */}
              {aggregators.length > 0 && (
                <div className="space-y-2 pt-1 border-t">
                  <Label className="text-xs">Ventas por plataforma (MXN)</Label>
                  <p className="text-xs text-muted-foreground">
                    Sólo las plataformas activas del grupo (Modelo Operativo → Canales de venta).
                    Se suman a &quot;Otros&quot; en el cuadre.
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {aggregators.map((a) => (
                      <div key={a.key} className="space-y-1">
                        <Label htmlFor={`agg-${a.key}`} className="text-xs">
                          {a.label}
                        </Label>
                        <Input
                          type="number"
                          step="0.01"
                          min="0"
                          id={`agg-${a.key}`}
                          placeholder="0.00"
                          value={aggregatorAmounts[a.key] ?? ""}
                          onChange={(e) =>
                            setAggregatorAmounts((prev) => ({ ...prev, [a.key]: e.target.value }))
                          }
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Cuadre de formas de pago contra el total, en vivo. */}
              {paymentsGap !== null && (
                <p
                  className={`flex items-start gap-1.5 text-xs ${
                    paymentsOutOfTolerance ? "text-destructive" : "text-muted-foreground"
                  }`}
                >
                  {paymentsOutOfTolerance ? (
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-px text-success" />
                  )}
                  <span>
                    Formas de pago:{" "}
                    <span className="font-semibold tabular-nums">{formatCents(paymentsSum)}</span> vs.
                    total <span className="font-semibold tabular-nums">{formatCents(totalCents ?? 0)}</span>
                    {paymentsGap !== 0 && (
                      <>
                        {" "}·{" "}
                        <span className="font-semibold tabular-nums">
                          {paymentsGap > 0 ? "+" : ""}
                          {formatCents(paymentsGap)}
                        </span>
                      </>
                    )}
                    {paymentsOutOfTolerance && " — revisa las cifras antes de guardar."}
                  </span>
                </p>
              )}

              {/* Arqueo: sin este campo la columna Diferencia de la tabla y la alerta
                  de cortes descuadrados nunca podían dispararse desde el dashboard. */}
              <div className="space-y-1 pt-1 border-t">
                <Label htmlFor="cashCounted">Efectivo contado en caja (MXN)</Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  id="cashCounted"
                  placeholder="0.00"
                  value={cashCounted}
                  onChange={(e) => setCashCounted(e.target.value)}
                  aria-describedby="cashCounted-help"
                />
                <p id="cashCounted-help" className="text-xs text-muted-foreground">
                  El dinero que realmente hay en la caja al cerrar. Se compara contra el efectivo
                  declarado arriba.
                </p>
                {arqueoMissing && (
                  <p className="flex items-start gap-1.5 text-xs text-destructive">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />
                    Declaraste ventas en efectivo: cuenta la caja antes de guardar.
                  </p>
                )}
                {arqueo && (
                  <p className={`text-xs font-semibold ${cashVarianceToneClass(arqueo.direction)}`}>
                    {arqueo.direction === "cuadrado"
                      ? "Caja cuadrada: el conteo coincide con el efectivo declarado."
                      : `${arqueo.direction === "faltante" ? "Faltan" : "Sobran"} ${formatCents(
                          Math.abs(arqueo.varianceCents)
                        )} respecto al efectivo declarado.`}
                  </p>
                )}
              </div>

              {/* Conciliación de terminal (Fase 4). Va aparte del arqueo de
                  efectivo a propósito: mezclar las dos diferencias deja que un
                  faltante de caja se esconda tras una comisión bancaria. */}
              <div className="space-y-1 pt-1 border-t">
                <Label className="text-sm">Conciliación de terminal (opcional)</Label>
                <p className="text-xs text-muted-foreground">
                  Las terminales liquidan con 1 o 2 días de rezago. Deja estos campos vacíos hoy y
                  captúralos cuando llegue el depósito: vacío significa &quot;sin conciliar&quot;, no cero.
                </p>
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div className="space-y-1">
                    <Label htmlFor="tpvDeposit" className="text-xs">
                      Depósito de terminal (MXN)
                    </Label>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      id="tpvDeposit"
                      placeholder="0.00"
                      value={tpvDeposit}
                      onChange={(e) => setTpvDeposit(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="commission" className="text-xs">
                      Comisión cobrada (MXN)
                    </Label>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      id="commission"
                      placeholder="0.00"
                      value={commission}
                      onChange={(e) => setCommission(e.target.value)}
                    />
                  </div>
                </div>
                {tpvSinTarjeta && (
                  <p className="flex items-start gap-1.5 text-xs text-destructive">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />
                    Captura la venta con tarjeta: sin ella el depósito no tiene contra qué conciliarse.
                  </p>
                )}
                {tpv && (
                  <p
                    className={`text-xs ${
                      tpv.direction === "cuadrado" ? "text-success" : "text-warning-text"
                    }`}
                  >
                    <span className="font-semibold">
                      {tpv.direction === "cuadrado"
                        ? "Terminal conciliada."
                        : `${tpv.direction === "faltante" ? "Faltan" : "Sobran"} ${formatCents(
                            Math.abs(tpv.varianceCents)
                          )} respecto a la venta con tarjeta.`}
                    </span>{" "}
                    <span className="font-normal">{tpvVarianceNote(tpv)}</span>
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <Label htmlFor="ticketCount">Número de Tickets</Label>
                <Input
                  type="number"
                  id="ticketCount"
                  placeholder="Ej. 120"
                  value={ticketCount}
                  onChange={(e) => setTicketCount(e.target.value)}
                />
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={loading}>
              Cancelar
            </Button>
            <Button type="submit" disabled={loading}>
              {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {!isManual ? "Subir y Procesar" : "Registrar"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
