'use client';

import { useEffect, useState } from 'react';
import { MetricCard } from '@/components/ui/metric-card';
import { Button } from '@/components/ui/button';
import { AlertCircle, CheckCircle2, Clock, ListChecks, Play, Target } from 'lucide-react';

interface AssignmentStatsProps {
    userId?: string;
    refreshKey?: number;
}

interface Stats {
    total: number;
    pending: number;
    started: number;
    completed: number;
    overdue: number;
    completedToday: number;
}

export function AssignmentStats({ userId, refreshKey = 0 }: AssignmentStatsProps) {
    const [stats, setStats] = useState<Stats | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(false);
    const [retryKey, setRetryKey] = useState(0);

    useEffect(() => {
        const controller = new AbortController();
        let requestId = 0;
        const fetchStats = async () => {
            const currentRequest = ++requestId;
            try {
                const url = userId
                    ? `/api/workflows/assignments/stats?userId=${encodeURIComponent(userId)}`
                    : '/api/workflows/assignments/stats';

                const response = await fetch(url, { credentials: 'include', signal: controller.signal });
                if (!response.ok) throw new Error('stats unavailable');
                const payload = await response.json();
                const keys: Array<keyof Stats> = ['total', 'pending', 'started', 'completed', 'overdue', 'completedToday'];
                if (payload.success !== true || !keys.every(key => Number.isInteger(payload.data?.[key]) && payload.data[key] >= 0)) {
                    throw new Error('invalid stats');
                }
                if (!controller.signal.aborted && currentRequest === requestId) {
                    setStats(payload.data); setError(false);
                }
            } catch {
                if (!controller.signal.aborted && currentRequest === requestId) { setStats(null); setError(true); }
            } finally {
                if (!controller.signal.aborted && currentRequest === requestId) setLoading(false);
            }
        };

        setLoading(true);
        fetchStats();

        // Auto-refresh every 30 seconds
        const interval = setInterval(fetchStats, 30000);
        return () => { controller.abort(); clearInterval(interval); };
    }, [userId, refreshKey, retryKey]);

    if (loading) {
        return (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-6">
                {[...Array(6)].map((_, i) => (
                    <div
                        key={i}
                        className="h-32 rounded-lg border bg-card animate-pulse"
                    />
                ))}
            </div>
        );
    }

    if (error || !stats) {
        return <div role="alert" className="rounded-md border p-4 space-y-2">
            <p>No pudimos cargar los indicadores de tus tareas.</p>
            <Button variant="outline" size="sm" onClick={() => setRetryKey(key => key + 1)}>Reintentar</Button>
        </div>;
    }

    return (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-6">
            <MetricCard
                label="Total"
                value={stats.total}
                icon={<Target className="h-4 w-4" />}
                subtitle="Todas las asignaciones"
            />
            <MetricCard
                label="Pendientes"
                value={stats.pending}
                icon={<ListChecks className="h-4 w-4" />}
                subtitle="Sin iniciar"
                tone={stats.pending > 0 ? 'warning' : 'neutral'}
            />
            <MetricCard
                label="En progreso"
                value={stats.started}
                icon={<Play className="h-4 w-4" />}
                subtitle="Tareas iniciadas"
            />
            <MetricCard
                label="Completadas"
                value={stats.completed}
                icon={<CheckCircle2 className="h-4 w-4" />}
                subtitle="Tareas finalizadas"
                tone="success"
            />
            <MetricCard
                label="Vencidas"
                value={stats.overdue}
                icon={<AlertCircle className="h-4 w-4" />}
                subtitle="Pendientes fuera de plazo"
                tone={stats.overdue > 0 ? 'destructive' : 'neutral'}
            />
            <MetricCard
                label="Hoy"
                value={stats.completedToday}
                icon={<Clock className="h-4 w-4" />}
                subtitle="Completadas hoy"
            />
        </div>
    );
}
