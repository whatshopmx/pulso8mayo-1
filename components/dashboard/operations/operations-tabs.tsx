"use client";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ScheduledTab } from "./scheduled-tab";
import { TemperatureMonitor } from "./temperature-monitor";
import { CompletionRateChart, type CompletionDataPoint } from "./completion-rate-chart";
import { ActiveWorkflowsList, type ActiveFlow } from "./active-workflows-list";
import { ShiftHandoffsPanel } from "@/components/operations/shift-handoffs-panel";
import { OilMeasurementsPanel } from "@/components/operations/oil-measurements-panel";
import { DeliveryAvailabilityPanel } from "@/components/operations/delivery-availability-panel";
import { RoutinesCompliancePanel } from "@/components/operations/routines-compliance-panel";
import { ErrorState } from "@/components/shared/error-state";

export type OperationsTabKey = "turno" | "handoff" | "inocuidad" | "delivery";

interface OperationsTabsProps {
  completionRate: CompletionDataPoint[];
  activeWorkflows: ActiveFlow[];
  period?: string;
  branchId: string;
  initialTab?: OperationsTabKey;
  statsLoading?: boolean;
  statsError?: string | null;
  onStatsRetry?: () => void;
}

export function OperationsTabs({
  completionRate,
  activeWorkflows,
  period = "30d",
  branchId,
  initialTab = "turno",
  statsLoading,
  statsError,
  onStatsRetry,
}: OperationsTabsProps) {
  return (
    <Tabs defaultValue={initialTab} className="space-y-4">
      <TabsList className="flex h-auto w-full flex-wrap justify-start sm:w-auto" aria-label="Vistas de operación de turno">
        <TabsTrigger value="turno">Turno hoy</TabsTrigger>
        <TabsTrigger value="handoff">Entrega de turno</TabsTrigger>
        <TabsTrigger value="inocuidad">Inocuidad NOM-251</TabsTrigger>
        <TabsTrigger value="delivery">Delivery</TabsTrigger>
      </TabsList>

      <TabsContent value="turno" className="space-y-4">
        <RoutinesCompliancePanel branchId={branchId} />
        {statsError ? (
          <ErrorState message={statsError} onRetry={onStatsRetry} />
        ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-7">
            <Card className="md:col-span-1 lg:col-span-4">
              <CardHeader>
                <CardTitle>Cumplimiento real de rutinas</CardTitle>
                <CardDescription>
                  Ejecuciones completadas sobre el total programado e iniciado en el período.
                </CardDescription>
              </CardHeader>
              <CardContent className="pl-2">
                <CompletionRateChart data={completionRate} loading={statsLoading} />
              </CardContent>
            </Card>
            <Card className="md:col-span-1 lg:col-span-3">
              <CardHeader>
                <CardTitle>Rutinas en curso y vencidas</CardTitle>
                <CardDescription>
                  Abre cualquier rutina para ejecutarla o revisar su avance.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ActiveWorkflowsList workflows={activeWorkflows} loading={statsLoading} />
              </CardContent>
            </Card>
          </div>
        )}
        <ScheduledTab branchId={branchId} />
      </TabsContent>

      <TabsContent value="handoff" className="space-y-4">
        <ShiftHandoffsPanel branchId={branchId} />
      </TabsContent>

      <TabsContent value="inocuidad" className="space-y-4">
        <TemperatureMonitor period={period} branchId={branchId} />
        <OilMeasurementsPanel branchId={branchId} />
      </TabsContent>

      <TabsContent value="delivery" className="space-y-4">
        <DeliveryAvailabilityPanel branchId={branchId} />
      </TabsContent>
    </Tabs>
  );
}
