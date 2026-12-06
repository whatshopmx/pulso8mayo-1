"use client";

import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useEffect, useState } from "react";

export interface CompletionDataPoint {
  date: string;
  rate: number;
  total?: number;
  completed?: number;
}

interface CompletionRateChartProps {
  branchId?: string;
  period?: string;
  data?: CompletionDataPoint[];
  loading?: boolean;
}

export function CompletionRateChart({
  branchId,
  period = "30d",
  data: providedData,
  loading: providedLoading,
}: CompletionRateChartProps) {
  const isControlled = providedData !== undefined;
  const requestKey = `${branchId ?? "all"}:${period}`;
  const [fetched, setFetched] = useState<{ key: string; data: CompletionDataPoint[] }>({
    key: "",
    data: [],
  });

  useEffect(() => {
    if (isControlled) return;
    const controller = new AbortController();
    const params = new URLSearchParams();
    const days = period === "7d" ? "7" : period === "90d" ? "90" : "30";
    params.set("days", days);
    if (branchId && branchId !== "all") {
      params.set("branchId", branchId);
    }

    fetch(`/api/reports/stats?${params.toString()}`, { signal: controller.signal })
      .then((res) => res.json())
      .then((payload) => {
        if (!controller.signal.aborted) {
          setFetched({ key: requestKey, data: payload.completionRate || [] });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setFetched({ key: requestKey, data: [] });
        }
      });
    return () => controller.abort();
  }, [branchId, period, isControlled, requestKey]);

  const data = isControlled ? providedData : fetched.key === requestKey ? fetched.data : [];
  const loading = isControlled ? Boolean(providedLoading) : fetched.key !== requestKey;

  if (loading) {
    return <div className="flex items-center justify-center h-[300px] text-sm text-muted-foreground">Cargando…</div>;
  }

  if (data.length === 0) {
    return (
      <div className="flex items-center justify-center h-[300px] text-sm text-muted-foreground">
        Sin ejecuciones registradas en este período.
      </div>
    );
  }

  return (
    <ResponsiveContainer width="100%" height={300}>
      <LineChart data={data}>
        <XAxis
          dataKey="date"
          stroke="var(--muted-foreground)"
          fontSize={12}
          tickLine={false}
          axisLine={false}
        />
        <YAxis
          domain={[0, 100]}
          stroke="var(--muted-foreground)"
          fontSize={12}
          tickLine={false}
          axisLine={false}
          tickFormatter={(value) => `${value}%`}
        />
        <Tooltip
          contentStyle={{
            backgroundColor: "var(--popover)",
            border: "1px solid var(--border)",
            borderRadius: "6px",
            color: "var(--popover-foreground)",
            fontSize: "12px",
          }}
          formatter={(value: number) => [`${value}%`, "Cumplimiento"]}
        />
        <Line
          type="monotone"
          dataKey="rate"
          stroke="var(--chart-1)"
          activeDot={{ r: 6 }}
          strokeWidth={2}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}
