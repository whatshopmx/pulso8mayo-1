"use client";

import Link from "next/link";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Clock } from "lucide-react";
import { useEffect, useState } from "react";

export interface ActiveFlow {
  id: string;
  title: string;
  branchName?: string | null;
  assigneeName: string;
  status: string;
  timeElapsed: string;
  dueIn: string;
}

interface ActiveWorkflowsListProps {
  branchId?: string;
  workflows?: ActiveFlow[];
  loading?: boolean;
}

export function ActiveWorkflowsList({
  branchId,
  workflows: providedFlows,
  loading: providedLoading,
}: ActiveWorkflowsListProps = {}) {
  const isControlled = providedFlows !== undefined;
  const requestKey = branchId ?? "all";
  const [fetched, setFetched] = useState<{ key: string; flows: ActiveFlow[] }>({
    key: "",
    flows: [],
  });

  useEffect(() => {
    if (isControlled) return;
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (branchId && branchId !== "all") {
      params.set("branchId", branchId);
    }
    const query = params.toString();
    fetch(query ? `/api/reports/stats?${query}` : "/api/reports/stats", {
      signal: controller.signal,
    })
      .then((res) => res.json())
      .then((data) => {
        if (!controller.signal.aborted) {
          setFetched({ key: requestKey, flows: data.activeWorkflows || [] });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setFetched({ key: requestKey, flows: [] });
        }
      });
    return () => controller.abort();
  }, [branchId, isControlled, requestKey]);

  const activeFlows = isControlled ? providedFlows : fetched.key === requestKey ? fetched.flows : [];
  const loading = isControlled ? Boolean(providedLoading) : fetched.key !== requestKey;

  if (loading) {
    return <div className="flex items-center justify-center h-[300px] text-sm text-muted-foreground">Cargando…</div>;
  }

  if (activeFlows.length === 0) {
    return (
      <div className="flex items-center justify-center h-[300px] text-sm text-muted-foreground">
        Sin rutinas pendientes o vencidas en curso.
      </div>
    );
  }

  return (
    <ScrollArea className="h-[300px]">
      <div className="space-y-3">
        {activeFlows.map((flow) => (
          <Link
            key={flow.id}
            href={`/dashboard/workflows/${flow.id}/execute`}
            className="flex items-center justify-between gap-3 rounded-md border-b pb-3 last:border-0 last:pb-0 hover:bg-muted/40 px-2 py-1.5 transition-colors"
          >
            <div className="flex items-center gap-3 min-w-0">
              <Avatar className="h-8 w-8 shrink-0">
                <AvatarFallback className="text-xs">{flow.assigneeName?.charAt(0) || "?"}</AvatarFallback>
              </Avatar>
              <div className="min-w-0 space-y-0.5">
                <p className="text-sm font-medium leading-none truncate">{flow.title}</p>
                <p className="text-xs text-muted-foreground truncate">
                  {flow.assigneeName}
                  {flow.branchName ? ` · ${flow.branchName}` : ""}
                </p>
              </div>
            </div>
            <div className="flex flex-col items-end gap-1 shrink-0">
              {flow.status === "OVERDUE" ? (
                <Badge variant="destructive" className="text-xs">
                  {flow.dueIn || "Vencido"}
                </Badge>
              ) : (
                <div className="flex items-center text-xs text-muted-foreground tabular-nums">
                  <Clock className="mr-1 h-3 w-3" />
                  {flow.dueIn ? `Vence en ${flow.dueIn}` : flow.timeElapsed}
                </div>
              )}
            </div>
          </Link>
        ))}
      </div>
    </ScrollArea>
  );
}
