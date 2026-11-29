'use client';

import { useEffect, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

export interface EmergencyEmployee {
  id: string;
  name: string;
  role?: string;
  branchId?: string | null;
}

interface Props {
  id: string;
  label: string;
  value: string;
  selected?: EmergencyEmployee;
  initialEmployees: EmergencyEmployee[];
  branchId?: string;
  excludeId?: string;
  automatic?: boolean;
  required?: boolean;
  error?: string;
  enabled: boolean;
  disabled: boolean;
  onChange: (employee: EmergencyEmployee | undefined) => void;
}

/** Both emergency selectors use the existing tenant-scoped employee catalogue. */
export function EmergencyEmployeeSelect({ id, label, value, selected, initialEmployees, branchId,
  excludeId, automatic, required, error: validationError, enabled, disabled, onChange }: Props) {
  const [query, setQuery] = useState({ search: '', page: 1 });
  const [options, setOptions] = useState(initialEmployees);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ status: 'ACTIVE', limit: '25', page: String(query.page), search: query.search.trim() });
        if (branchId) params.set('branchId', branchId);
        const response = await fetch(`/api/employees?${params}`, { signal: controller.signal });
        if (!response.ok) throw new Error('No se pudo cargar el personal. Intenta de nuevo.');
        const payload = await response.json();
        if (payload.success !== true || !Array.isArray(payload.data)) throw new Error('No se pudo cargar el personal. Intenta de nuevo.');
        const rows: EmergencyEmployee[] = payload.data.map((employee: { userId: string; userName?: string; userRole?: string; branchId?: string | null }) => ({
          id: employee.userId, name: employee.userName || 'Empleado', role: employee.userRole, branchId: employee.branchId,
        }));
        if (controller.signal.aborted) return;
        setOptions(previous => query.page === 1 ? rows : [...new Map([...previous, ...rows].map(employee => [employee.id, employee])).values()]);
        setHasMore(payload.pagination?.page < payload.pagination?.totalPages);
      } catch {
        if (!controller.signal.aborted) setError('No se pudo cargar el personal. Intenta de nuevo.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [enabled, branchId, query, retry]);

  const visibleOptions = options.filter(employee => employee.id !== excludeId && (!branchId || employee.branchId === branchId));
  if (selected && !visibleOptions.some(employee => employee.id === selected.id)) visibleOptions.unshift(selected);

  return (
    <div className="min-w-0 space-y-2">
      <Input
        aria-label={`Buscar ${label.toLowerCase()}`}
        placeholder="Buscar por nombre o número de empleado"
        className="min-h-11 text-base sm:text-sm"
        value={query.search}
        disabled={disabled}
        onChange={event => setQuery({ search: event.target.value, page: 1 })}
      />
      <Select value={value} required={required} disabled={disabled || loading || !!error} onValueChange={id => onChange(visibleOptions.find(employee => employee.id === id))}>
        <SelectTrigger id={id} className="min-h-11 text-base sm:text-sm" aria-invalid={!!validationError} aria-required={required} aria-describedby={`${id}-status${validationError ? ` ${id}-error` : ''}`}>
          <SelectValue placeholder="Seleccionar empleado..." />
        </SelectTrigger>
        <SelectContent position="popper" className="max-w-[calc(100vw-2rem)]">
          {automatic && <SelectItem value="AUTO" className="min-h-11 break-words [&>span:last-child]:min-w-0">Automático (menor carga o supervisor)</SelectItem>}
          {visibleOptions.map(employee => (
            <SelectItem key={employee.id} value={employee.id} className="min-h-11 break-words [&>span:last-child]:min-w-0">
              {employee.name} {employee.role ? `(${employee.role})` : ''}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p id={`${id}-status`} role="status" className="text-xs text-muted-foreground empty:hidden">
        {loading ? 'Cargando personal…' : error || (visibleOptions.length === 0 ? 'No hay empleados que coincidan con la búsqueda.' : '')}
      </p>
      {error ? (
        <Button type="button" variant="outline" className="min-h-11" disabled={disabled} onClick={() => setRetry(previous => previous + 1)}>Reintentar carga</Button>
      ) : hasMore && (
        <Button type="button" variant="outline" className="min-h-11" disabled={disabled || loading} onClick={() => setQuery(previous => ({ ...previous, page: previous.page + 1 }))}>Cargar más empleados</Button>
      )}
    </div>
  );
}
