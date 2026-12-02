'use client';

import { useEffect, useState } from 'react';
import { AssignmentCard } from './assignment-card';
import { Loader2 } from 'lucide-react';
import { assignmentGroup } from '@/lib/workflows/assignment-state';
import { Button } from '@/components/ui/button';

interface Assignment {
    id: string;
    instanceId: string;
    assignedTo: string;
    status: 'PENDING' | 'NOTIFIED' | 'STARTED' | 'COMPLETED' | 'OVERDUE';
    dueDate: Date;
    isOverdue: boolean;
    priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
    notes?: string;
    createdAt: Date;
    startedAt?: Date;
    completedAt?: Date;
}

interface WorkflowInstance {
    id: string;
    workflowTemplateId: string;
    status: string;
    templateName?: string | null;
}

interface AssignmentWithInstance {
    assignment: Assignment;
    instance: WorkflowInstance;
}

interface AssignmentFilters {
    status?: string;
    priority?: string;
    isOverdue?: boolean;
}

interface AssignmentListProps {
    userId?: string;
    filters?: AssignmentFilters;
    onStatusChange: (assignmentId: string, status: Assignment['status'], instanceId: string) => void;
    onViewDetails: (instanceId: string, status: Assignment['status']) => void;
}

export function AssignmentList({
    userId,
    filters,
    onStatusChange,
    onViewDetails,
}: AssignmentListProps) {
    const [assignments, setAssignments] = useState<AssignmentWithInstance[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [mutationError, setMutationError] = useState<string | null>(null);
    const [page, setPage] = useState(1);
    const [total, setTotal] = useState(0);
    const [pageSize, setPageSize] = useState(25);
    const [retryKey, setRetryKey] = useState(0);

    useEffect(() => { setPage(1); }, [userId, filters]);

    useEffect(() => {
        const controller = new AbortController();
        const fetchAssignments = async () => {
            setLoading(true);
            setError(null);

            try {
                const params = new URLSearchParams();
                params.set('page', String(page));

                if (userId) {
                    params.append('userId', userId);
                }
                if (filters?.status) {
                    params.append('status', filters.status);
                }
                if (filters?.priority) {
                    params.append('priority', filters.priority);
                }
                if (filters?.isOverdue !== undefined) {
                    params.append('isOverdue', String(filters.isOverdue));
                }

                const response = await fetch(`/api/workflows/assignments?${params}`, {
                    credentials: 'include',
                    signal: controller.signal,
                });

                if (!response.ok) {
                    throw new Error('Failed to fetch assignments');
                }

                const data = await response.json();
                if (data.success !== true || !Array.isArray(data.data)) throw new Error('Invalid assignments');
                const count = response.headers.get('X-Total-Count');
                const size = Number(response.headers.get('X-Page-Size') || 25);
                const parsedTotal = count === null ? data.data.length : Number(count);
                if (!Number.isSafeInteger(parsedTotal) || parsedTotal < 0 || !Number.isInteger(size) || size < 1 || size > 50) {
                    throw new Error('Invalid pagination');
                }
                if (!controller.signal.aborted) {
                    setAssignments(data.data); setTotal(parsedTotal); setPageSize(size);
                }
            } catch {
                if (!controller.signal.aborted) setError('No pudimos cargar tus tareas. Vuelve a intentarlo.');
            } finally {
                if (!controller.signal.aborted) setLoading(false);
            }
        };

        fetchAssignments();
        return () => controller.abort();
    }, [userId, filters, page, retryKey]);

    const handleStatusChange = async (assignmentId: string, newStatus: Assignment['status']) => {
        setMutationError(null);
        try {
            const response = await fetch(`/api/workflows/assignments/${assignmentId}/status`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ status: newStatus }),
            });

            if (!response.ok) {
                throw new Error('Failed to update assignment status');
            }

            const payload = await response.json();
            const updated = payload.data;
            if (payload.success !== true || updated?.id !== assignmentId || updated.status !== newStatus) {
                throw new Error('Invalid assignment response');
            }
            const current = assignments.find(item => item.assignment.id === assignmentId);
            if (!current?.instance) throw new Error('Instance unavailable');

            setAssignments(rows => rows.map(item =>
                item.assignment.id === assignmentId
                    ? { ...item, assignment: updated }
                    : item
            ));

            onStatusChange(assignmentId, newStatus, current.instance.id);
        } catch {
            setMutationError('No pudimos actualizar la tarea. Vuelve a intentarlo.');
        }
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center py-12">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
        );
    }

    if (error) {
        return (
            <div className="text-center py-12">
                <p role="alert" className="text-destructive">{error}</p>
                <Button variant="outline" onClick={() => setRetryKey(key => key + 1)}>Reintentar carga</Button>
            </div>
        );
    }

    // Group assignments by status
    const now = new Date();
    const groupedAssignments = {
        overdue: assignments.filter(a => assignmentGroup(a.assignment, now) === 'overdue'),
        pending: assignments.filter(a => assignmentGroup(a.assignment, now) === 'pending'),
        started: assignments.filter(a => assignmentGroup(a.assignment, now) === 'started'),
        completed: assignments.filter(a => assignmentGroup(a.assignment, now) === 'completed'),
    };

    return (
        <div className="space-y-6">
            {mutationError && <p role="alert" className="text-destructive">{mutationError}</p>}
            {assignments.length === 0 && <p className="text-muted-foreground">No hay tareas que coincidan con los filtros de esta página.</p>}
            {groupedAssignments.overdue.length > 0 && (
                <div>
                    <h3 className="text-lg font-semibold mb-3 text-red-600">Vencidas ({groupedAssignments.overdue.length})</h3>
                    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                        {groupedAssignments.overdue.map(({ assignment, instance }) => (
                            <AssignmentCard
                                key={assignment.id}
                                assignment={assignment}
                                instance={instance}
                                onStatusChange={(status) => handleStatusChange(assignment.id, status)}
                                onViewDetails={() => onViewDetails(instance.id, assignment.status)}
                            />
                        ))}
                    </div>
                </div>
            )}

            {groupedAssignments.pending.length > 0 && (
                <div>
                    <h3 className="text-lg font-semibold mb-3">Pendientes ({groupedAssignments.pending.length})</h3>
                    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                        {groupedAssignments.pending.map(({ assignment, instance }) => (
                            <AssignmentCard
                                key={assignment.id}
                                assignment={assignment}
                                instance={instance}
                                onStatusChange={(status) => handleStatusChange(assignment.id, status)}
                                onViewDetails={() => onViewDetails(instance.id, assignment.status)}
                            />
                        ))}
                    </div>
                </div>
            )}

            {groupedAssignments.started.length > 0 && (
                <div>
                    <h3 className="text-lg font-semibold mb-3">En Progreso ({groupedAssignments.started.length})</h3>
                    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                        {groupedAssignments.started.map(({ assignment, instance }) => (
                            <AssignmentCard
                                key={assignment.id}
                                assignment={assignment}
                                instance={instance}
                                onStatusChange={(status) => handleStatusChange(assignment.id, status)}
                                onViewDetails={() => onViewDetails(instance.id, assignment.status)}
                            />
                        ))}
                    </div>
                </div>
            )}

            {groupedAssignments.completed.length > 0 && (
                <div>
                    <h3 className="text-lg font-semibold mb-3">Completadas ({groupedAssignments.completed.length})</h3>
                    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                        {groupedAssignments.completed.map(({ assignment, instance }) => (
                            <AssignmentCard
                                key={assignment.id}
                                assignment={assignment}
                                instance={instance}
                                onStatusChange={(status) => handleStatusChange(assignment.id, status)}
                                onViewDetails={() => onViewDetails(instance.id, assignment.status)}
                            />
                        ))}
                    </div>
                </div>
            )}
            <nav aria-label="Páginas de tareas" className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-muted-foreground" aria-live="polite">
                    {total === 0 ? '0 tareas' : `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} de ${total} tareas`}
                </p>
                <div className="flex items-center gap-3">
                    <Button variant="outline" size="sm" aria-label="Página anterior" disabled={page <= 1} onClick={() => setPage(value => value - 1)}>Anterior</Button>
                    <span className="text-sm">Página {page} de {Math.max(1, Math.ceil(total / pageSize))}</span>
                    <Button variant="outline" size="sm" aria-label="Siguiente página" disabled={page * pageSize >= total} onClick={() => setPage(value => value + 1)}>Siguiente</Button>
                </div>
            </nav>
        </div>
    );
}
