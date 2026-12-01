'use client';

import { useState } from 'react';
import { AssignmentList } from '@/components/assignments/assignment-list';
import { AssignmentStats } from '@/components/assignments/assignment-stats';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { FilterX } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';

export default function MyTasksPage() {
    const router = useRouter();
    const [refreshKey, setRefreshKey] = useState(0);
    const [filters, setFilters] = useState<{
        status?: string;
        priority?: string;
        isOverdue?: boolean;
    }>({});

    const handleStatusChange = (_assignmentId: string, status: string, instanceId: string) => {
        // The list applies the change; confirm it visibly (was console.log).
        toast.success('Tarea actualizada');
        setRefreshKey(key => key + 1);
        if (status === 'STARTED') router.push(`/dashboard/workflows/${instanceId}/execute`);
    };

    const handleViewDetails = (instanceId: string, status: string) => {
        // Client-side nav (was window.location full reload) to the execution
        // page — /dashboard/workflows/[id] has no route, only [id]/execute.
        router.push(status === 'COMPLETED'
            ? `/dashboard/workflows/review/${instanceId}`
            : `/dashboard/workflows/${instanceId}/execute`);
    };

    const clearFilters = () => {
        setFilters({});
    };

    const hasFilters = Object.values(filters).some(v => v !== undefined);

    return (
        <div className="space-y-6 p-6">
            <div className="flex items-center justify-between">
                <div>
                    <h1 className="text-3xl font-bold tracking-tight">Mis Tareas</h1>
                    <p className="text-muted-foreground">
                        Gestiona tus flujos de trabajo asignados
                    </p>
                </div>
            </div>

            {/* Stats */}
            <AssignmentStats refreshKey={refreshKey} />

            {/* Filters */}
            <div className="flex flex-wrap gap-4 items-center">
                <Select
                    value={filters.status || 'all'}
                    onValueChange={(value) =>
                        setFilters({ ...filters, status: value === 'all' ? undefined : value })
                    }
                >
                    <SelectTrigger className="w-full sm:w-[180px]" aria-label="Estado de las tareas">
                        <SelectValue placeholder="Estado" />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">Todos los estados</SelectItem>
                        <SelectItem value="PENDING">Pendiente</SelectItem>
                        <SelectItem value="STARTED">En progreso</SelectItem>
                        <SelectItem value="COMPLETED">Completado</SelectItem>
                        <SelectItem value="OVERDUE">Vencido</SelectItem>
                    </SelectContent>
                </Select>

                <Select
                    value={filters.priority || 'all'}
                    onValueChange={(value) =>
                        setFilters({ ...filters, priority: value === 'all' ? undefined : value })
                    }
                >
                    <SelectTrigger className="w-full sm:w-[180px]" aria-label="Prioridad de las tareas">
                        <SelectValue placeholder="Prioridad" />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">Todas las prioridades</SelectItem>
                        <SelectItem value="LOW">Baja</SelectItem>
                        <SelectItem value="MEDIUM">Media</SelectItem>
                        <SelectItem value="HIGH">Alta</SelectItem>
                        <SelectItem value="URGENT">Urgente</SelectItem>
                    </SelectContent>
                </Select>

                <Select
                    value={filters.isOverdue === undefined ? 'all' : filters.isOverdue ? 'true' : 'false'}
                    onValueChange={(value) =>
                        setFilters({
                            ...filters,
                            isOverdue: value === 'all' ? undefined : value === 'true',
                        })
                    }
                >
                    <SelectTrigger className="w-full sm:w-[180px]" aria-label="Vencimiento de las tareas">
                        <SelectValue placeholder="Vencimiento" />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">Todas</SelectItem>
                        <SelectItem value="true">Solo vencidas</SelectItem>
                        <SelectItem value="false">No vencidas</SelectItem>
                    </SelectContent>
                </Select>

                {hasFilters && (
                    <Button variant="outline" size="sm" onClick={clearFilters}>
                        <FilterX className="h-4 w-4 mr-2" />
                        Limpiar filtros
                    </Button>
                )}
            </div>

            {/* Assignment List */}
            <AssignmentList
                filters={filters}
                onStatusChange={handleStatusChange}
                onViewDetails={handleViewDetails}
            />
        </div>
    );
}
