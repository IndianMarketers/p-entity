"use client";
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis, Legend } from "recharts";

const PALETTE = ["#2f5a8f", "#e07a1f", "#3a9d8f", "#8b5cf6", "#d14b6b", "#6b8e23", "#c79a1e", "#4f6d7a", "#a0522d", "#5b6ee1", "#2e8b57", "#9b7cb6"];

export function HBar({ data, height, color = "#2f5a8f", valueLabel = "Count" }: { data: Array<{ name: string; value: number }>; height?: number; color?: string; valueLabel?: string }) {
  if (!data.length) return <EmptyChart />;
  return (
    <ResponsiveContainer width="100%" height={height ?? Math.max(160, data.length * 26 + 40)}>
      <BarChart data={data} layout="vertical" margin={{ left: 8, right: 16, top: 4, bottom: 4 }}>
        <CartesianGrid horizontal={false} strokeDasharray="3 3" stroke="#e2e8f0" />
        <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
        <YAxis type="category" dataKey="name" width={170} tick={{ fontSize: 11 }} />
        <Tooltip formatter={(v) => [v, valueLabel]} contentStyle={{ fontSize: 12 }} />
        <Bar dataKey="value" fill={color} radius={[0, 3, 3, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function VBar({ data, height = 220, xKey = "name", yKey = "value", color = "#2f5a8f", yLabel = "Entities" }: { data: Array<Record<string, unknown>>; height?: number; xKey?: string; yKey?: string; color?: string; yLabel?: string }) {
  if (!data.length) return <EmptyChart />;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ left: 0, right: 8, top: 8, bottom: 4 }}>
        <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="#e2e8f0" />
        <XAxis dataKey={xKey} tick={{ fontSize: 10 }} interval={0} angle={-35} textAnchor="end" height={52} />
        <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
        <Tooltip formatter={(v) => [v, yLabel]} contentStyle={{ fontSize: 12 }} />
        <Bar dataKey={yKey} fill={color} radius={[3, 3, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function StackedFamily({ data }: { data: Array<{ family: string; entities: number; coveredAsPrimary: number; coveredAny: number }> }) {
  if (!data.length) return <EmptyChart />;
  const rows = data.map((d) => ({ name: d.family, Primary: d.coveredAsPrimary, "Supporting only": d.coveredAny - d.coveredAsPrimary, "Not covered": d.entities - d.coveredAny }));
  return (
    <ResponsiveContainer width="100%" height={Math.max(180, rows.length * 28 + 60)}>
      <BarChart data={rows} layout="vertical" margin={{ left: 8, right: 16 }}>
        <CartesianGrid horizontal={false} strokeDasharray="3 3" stroke="#e2e8f0" />
        <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
        <YAxis type="category" dataKey="name" width={170} tick={{ fontSize: 11 }} />
        <Tooltip contentStyle={{ fontSize: 12 }} />
        <Legend wrapperStyle={{ fontSize: 11 }} />
        <Bar dataKey="Primary" stackId="a" fill="#2f5a8f" />
        <Bar dataKey="Supporting only" stackId="a" fill="#93b4d8" />
        <Bar dataKey="Not covered" stackId="a" fill="#e2e8f0" />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function Donut({ data, height = 220 }: { data: Array<{ name: string; value: number }>; height?: number }) {
  const nonZero = data.filter((d) => d.value > 0);
  if (!nonZero.length) return <EmptyChart />;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <PieChart>
        <Pie data={nonZero} dataKey="value" nameKey="name" innerRadius="55%" outerRadius="80%" paddingAngle={2}>
          {nonZero.map((_, i) => (
            <Cell key={i} fill={PALETTE[i % PALETTE.length]} />
          ))}
        </Pie>
        <Tooltip contentStyle={{ fontSize: 12 }} />
        <Legend wrapperStyle={{ fontSize: 11 }} />
      </PieChart>
    </ResponsiveContainer>
  );
}

function EmptyChart() {
  return <div className="flex h-40 items-center justify-center text-xs text-slate-400">No data yet</div>;
}
