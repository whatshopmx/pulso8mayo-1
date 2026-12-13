"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight, CheckCircle2, AlertCircle, Camera, FileText, Calendar, Hash, ListChecks, Loader2, Package, MapPin, Mic, Video } from "lucide-react";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Separator } from "@/components/ui/separator";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AIVerificationStatus, AIVerificationStatusProps } from "@/components/workflow/ai-verification-status";
import { WorkflowStep } from "@/lib/types/workflow";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { CameraCapture } from "@/components/shared/camera-capture";
import { usePhotoUpload } from "@/components/shared/use-photo-upload";
import { StockCountGrid, type StockCountGridHandle } from "@/components/inventory/stock-count-grid";
import { normalizeStockCount, type StockCountRow } from "@/lib/workflows/stock-count-grid";
import { PosUploadStep, isPosUploadStep } from "@/components/workflow/pos-upload-step";
import { DateInput } from "@/components/ui/date-input";

function StockCountConfirmSummary({ steps, onConfirm, value, blindCount }: { steps: WorkflowStepData[]; onConfirm: (val: string) => void; value: string; blindCount?: boolean }) {
  const countSteps = steps.filter(s => s.stepId.startsWith("count-") && s.value);

  const rows = countSteps.map(s => {
    let systemQty = 0;
    let physicalQty = 0;
    const itemName = s.stepId.replace("count-", "");
    try {
      const parsed = typeof s.value === 'string' ? JSON.parse(s.value as string) : s.value;
      systemQty = (parsed as any).systemQuantity || 0;
      physicalQty = (parsed as any).inputValue ? parseFloat(String((parsed as any).inputValue)) : 0;
    } catch {
      physicalQty = parseFloat(String(s.value)) || 0;
    }
    // parseFloat, no parseInt: el resumen debe mostrar los 2.5 kg que se
    // guardan, no 2 (cf. StockCountService.completeStockCount).
    if (!Number.isFinite(physicalQty)) physicalQty = 0;
    const variance = Math.round((physicalQty - systemQty) * 10000) / 10000;
    const variancePercent = systemQty > 0 ? Math.abs(variance) / systemQty * 100 : (physicalQty > 0 ? 100 : 0);
    const isAlert = variancePercent > 10;

    return { stepId: s.stepId, itemName, systemQty, physicalQty, variance, variancePercent: Math.round(variancePercent), isAlert };
  });

  return (
    <div className="space-y-4">
      <div className="rounded-lg border overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-muted/40">
            <tr>
              <th className="text-left p-2.5 font-semibold text-foreground">Producto</th>
              {!blindCount && <th className="text-right p-2.5 font-semibold text-foreground">Sistema</th>}
              <th className="text-right p-2.5 font-semibold text-foreground">Físico</th>
              {!blindCount && <th className="text-right p-2.5 font-semibold text-foreground">Diferencia</th>}
              {!blindCount && <th className="text-center p-2.5 font-semibold text-foreground">Estado</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map(row => (
              <tr key={row.stepId} className={!blindCount && row.isAlert ? 'bg-destructive/10' : 'hover:bg-muted/20'}>
                <td className="p-2.5 font-medium">{row.itemName}</td>
                {!blindCount && <td className="text-right p-2.5 font-mono">{row.systemQty}</td>}
                <td className="text-right p-2.5 font-mono font-medium">{row.physicalQty}</td>
                {!blindCount && (
                  <td className={`text-right p-2.5 font-mono font-semibold ${row.variance > 0 ? 'text-success' : row.variance < 0 ? 'text-destructive' : 'text-muted-foreground'}`}>
                    {row.variance > 0 ? '+' : ''}{row.variance}
                  </td>
                )}
                {!blindCount && (
                  <td className="text-center p-2.5">
                    {row.isAlert ? (
                      <Badge variant="destructive" className="text-xs gap-1">
                        <AlertCircle className="h-3 w-3" /> {row.variancePercent}%
                      </Badge>
                    ) : row.variance === 0 ? (
                      <Badge variant="success" className="text-xs">
                        OK
                      </Badge>
                    ) : (
                      <Badge variant="secondary" className="text-xs font-mono">
                        {row.variancePercent}%
                      </Badge>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {!blindCount && rows.some(r => r.isAlert) && (
        <div className="bg-destructive/10 border border-destructive/20 p-3 rounded-lg flex items-center gap-2 text-destructive text-xs font-medium">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>Se detectaron varianzas mayores al 10%. Revisa antes de confirmar.</span>
        </div>
      )}

      <div className="space-y-2 pt-2">
        <Label>Confirmación</Label>
        <div className="grid gap-2">
          <div
            className={`flex items-center space-x-2 rounded-lg border p-3 cursor-pointer hover:bg-muted/50 transition-colors ${value === 'yes' ? 'border-primary bg-primary/5' : ''}`}
            onClick={() => onConfirm('yes')}
          >
            <div className={`h-4 w-4 rounded-full border-2 flex items-center justify-center ${value === 'yes' ? 'border-primary' : 'border-muted-foreground'}`}>
              {value === 'yes' && <div className="h-2 w-2 rounded-full bg-primary" />}
            </div>
            <span className="font-medium">Sí, confirmar y generar ajustes</span>
          </div>
          <div
            className={`flex items-center space-x-2 rounded-lg border p-3 cursor-pointer hover:bg-muted/50 transition-colors ${value === 'no' ? 'border-primary bg-primary/5' : ''}`}
            onClick={() => onConfirm('no')}
          >
            <div className={`h-4 w-4 rounded-full border-2 flex items-center justify-center ${value === 'no' ? 'border-primary' : 'border-muted-foreground'}`}>
              {value === 'no' && <div className="h-2 w-2 rounded-full bg-primary" />}
            </div>
            <span>No, revisar conteo</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export interface WorkflowStepData {
    id: string;
    stepId: string;
    status: string;
    value: unknown;
    aiAnalysis: AIVerificationStatusProps | null;
    evidenceUrl: string | null;
    comment: string | null;
    completedAt: Date | null;
}

export interface WorkflowExecutionData {
  id: string;
  branchId?: string;
  workflowTemplateId: string;
  status: string;
  currentStepId: string | null;
  score: number | null;
  completionEffectsStatus?: "pending" | "processing" | "completed" | "failed" | null;
  canRetryCompletionEffects?: boolean;
  template: {
    name: string;
    description: string | null;
    steps: WorkflowStep[];
  };
  steps: WorkflowStepData[];
  blindCount?: boolean;
}

export interface WorkflowExecutorProps {
  execution: WorkflowExecutionData;
  onStepComplete?: (stepId: string, data: Record<string, unknown>) => void | Promise<void>;
  onComplete?: () => void;
  onRetryEffects?: () => Promise<void>;
  className?: string;
}

export function WorkflowExecutor({
  execution,
  onStepComplete,
  onComplete,
  onRetryEffects,
  className
}: WorkflowExecutorProps) {
   const [currentStepIndex, setCurrentStepIndex] = React.useState(() => {
     const index = execution.template.steps.findIndex(step => !execution.steps.some(saved => saved.stepId === step.id && ['COMPLETED', 'SKIPPED'].includes(saved.status)));
     return Math.max(index, 0);
   });
   const countGridRef = React.useRef<StockCountGridHandle>(null);
   const [completedCounts, setCompletedCounts] = React.useState<string[]>([]);
  const [stepData, setStepData] = React.useState<Record<string, any>>({});
  const [posReferences, setPosReferences] = React.useState<Record<string, string>>({});
  const [posPending, setPosPending] = React.useState(false);
  const [posStepError, setPosStepError] = React.useState<string | null>(null);
  const submitFlight = React.useRef(false);
  const [evidenceFiles, setEvidenceFiles] = React.useState<File[]>([]);
  const [uploading, setUploading] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [retryingEffects, setRetryingEffects] = React.useState(false);
  const [effectsError, setEffectsError] = React.useState<string | null>(null);
  const [skipping, setSkipping] = React.useState(false);
  const [skipDialogOpen, setSkipDialogOpen] = React.useState(false);
  const [skipJustification, setSkipJustification] = React.useState("");
  const [aiVerification, setAIVerification] = React.useState<AIVerificationStatusProps['status'] | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const [cameraOpen, setCameraOpen] = React.useState(false);
  const { uploadPhotos, uploading: uploadingPhotos } = usePhotoUpload();

  const steps = execution.template.steps;
  const currentStep = steps[currentStepIndex];
  const currentStepInstance = execution.steps.find(s => s.stepId === currentStep?.id);

  const progress = Math.round(
    (execution.steps.filter(s => s.status === 'COMPLETED' || s.status === 'SKIPPED').length / steps.length) * 100
  );

  const handleNext = () => {
    if (currentStepIndex < steps.length - 1) {
      setCurrentStepIndex(currentStepIndex + 1);
      setAIVerification(null);
    }
  };

  const handlePrevious = async () => {
    if (posPending || submitting || skipping) return;
    try { await countGridRef.current?.flush(); } catch { toast.error('Guarda el borrador antes de cambiar de categoría'); return; }
    if (currentStepIndex > 0) {
      setCurrentStepIndex(currentStepIndex - 1);
      setAIVerification(null);
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length > 0) {
      setEvidenceFiles(files);
    }
  };

  const uploadFiles = async (files: File[]): Promise<{ url: string; name: string }[]> => {
    const results = await uploadPhotos(files);
    return results.map((r) => ({ url: r.url, name: r.name }));
  };

  const handleCameraConfirm = async (files: File[]) => {
    try {
      const results = await uploadPhotos(files);
      const newFiles = results.map((r) => {
        return new File([], r.name);
      });
      setEvidenceFiles((prev) => [...(Array.isArray(prev) ? prev : []), ...newFiles]);
    } catch {
      toast.error("Error al subir las fotos");
    }
  };

  const handleExecuteSkip = async (justification?: string) => {
    if (!currentStep || posPending || submitting || skipping) return;

    setSkipping(true);
    try {
      const response = await fetch(`/api/workflows/executions/${execution.id}/steps/${currentStep.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'SKIPPED',
          comment: justification?.trim() || undefined,
        }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        const message = errorData.error || errorData.message || 'No se pudo omitir el paso';
        throw new Error(message);
      }

      const result = await response.json();
      toast.success('Paso omitido exitosamente');
      setSkipDialogOpen(false);
      setSkipJustification('');

      await onStepComplete?.(currentStep.id, result);

      if (currentStepIndex < steps.length - 1) {
        handleNext();
      } else {
        if (!onStepComplete) onComplete?.();
      }
    } catch (error: unknown) {
      toast.error('Error al omitir el paso', {
        description: error instanceof Error ? error.message : 'Error desconocido',
      });
    } finally {
      setSkipping(false);
    }
  };

  const handleSubmitStep = async () => {
    if (!currentStep || !isStepCompleteable() || submitFlight.current || skipping) return;

    submitFlight.current = true;
    setPosStepError(null);
    setSubmitting(true);
    try {
      await countGridRef.current?.flush();
      let evidenceUrl = isPosUploadStep(currentStep)
        ? posReferences[currentStep.id] ?? currentStepInstance?.evidenceUrl ?? null
        : currentStepInstance?.evidenceUrl || null;
      const value = stepData[currentStep.id] ?? currentStepInstance?.value ?? null;

      // Upload files if present
      if (!isPosUploadStep(currentStep) && evidenceFiles.length > 0) {
        setUploading(true);
        const uploads = await uploadFiles(evidenceFiles);
        const urls = uploads.map(u => u.url);
        evidenceUrl = urls.length === 1 ? urls[0] : JSON.stringify(urls);
        setUploading(false);
      }

      // Determine status
      const status = 'COMPLETED';

      // Call API to update step
      const response = await fetch(`/api/workflows/executions/${execution.id}/steps/${currentStep.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          value,
          evidenceUrl,
          status,
        }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        const message = errorData.error || errorData.message || 'Failed to update step';
        throw new Error(message);
      }

      const result = await response.json();

      // Check if AI verification was performed
      if (result.step?.aiAnalysis) {
        setAIVerification({
          status: result.step.aiAnalysis.passed ? 'success' : 'failed',
          confidence: result.step.aiAnalysis.confidence,
          reason: result.step.aiAnalysis.reason,
          provider: result.step.aiAnalysis.provider,
          timestamp: new Date(),
        });
      }

      toast.success('Paso completado exitosamente');
      if (currentStep.type === 'STOCK_COUNT') setCompletedCounts(previous => [...previous, currentStep.id]);

      // Notify parent
      await onStepComplete?.(currentStep.id, result);

      // Check if remediation is required
      if (result.remediationRequired) {
        toast.warning('Se requiere remediación para este paso', {
          description: 'Se ha creado un incidente que debe ser atendido.',
        });
      }

      // Clear files
      setEvidenceFiles([]);

      // Auto-advance to next step or complete
      if (currentStepIndex < steps.length - 1) {
        if (isPosUploadStep(currentStep)) handleNext();
        else setTimeout(() => {
          handleNext();
        }, 1000);
      } else {
        if (!onStepComplete) onComplete?.();
      }
    } catch (error: unknown) {
      if (isPosUploadStep(currentStep)) setPosStepError(error instanceof Error ? error.message : 'No se pudo completar el paso. Vuelve a intentar.');
      toast.error('Error al completar el paso', {
        description: error instanceof Error ? error.message : 'Error desconocido',
      });
    } finally {
      submitFlight.current = false;
      setSubmitting(false);
    }
  };

  const renderStepInput = (step: WorkflowStep) => {
    const stepValue = stepData[step.id] || currentStepInstance?.value;

    if (isPosUploadStep(step)) {
      const saved = stepData[step.id] ?? currentStepInstance?.value;
      return <PosUploadStep key={`${execution.id}:${step.id}`} branchId={execution.branchId} workflowInstanceId={execution.id}
        disabled={submitting || skipping}
        savedValue={typeof saved === 'string' ? saved : saved == null ? undefined : JSON.stringify(saved)}
        savedReference={posReferences[step.id] ?? currentStepInstance?.evidenceUrl ?? undefined}
        onPendingChange={setPosPending}
        onChange={(value, reference) => {
          setStepData(previous => ({ ...previous, [step.id]: value }));
          setPosReferences(previous => ({ ...previous, [step.id]: reference }));
        }} />;
    }

    switch (step.type) {
      case 'STOCK_COUNT': {
        const completed = completedCounts.includes(step.id) || currentStepInstance?.status === 'COMPLETED';
        return <StockCountGrid key={step.id} ref={countGridRef} rows={step.config?.rows as StockCountRow[] || []} value={stepValue}
          blindCount={execution.blindCount} readOnly={completed || submitting}
          onChange={next => setStepData(previous => ({ ...previous, [step.id]: next }))}
          onSave={!completed ? async next => {
            const response = await fetch(`/api/workflows/executions/${execution.id}/steps/${step.id}`, {
              method: 'PATCH', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ value: next, status: 'IN_PROGRESS' }),
            });
            if (!response.ok) throw new Error('No se pudo guardar el borrador');
          } : undefined} />;
      }
      case 'TEXT':
        return (
          <Textarea
            placeholder="Ingresa la información solicitada..."
            value={stepValue || ''}
            onChange={(e) => setStepData({ ...stepData, [step.id]: e.target.value })}
            className="min-h-[100px]"
          />
        );

      case 'NUMBER': {
        let sysQty: number | undefined;
        let unit: string = '';
        if (!execution.blindCount && step.id.startsWith('count-') && currentStepInstance?.value) {
          try {
            const parsed = typeof currentStepInstance.value === 'string' ? JSON.parse(currentStepInstance.value) : currentStepInstance.value;
            sysQty = (parsed as any)?.systemQuantity;
            unit = (parsed as any)?.unit || '';
          } catch {}
        }
        return (
          <div className="space-y-3">
            {sysQty !== undefined && (
              <div className="flex items-center justify-between p-3 rounded-lg bg-muted/40 border">
                <div className="flex items-center gap-2">
                  <Package className="h-4 w-4 text-muted-foreground" />
                  <span className="text-xs text-muted-foreground">Stock en sistema:</span>
                  <span className="text-xs font-semibold font-mono">{sysQty} {unit}</span>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="h-7 text-xs font-mono"
                  onClick={() => setStepData({ ...stepData, [step.id]: String(sysQty) })}
                >
                  Usar {sysQty}
                </Button>
              </div>
            )}
            <Input
              type="number"
              step="any"
              placeholder="0"
              className="text-base font-mono min-h-[44px]"
              value={stepValue || ''}
              onChange={(e) => setStepData({ ...stepData, [step.id]: e.target.value })}
            />
            <div className="flex flex-wrap gap-2 pt-1">
              {[0.5, 1, 5, 10].map((inc) => (
                <Button
                  key={inc}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 px-2.5 text-xs font-mono"
                  onClick={() => {
                    const current = parseFloat(String(stepValue || 0)) || 0;
                    const nextVal = Math.round((current + inc) * 1000) / 1000;
                    setStepData({ ...stepData, [step.id]: String(nextVal) });
                  }}
                >
                  +{inc}
                </Button>
              ))}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 px-2.5 text-xs text-muted-foreground"
                onClick={() => setStepData({ ...stepData, [step.id]: '0' })}
              >
                Poner en 0
              </Button>
            </div>
          </div>
        );
      }

      case 'SELECT':
      if (step.id === 'confirm-count') {
        return <StockCountConfirmSummary steps={execution.steps} onConfirm={(val: string) => setStepData({ ...stepData, [step.id]: val })} value={stepData[step.id] || currentStepInstance?.value || ''} />;
      }
      const options = (step.config?.options || []) as any[];
        return (
          <Select
            value={stepValue || ''}
            onValueChange={(value) => setStepData({ ...stepData, [step.id]: value })}
          >
            <SelectTrigger>
              <SelectValue placeholder="Selecciona una opción..." />
            </SelectTrigger>
            <SelectContent>
              {options.map((option: any) => {
                const optValue = typeof option === 'string' ? option : option.value;
                const optLabel = typeof option === 'string' ? option : option.label;
                return (
                  <SelectItem key={optValue} value={optValue}>
                    {optLabel}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        );

      case 'CHECKBOX':
        return (
          <div className="space-y-3">
            {((step.config?.options || []) as any[]).map((option: any) => {
              const optValue = typeof option === 'string' ? option : option.value;
              const optLabel = typeof option === 'string' ? option : option.label;
              return (
                <div key={optValue} className="flex items-center space-x-2">
                  <Checkbox
                    id={`${step.id}-${optValue}`}
                    checked={(stepValue || []).includes(optValue)}
                    onCheckedChange={(checked) => {
                      const currentValues = stepValue || [];
                      const newValues = checked
                        ? [...currentValues, optValue]
                        : currentValues.filter((v: string) => v !== optValue);
                      setStepData({ ...stepData, [step.id]: newValues });
                    }}
                  />
                  <Label htmlFor={`${step.id}-${optValue}`}>{optLabel}</Label>
                </div>
              );
            })}
          </div>
        );

      case 'DATE':
        return (
          <DateInput
            value={stepValue || ''}
            onChange={(e) => setStepData({ ...stepData, [step.id]: e.target.value })}
          />
        );

      case 'PHOTO':
        return (
          <div className="space-y-4">
            <div className="flex items-center justify-center w-full">
              <label
                htmlFor={`${step.id}-file-upload`}
                className="flex flex-col items-center justify-center w-full h-64 border-2 border-dashed rounded-lg cursor-pointer bg-muted/50 hover:bg-muted/70 transition-colors"
              >
                <div className="flex flex-col items-center justify-center pt-5 pb-6">
                  <Camera className="w-10 h-10 mb-3 text-muted-foreground" />
                  <p className="mb-2 text-sm text-muted-foreground">
                    <span className="font-semibold">Haz clic para subir</span> o arrastra y suelta
                  </p>
                  <p className="text-xs text-muted-foreground">
                    PNG, JPG o WEBP (MAX. 10MB)
                  </p>
                </div>
                <input
                  id={`${step.id}-file-upload`}
                  ref={fileInputRef}
                  type="file"
                  className="hidden"
                  accept="image/*"
                  capture="environment"
                  multiple
                  onChange={handleFileSelect}
                />
          </label>
        </div>
        <div className="flex flex-col gap-2">
          <Button variant="outline" className="w-full gap-2" onClick={() => setCameraOpen(true)} disabled={uploadingPhotos}>
            <Camera className="w-4 h-4" />
            Abrir Cámara
          </Button>
        </div>
        {uploadingPhotos && (
          <p className="text-sm text-muted-foreground text-center">Subiendo fotos...</p>
        )}

        {evidenceFiles.length > 0 && (
              <div className="space-y-2">
                <Label>Archivos seleccionados:</Label>
                {evidenceFiles.map((file, index) => (
                  <div key={index} className="flex items-center gap-2 p-2 bg-muted rounded">
                    <FileText className="w-4 h-4" />
                    <span className="text-sm">{file.name}</span>
                    <Badge variant="secondary">{(file.size / 1024).toFixed(1)} KB</Badge>
                  </div>
                ))}
              </div>
            )}

            {currentStepInstance?.evidenceUrl && !evidenceFiles.length && (
              <div className="space-y-2">
                <Label>Evidencia previa:</Label>
                <div className="grid grid-cols-2 gap-2">
                  {(() => {
                    try {
                      const urls = currentStepInstance.evidenceUrl.startsWith('[')
                        ? JSON.parse(currentStepInstance.evidenceUrl)
                        : [currentStepInstance.evidenceUrl];
                      return urls.map((url: string, index: number) => (
                        <img
                          key={index}
                          src={url}
                          alt={`Evidencia ${index + 1}`}
                          className="w-full h-32 object-cover rounded"
                        />
                      ));
                    } catch {
                      return (
                        <img
                          src={currentStepInstance.evidenceUrl}
                          alt="Evidencia"
                          className="w-full h-32 object-cover rounded"
                        />
                      );
                    }
                  })()}
                </div>
              </div>
        )}
        <CameraCapture open={cameraOpen} onOpenChange={setCameraOpen} onConfirm={handleCameraConfirm} maxPhotos={10} />
      </div>
    );

  case 'INFO':
        return (
          <Alert>
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>Información Importante</AlertTitle>
            <AlertDescription>{step.description}</AlertDescription>
          </Alert>
        );

 case 'SIGNATURE':
 return (
 <div className="space-y-2">
 <Label>Firma digital</Label>
 <div className="border-2 border-dashed rounded-lg p-8 text-center bg-muted/50">
 <p className="text-muted-foreground">
 La firma se capturará automáticamente al completar este paso
 </p>
 </div>
 </div>
 );

 case 'YESNO':
 return (
 <div className="flex gap-3">
 <button
 onClick={() => setStepData({ ...stepData, [step.id]: 'SI' })}
 className={`flex-1 h-12 rounded-lg border-2 font-semibold transition-colors ${stepValue === 'SI' ? 'border-green-500 bg-green-100 text-green-700' : 'border-border hover:bg-muted'}`}
 >
 ✓ Sí
 </button>
 <button
 onClick={() => setStepData({ ...stepData, [step.id]: 'NO' })}
 className={`flex-1 h-12 rounded-lg border-2 font-semibold transition-colors ${stepValue === 'NO' ? 'border-red-500 bg-red-100 text-red-700' : 'border-border hover:bg-muted'}`}
 >
 ✗ No
 </button>
 </div>
 );

 case 'TIME':
 return (
 <Input
 type="time"
 value={stepValue || ''}
 onChange={(e) => setStepData({ ...stepData, [step.id]: e.target.value })}
 />
 );

 case 'TIMER':
 return (
 <div className="space-y-2">
 <Label>Temporizador (segundos)</Label>
 <Input
 type="number"
 placeholder="0"
 value={stepValue || ''}
 onChange={(e) => setStepData({ ...stepData, [step.id]: e.target.value })}
 />
 </div>
 );

 case 'LOCATION':
 return (
 <div className="space-y-4">
 <div className="flex items-center justify-center w-full">
 <label className="flex flex-col items-center justify-center w-full h-48 border-2 border-dashed rounded-lg cursor-pointer bg-muted/50 hover:bg-muted/70 transition-colors">
 <div className="flex flex-col items-center justify-center pt-5 pb-6">
 <MapPin className="w-10 h-10 mb-3 text-muted-foreground" />
 <p className="mb-2 text-sm text-muted-foreground">
 <span className="font-semibold">Capturar ubicación GPS</span>
 </p>
 </div>
 </label>
 </div>
 <Button variant="outline" className="w-full gap-2" onClick={() => setStepData({ ...stepData, [step.id]: 'GPS_CAPTURED' })}>
 <MapPin className="h-4 w-4" /> Capturar Ubicación
 </Button>
 </div>
 );

 case 'AUDIO':
 return (
 <div className="space-y-4">
 <div className="flex items-center justify-center w-full">
 <label className="flex flex-col items-center justify-center w-full h-48 border-2 border-dashed rounded-lg cursor-pointer bg-muted/50 hover:bg-muted/70 transition-colors">
 <div className="flex flex-col items-center justify-center pt-5 pb-6">
 <Mic className="w-10 h-10 mb-3 text-muted-foreground" />
 <p className="mb-2 text-sm text-muted-foreground">
 <span className="font-semibold">Grabar nota de voz</span>
 </p>
 </div>
 </label>
 </div>
 </div>
 );

 case 'VIDEO':
 return (
 <div className="space-y-4">
 <div className="flex items-center justify-center w-full">
 <label className="flex flex-col items-center justify-center w-full h-48 border-2 border-dashed rounded-lg cursor-pointer bg-muted/50 hover:bg-muted/70 transition-colors">
 <div className="flex flex-col items-center justify-center pt-5 pb-6">
 <Video className="w-10 h-10 mb-3 text-muted-foreground" />
 <p className="mb-2 text-sm text-muted-foreground">
 <span className="font-semibold">Grabar video</span>
 </p>
 </div>
 </label>
 </div>
 </div>
 );

 default:
        return (
          <Textarea
            placeholder="Ingresa la información solicitada..."
            value={stepValue || ''}
            onChange={(e) => setStepData({ ...stepData, [step.id]: e.target.value })}
            className="min-h-[100px]"
          />
        );
    }
  };

const getStepIcon = (type: string) => {
 switch (type) {
 case 'TEXT':
 return <FileText className="h-5 w-5" />;
 case 'NUMBER':
 return <Hash className="h-5 w-5" />;
 case 'SELECT':
 case 'YESNO':
 return <ListChecks className="h-5 w-5" />;
 case 'PHOTO':
 case 'VIDEO':
 return <Camera className="h-5 w-5" />;
 case 'CHECKBOX':
 return <Checkbox className="h-5 w-5" />;
 case 'DATE':
 case 'TIME':
 case 'TIMER':
 return <Calendar className="h-5 w-5" />;
 case 'INFO':
 return <AlertCircle className="h-5 w-5" />;
 case 'SIGNATURE':
 return <FileText className="h-5 w-5" />;
 case 'LOCATION':
 return <MapPin className="h-5 w-5" />;
 case 'AUDIO':
 return <Mic className="h-5 w-5" />;
 default:
 return <FileText className="h-5 w-5" />;
 }
 };

  const isStepCompleteable = () => {
    if (!currentStep) return false;
    if (isPosUploadStep(currentStep)) {
      if (posPending || !execution.branchId) return false;
      return !currentStep.required || !!(posReferences[currentStep.id] ?? currentStepInstance?.evidenceUrl);
    }
    if (currentStep.type === 'STOCK_COUNT') {
      if (completedCounts.includes(currentStep.id) || currentStepInstance?.status === 'COMPLETED') return false;
      try { normalizeStockCount(currentStep.config?.rows as StockCountRow[] || [], stepData[currentStep.id] ?? currentStepInstance?.value, true); return true; } catch { return false; }
    }
 if (currentStep.type === 'INFO') return true;

 const value = stepData[currentStep.id] || currentStepInstance?.value;
 const hasEvidence = evidenceFiles.length > 0 || currentStepInstance?.evidenceUrl;

 if (currentStep.type === 'PHOTO' || currentStep.type === 'VIDEO' || currentStep.type === 'LOCATION') {
 return hasEvidence || !!value;
 }

 if (currentStep.type === 'AUDIO') {
 return !!value;
 }

    if (currentStep.required) {
      if (value === undefined || value === null || value === '') return false;
      if (typeof value === 'string') return value.trim().length > 0;
      if (Array.isArray(value)) return value.length > 0;
      return true;
    }

    return true;
  };

  const efectosEntregados = execution.completionEffectsStatus === 'completed';
  const efectosFallidos = execution.completionEffectsStatus === 'failed';
  const effectsText = efectosEntregados ? 'Procesamiento completado'
    : efectosFallidos ? 'El procesamiento falló'
    : execution.completionEffectsStatus === 'pending' ? 'Procesamiento pendiente'
    : execution.completionEffectsStatus === 'processing' ? 'Procesando registros…'
    : 'Procesamiento sin seguimiento';

  const retryEffects = async () => {
    if (!onRetryEffects || retryingEffects) return;
    setRetryingEffects(true);
    setEffectsError(null);
    try { await onRetryEffects(); }
    catch (error) {
      setEffectsError(error instanceof Error ? error.message : 'No se pudo programar la recuperación. Inténtalo de nuevo.');
    } finally { setRetryingEffects(false); }
  };

  if (execution.status === 'COMPLETED' || !currentStep) {
    return (
      <Card className={className}>
        <CardContent className="py-12 text-center">
          <CheckCircle2 className="h-16 w-16 mx-auto mb-4 text-green-500" />
          <h3 className="text-xl font-semibold mb-2">Workflow Completado</h3>
          <p className="text-muted-foreground">
            Los pasos están completos. El procesamiento de registros se muestra por separado.
          </p>

          {/* Estado de efectos de terminación (C28) */}
          {execution.status === 'COMPLETED' && (
            <div className="mt-6 flex flex-col items-center gap-2" role="status" aria-live="polite">
              <Badge variant={efectosEntregados ? 'success' : efectosFallidos ? 'destructive' : 'secondary'}>
                {effectsText}
              </Badge>
              <p className="text-sm text-muted-foreground max-w-md">
                {efectosFallidos ? 'Algunos registros no pudieron procesarse. La recuperación conserva los extractores que ya terminaron.'
                  : efectosEntregados ? 'Los extractores de recepción, conteo, merma y producción terminaron.'
                  : !execution.completionEffectsStatus ? 'Esta ejecución no tiene seguimiento de procesamiento. Su estado no está confirmado.'
                  : 'Puedes salir de esta pantalla. El procesamiento continuará en segundo plano.'}
              </p>
              {efectosFallidos && execution.canRetryCompletionEffects && onRetryEffects && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={retryEffects}
                  disabled={retryingEffects}
                  className="mt-2"
                >
                  {retryingEffects ? 'Programando recuperación…' : 'Reintentar procesamiento'}
                </Button>
              )}
              {efectosFallidos && !execution.canRetryCompletionEffects && (
                <p className="text-sm text-muted-foreground">Solicita la recuperación a una persona con permiso para actualizar esta ejecución.</p>
              )}
              {effectsError && <p role="alert" className="text-sm text-destructive">{effectsError}</p>}
            </div>
          )}

          <Button onClick={onComplete} className="mt-6">
            Volver al Dashboard
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className={cn("space-y-6", className)}>
      {/* Progress Header */}
      <Card>
        <CardHeader className="pb-4">
          <div className="flex items-center justify-between mb-2">
            <div>
              <CardTitle className="text-2xl">{execution.template.name}</CardTitle>
              {execution.template.description && (
                <CardDescription className="mt-1">
                  {execution.template.description}
                </CardDescription>
              )}
            </div>
            <Badge variant={execution.status === 'COMPLETED' ? 'default' : 'secondary'}>
              {execution.status === 'COMPLETED' ? 'Completado' : 'En Progreso'}
            </Badge>
          </div>
          <div className="space-y-2">
            <div className="flex justify-between text-sm">
              <span>Progreso</span>
              <span>{progress}%</span>
            </div>
            <Progress value={progress} className="h-2" />
          </div>
        </CardHeader>
      </Card>

      {/* Step Navigation Tabs */}
      <Card>
        <CardContent className="pt-6">
          <div className="flex flex-wrap gap-2">
            {steps.map((step, index) => {
              const stepInstance = execution.steps.find(s => s.stepId === step.id);
              const isCompleted = stepInstance?.status === 'COMPLETED' || stepInstance?.status === 'SKIPPED';
              const isCurrent = index === currentStepIndex;
              const isFailed = stepInstance?.status === 'FAILED';

              return (
                <button
                  key={step.id}
                  disabled={submitting || skipping || posPending}
                  onClick={async () => {
                    try { await countGridRef.current?.flush(); } catch { toast.error('Guarda el borrador antes de cambiar de categoría'); return; }
                    setCurrentStepIndex(index);
                    setAIVerification(null);
                  }}
                  className={cn(
                    "flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors",
                    isCurrent && "bg-primary text-primary-foreground",
                    isCompleted && !isCurrent && "bg-green-100 text-green-900 dark:bg-green-900 dark:text-green-100",
                    isFailed && "bg-red-100 text-red-900 dark:bg-red-900 dark:text-red-100",
                    !isCurrent && !isCompleted && !isFailed && "bg-muted text-muted-foreground hover:bg-accent"
                  )}
                >
                  {isCompleted ? (
                    <CheckCircle2 className="h-4 w-4" />
                  ) : isFailed ? (
                    <AlertCircle className="h-4 w-4" />
                  ) : (
                    <span className="h-4 w-4 flex items-center justify-center rounded-full border-2 border-current text-xs">
                      {index + 1}
                    </span>
                  )}
                  <span className="hidden sm:inline truncate max-w-[150px]">{step.title}</span>
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* Current Step */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-primary/10 text-primary">
              {getStepIcon(currentStep.type)}
            </div>
            <div>
              <CardTitle className="text-xl">
                Paso {currentStepIndex + 1} de {steps.length}
              </CardTitle>
              <CardDescription>{currentStep.title}</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {currentStep.description && (
            <p className="text-sm text-muted-foreground">
              {execution.blindCount && currentStep.id.startsWith('count-')
                ? 'Ingresa la cantidad física encontrada en estantería para este insumo.'
                : currentStep.description}
            </p>
          )}

          <Separator />

          {renderStepInput(currentStep)}
          {isPosUploadStep(currentStep) && posStepError && <p role="alert" className="text-sm text-destructive">{posStepError}</p>}

          {/* AI Verification Status */}
          {aiVerification && (
            <AIVerificationStatus status={aiVerification} />
          )}
        </CardContent>
        <CardFooter className="flex justify-between items-center gap-2">
          <Button
            variant="outline"
            onClick={handlePrevious}
            disabled={currentStepIndex === 0 || submitting || skipping || posPending}
          >
            <ChevronLeft className="h-4 w-4 mr-2" />
            Anterior
          </Button>

          <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
            <Button
              variant="ghost"
              type="button"
              className="text-muted-foreground hover:text-foreground text-xs"
              onClick={() => {
                setSkipJustification('');
                setSkipDialogOpen(true);
              }}
              disabled={submitting || uploading || skipping || posPending}
            >
              Omitir paso
            </Button>

            <Button
              onClick={handleSubmitStep}
              disabled={!isStepCompleteable() || submitting || uploading || skipping}
            >
              {(submitting || uploading) && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              {submitting || uploading ? 'Procesando...' : currentStepIndex === steps.length - 1 ? 'Completar' : 'Siguiente'}
              {!submitting && !uploading && currentStepIndex < steps.length - 1 && (
                <ChevronRight className="h-4 w-4 ml-2" />
              )}
            </Button>
          </div>
        </CardFooter>
      </Card>

      <Dialog open={skipDialogOpen} onOpenChange={setSkipDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Omitir paso</DialogTitle>
            <DialogDescription>
              {currentStep.required
                ? "Este paso es obligatorio. Para omitirlo se requiere rol de Supervisor o Administrador y una justificación detallada."
                : "¿Deseas omitir este paso opcional?"}
            </DialogDescription>
          </DialogHeader>

          {currentStep.required && (
            <div className="space-y-2 py-2">
              <Label htmlFor="skip-justification">Motivo / Justificación *</Label>
              <Textarea
                id="skip-justification"
                placeholder="Explica la razón operativa por la cual se omite este paso..."
                value={skipJustification}
                onChange={(e) => setSkipJustification(e.target.value)}
                className="min-h-[90px]"
              />
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              variant="outline"
              type="button"
              onClick={() => setSkipDialogOpen(false)}
              disabled={skipping}
            >
              Cancelar
            </Button>
            <Button
              variant="destructive"
              type="button"
              onClick={() => handleExecuteSkip(skipJustification)}
              disabled={skipping || (currentStep.required && !skipJustification.trim())}
            >
              {skipping && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Confirmar omisión
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
