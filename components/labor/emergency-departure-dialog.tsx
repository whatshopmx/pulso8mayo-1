'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Dialog,
  DialogContent,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { EmergencyEmployeeSelect, type EmergencyEmployee } from './emergency-employee-select';
import { AlertCircle, UserX, Loader2, ArrowRightLeft, ShieldAlert, X } from 'lucide-react';
import { toast } from 'sonner';

interface EmergencyDepartureDialogProps {
  employees: EmergencyEmployee[];
  branchId: string;
  trigger?: React.ReactNode;
  onSuccess?: () => void;
}

export function EmergencyDepartureDialog({
  employees,
  branchId,
  trigger,
  onSuccess,
}: EmergencyDepartureDialogProps) {
  const router = useRouter();
  const submitting = useRef(false);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState<string>('');
  const [reason, setReason] = useState<string>('');
  const [targetUserId, setTargetUserId] = useState<string>('AUTO');
  const [notes, setNotes] = useState<string>('');
  const [selectedEmployee, setSelectedEmployee] = useState<EmergencyEmployee>();
  const [selectedTarget, setSelectedTarget] = useState<EmergencyEmployee>();
  const [errors, setErrors] = useState<{ employee?: string; reason?: string; request?: string }>({});
  const effectiveBranchId = branchId || selectedEmployee?.branchId || '';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting.current) return;

    if (!selectedUserId) {
      setErrors({ employee: 'Selecciona al empleado que se retira.' });
      document.getElementById('employee')?.focus();
      return;
    }
    if (!effectiveBranchId) {
      setErrors({ employee: 'Este empleado no tiene sucursal asignada. Selecciona una sucursal antes de registrar su salida.' });
      return;
    }

    if (!reason || reason.trim().length < 5) {
      setErrors({ reason: 'Escribe un motivo de al menos 5 caracteres.' });
      document.getElementById('reason')?.focus();
      return;
    }

    try {
      submitting.current = true;
      setLoading(true);
      setErrors({});

      const res = await fetch('/api/labor/emergency-departure', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: selectedUserId,
          branchId: effectiveBranchId,
          reason: reason.trim(),
          targetUserId: targetUserId === 'AUTO' ? undefined : targetUserId,
          notes,
        }),
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        throw new Error(typeof data.error === 'string' ? data.error : data.error?.message || 'No se pudo registrar la salida. Intenta de nuevo.');
      }

      toast.success(data.message || 'Salida de emergencia registrada y tareas reasignadas');
      setOpen(false);
      // Reset form
      setSelectedUserId('');
      setReason('');
      setTargetUserId('AUTO');
      setNotes('');
      setSelectedEmployee(undefined);
      setSelectedTarget(undefined);

      if (onSuccess) onSuccess();
      router.refresh();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'No se pudo registrar la salida. Intenta de nuevo.';
      setErrors({ request: message });
      toast.error(message);
    } finally {
      submitting.current = false;
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={next => { if (!submitting.current) setOpen(next); }}>
      <DialogTrigger asChild>
        {trigger || (
          <Button variant="destructive" className="min-h-11 gap-2 font-medium">
            <UserX className="h-4 w-4" />
            Salida de Emergencia
          </Button>
        )}
      </DialogTrigger>
      <DialogContent showCloseButton={false} className="grid-cols-[minmax(0,1fr)] sm:max-w-[500px]">
        <DialogClose asChild>
          <Button type="button" variant="ghost" size="icon" className="absolute right-2 top-2 size-11" disabled={loading} aria-label="Cerrar salida de emergencia">
            <X aria-hidden />
          </Button>
        </DialogClose>
        <DialogHeader className="min-w-0 text-left">
          <div className="flex min-w-0 items-start gap-2 pr-7 text-foreground">
            <ShieldAlert className="h-5 w-5 shrink-0 text-destructive" aria-hidden />
            <DialogTitle>Registrar Salida de Emergencia</DialogTitle>
          </div>
          <DialogDescription>
            Registra la salida anticipada de un empleado en turno. El sistema reasignará automáticamente sus tareas del día y activará el protocolo de contingencia.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} noValidate aria-busy={loading} className="min-w-0 space-y-4 py-2">
          {/* Empleado saliente */}
          <div className="space-y-2">
            <Label htmlFor="employee">Empleado en Turno *</Label>
            <EmergencyEmployeeSelect key={branchId || 'all'} id="employee" label="empleado en turno" value={selectedUserId}
              selected={selectedEmployee} initialEmployees={employees} branchId={branchId || undefined}
              enabled={open} disabled={loading} error={errors.employee} required
              onChange={employee => {
                setSelectedEmployee(employee); setSelectedUserId(employee?.id || '');
                setSelectedTarget(undefined); setTargetUserId('AUTO'); setErrors({});
              }} />
            {errors.employee && <p id="employee-error" role="alert" className="text-sm text-destructive">{errors.employee}</p>}
          </div>

          {/* Causa / Motivo */}
          <div className="space-y-2">
            <Label htmlFor="reason">Motivo de Emergencia *</Label>
            <Input
              id="reason"
              className="min-h-11 text-base sm:text-sm"
              placeholder="Ej. Emergencia médica, asunto familiar grave, etc."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
              minLength={5}
              disabled={loading}
              aria-invalid={!!errors.reason}
              aria-describedby={errors.reason ? 'reason-error' : undefined}
            />
            {errors.reason && <p id="reason-error" role="alert" className="text-sm text-destructive">{errors.reason}</p>}
          </div>

          {/* Reasignación destino */}
          <div className="space-y-2">
            <Label htmlFor="target">Reasignación de Tareas Pendientes</Label>
            <EmergencyEmployeeSelect key={effectiveBranchId || 'all'} id="target" label="persona para reasignar"
              value={targetUserId} selected={selectedTarget} initialEmployees={employees} branchId={effectiveBranchId || undefined}
              excludeId={selectedUserId} enabled={open} disabled={loading} automatic
              onChange={employee => { setSelectedTarget(employee); setTargetUserId(employee?.id || 'AUTO'); }} />
          </div>

          {/* Notas adicionales */}
          <div className="space-y-2">
            <Label htmlFor="notes">Observaciones / Notas Adicionales</Label>
            <Textarea
              id="notes"
              className="text-base sm:text-sm"
              placeholder="Detalles sobre entrega de caja, llaves o estación de trabajo..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              disabled={loading}
            />
          </div>

          {selectedEmployee && (
            <div className="rounded-lg border border-warning/25 bg-warning/10 p-3 text-xs text-warning-text flex items-start gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <div>
                <strong>Acciones automáticas al confirmar:</strong>
                <ul className="list-disc list-inside mt-1 space-y-0.5">
                  <li>Se cerrará la sesión de turno de {selectedEmployee.name}.</li>
                  <li>Se creará una solicitud de aprobación de salida anticipada.</li>
                  <li>Las tareas pendientes serán reasignadas inmediatamente.</li>
                  <li>Se enviará notificación urgente por WhatsApp a la gerencia.</li>
                </ul>
              </div>
            </div>
          )}

          {errors.request && <p role="alert" className="text-sm text-destructive">{errors.request}</p>}
          <DialogFooter className="pt-2">
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              onClick={() => setOpen(false)}
              disabled={loading}
            >
              Cancelar
            </Button>
            <Button type="submit" variant="destructive" disabled={loading} className="min-h-11 gap-2">
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Procesando...
                </>
              ) : (
                <>
                  <ArrowRightLeft className="h-4 w-4" />
                  Confirmar y Reasignar
                </>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
