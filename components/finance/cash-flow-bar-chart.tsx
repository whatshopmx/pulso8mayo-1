"use client";

import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from "recharts";

export interface CashFlowChartDatum {
  fecha: string;
  Entradas: number;
  Salidas: number;
}

export function CashFlowBarChart({ data }: { data: CashFlowChartDatum[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      {/* `left: 8` para que las etiquetas del eje no queden cortadas
          contra el borde de la tarjeta. */}
      <BarChart data={data} margin={{ top: 10, right: 10, left: 8, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} opacity={0.3} />
        <XAxis dataKey="fecha" tickLine={false} style={{ fontSize: "12px" }} />
        {/* Los ticks decían "1500000". En miles se leen de un vistazo,
            que es para lo que sirve un eje. */}
        <YAxis
          tickLine={false}
          width={52}
          style={{ fontSize: "12px" }}
          tickFormatter={(v: number) =>
            Math.abs(v) >= 1000 ? `$${Math.round(v / 1000)}k` : `$${Math.round(v)}`
          }
        />
        {/* El segundo elemento es el nombre de la serie y venía como
            `""`, así que el tooltip mostraba un monto sin decir si era
            lo que entra o lo que sale. */}
        <Tooltip
          formatter={(val, name) => [
            `$${Number(val).toLocaleString("es-MX", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}`,
            name,
          ]}
        />
        <Legend wrapperStyle={{ fontSize: "12px" }} />
        <Bar dataKey="Entradas" fill="var(--chart-3)" radius={[4, 4, 0, 0]} />
        {/* Eran 14+ barras en `--chart-5` (h=0, un carmesí): la mitad
            de la tinta de la gráfica en rojo por dibujar egresos
            normales. Gastar es lo que hace un negocio. */}
        <Bar dataKey="Salidas" fill="var(--chart-4)" radius={[4, 4, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}
