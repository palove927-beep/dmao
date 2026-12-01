"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine, Legend,
} from "recharts";
import PageHeader from "@/components/PageHeader";
import { MACRO_INSTRUMENTS, macroTicker } from "@/lib/macro";

// 總經疊圖比較：任選兩個項目疊在同一張圖（雙軸看原始數值，或都從 0% 起算比漲跌幅）。
// 網址帶參數可分享：/macro/compare?a=twoii&b=twii

type Point = { date: string; close: number };
type Range = "1m" | "3m" | "6m" | "1y";
type Mode = "dual" | "pct";

const RANGES: { key: Range; label: string; days: number }[] = [
  { key: "1m", label: "1M", days: 30 },
  { key: "3m", label: "3M", days: 90 },
  { key: "6m", label: "6M", days: 180 },
  { key: "1y", label: "1Y", days: 366 },
];
const COLOR_A = "#1a56db";
const COLOR_B = "#ea580c";

// 常用組合（課程 2-1 提到的時間差與連動）
const PRESETS: { a: string; b: string; label: string }[] = [
  { a: "twoii", b: "twii", label: "櫃買 vs 加權" },
  { a: "sox", b: "tsm", label: "費半 vs 台積電 ADR" },
  { a: "sox", b: "twii", label: "費半 vs 加權" },
  { a: "dxy", b: "twd", label: "美元指數 vs 美元／台幣" },
  { a: "us10y", b: "ust2y", label: "美債 10 年 vs 2 年" },
  { a: "vix", b: "spx", label: "VIX vs S&P 500" },
];

const labelOf = (k: string) => MACRO_INSTRUMENTS.find((m) => m.key === k)?.label ?? k;
const fmt = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 });

async function loadHistory(key: string): Promise<Point[]> {
  const res = await fetch(`/api/stock-history/${macroTicker(key)}`);
  const json = await res.json();
  if (!json.ok) return [];
  return (json.prices as { date: string; close: number }[]).map((p) => ({ date: p.date, close: Number(p.close) }));
}

function ComparePage() {
  const router = useRouter();
  const params = useSearchParams();
  const valid = (k: string | null, fallback: string) => (k && MACRO_INSTRUMENTS.some((m) => m.key === k) ? k : fallback);
  const a = valid(params.get("a"), "twoii");
  const b = valid(params.get("b"), "twii");
  const [range, setRange] = useState<Range>("3m");
  const [mode, setMode] = useState<Mode>("dual");
  const [hist, setHist] = useState<Record<string, Point[]>>({});
  const [loading, setLoading] = useState(false);

  // 選擇改變時更新網址，方便分享與重新整理
  const setPair = (na: string, nb: string) => router.replace(`/macro/compare?a=${na}&b=${nb}`, { scroll: false });

  useEffect(() => {
    let cancelled = false;
    const need = [a, b].filter((k) => !hist[k]);
    if (need.length === 0) return;
    (async () => {
      setLoading(true);
      const loaded = await Promise.all(need.map(async (k) => [k, await loadHistory(k)] as const));
      if (cancelled) return;
      setHist((h) => ({ ...h, ...Object.fromEntries(loaded) }));
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [a, b, hist]);

  const { rows, stats } = useMemo(() => {
    const days = RANGES.find((r) => r.key === range)!.days;
    const cutoff = new Date(Date.now() - days * 24 * 3600 * 1000).toISOString().slice(0, 10);
    const sa = (hist[a] ?? []).filter((p) => p.date >= cutoff);
    const sb = (hist[b] ?? []).filter((p) => p.date >= cutoff);
    const baseA = sa[0]?.close, baseB = sb[0]?.close;
    // 兩邊交易日不同（例如台股與美股假日），依日期合併；缺的那天留空、線段相連
    const byDate = new Map<string, { date: string; A?: number; B?: number }>();
    for (const p of sa) byDate.set(p.date, { ...(byDate.get(p.date) ?? { date: p.date }), A: mode === "pct" && baseA ? (p.close / baseA - 1) * 100 : p.close });
    for (const p of sb) byDate.set(p.date, { ...(byDate.get(p.date) ?? { date: p.date }), B: mode === "pct" && baseB ? (p.close / baseB - 1) * 100 : p.close });
    const merged = [...byDate.values()].sort((x, y) => x.date.localeCompare(y.date));
    const chg = (s: Point[]) => (s.length >= 2 ? (s[s.length - 1].close / s[0].close - 1) * 100 : null);
    return { rows: merged, stats: { a: { last: sa.at(-1)?.close ?? null, chg: chg(sa) }, b: { last: sb.at(-1)?.close ?? null, chg: chg(sb) } } };
  }, [hist, a, b, range, mode]);

  const select = (value: string, onChange: (v: string) => void, color: string) => (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      style={{ padding: "6px 10px", fontSize: 14, borderRadius: 8, border: `2px solid ${color}`, background: "#fff", minWidth: 150 }}
    >
      {MACRO_INSTRUMENTS.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
    </select>
  );

  const btn = (active: boolean): React.CSSProperties => ({
    padding: "4px 12px", fontSize: 13, border: "1px solid #d1d5db", cursor: "pointer",
    background: active ? "#374151" : "#fff", color: active ? "#fff" : "#374151",
  });

  const pctColor = (v: number | null) => (v == null || v === 0 ? "#6b7280" : v > 0 ? "#dc2626" : "#15803d");

  return (
    <div style={{ maxWidth: 1000, margin: "0 auto", padding: "20px 16px 60px", fontFamily: "sans-serif", background: "#fff", color: "#1f2937", minHeight: "100vh" }}>
      <PageHeader />
      <Link href="/macro" style={{ fontSize: 13, color: "#1a56db", textDecoration: "none" }}>← 總經儀表板</Link>
      <h1 style={{ fontSize: 22, margin: "8px 0 12px", color: "#1e3a5f" }}>疊圖比較</h1>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", marginBottom: 10 }}>
        {select(a, (v) => setPair(v, b), COLOR_A)}
        <button onClick={() => setPair(b, a)} title="對調" style={{ ...btn(false), borderRadius: 8 }}>⇄</button>
        {select(b, (v) => setPair(a, v), COLOR_B)}
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 14 }}>
        {PRESETS.map((p) => (
          <button
            key={p.label}
            onClick={() => setPair(p.a, p.b)}
            style={{
              fontSize: 12, padding: "3px 10px", borderRadius: 999, cursor: "pointer",
              border: "1px solid #bfdbfe", background: a === p.a && b === p.b ? "#1a56db" : "#eff6ff",
              color: a === p.a && b === p.b ? "#fff" : "#1a56db",
            }}
          >
            {p.label}
          </button>
        ))}
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 10, marginBottom: 8 }}>
        <div style={{ display: "flex" }}>
          {RANGES.map((r, i) => (
            <button key={r.key} onClick={() => setRange(r.key)} style={{
              ...btn(range === r.key),
              borderLeft: i === 0 ? "1px solid #d1d5db" : "none",
              borderRadius: i === 0 ? "6px 0 0 6px" : i === RANGES.length - 1 ? "0 6px 6px 0" : 0,
            }}>{r.label}</button>
          ))}
        </div>
        <div style={{ display: "flex" }}>
          <button onClick={() => setMode("dual")} style={{ ...btn(mode === "dual"), borderRadius: "6px 0 0 6px" }}>雙軸（原始數值）</button>
          <button onClick={() => setMode("pct")} style={{ ...btn(mode === "pct"), borderLeft: "none", borderRadius: "0 6px 6px 0" }}>漲跌幅（%）</button>
        </div>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 16, fontSize: 14, marginBottom: 6 }}>
        {([["a", a, COLOR_A], ["b", b, COLOR_B]] as const).map(([k, key, color]) => (
          <span key={k}>
            <span style={{ display: "inline-block", width: 10, height: 10, borderRadius: 2, background: color, marginRight: 6 }} />
            <Link href={`/macro/${key}`} style={{ color, fontWeight: 700, textDecoration: "none" }}>{labelOf(key)}</Link>
            {stats[k].last != null && <span style={{ marginLeft: 6 }}>{fmt(stats[k].last!)}</span>}
            {stats[k].chg != null && (
              <span style={{ marginLeft: 6, color: pctColor(stats[k].chg), fontWeight: 600 }}>
                {stats[k].chg! > 0 ? "+" : ""}{stats[k].chg!.toFixed(2)}%（{RANGES.find((r) => r.key === range)!.label}）
              </span>
            )}
          </span>
        ))}
      </div>

      <div style={{ height: 420, border: "1px solid #e5e7eb", borderRadius: 10, padding: "10px 4px 4px" }}>
        {loading && rows.length === 0 ? (
          <div style={{ color: "#9ca3af", padding: 20 }}>載入中…</div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} margin={{ top: 8, right: 8, bottom: 4, left: 8 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
              <XAxis dataKey="date" tickFormatter={(d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`} tick={{ fontSize: 11 }} minTickGap={30} />
              {mode === "dual" ? (
                <>
                  <YAxis yAxisId="A" domain={["auto", "auto"]} tick={{ fontSize: 11, fill: COLOR_A }} width={64} tickFormatter={fmt} />
                  <YAxis yAxisId="B" orientation="right" domain={["auto", "auto"]} tick={{ fontSize: 11, fill: COLOR_B }} width={64} tickFormatter={fmt} />
                </>
              ) : (
                <>
                  <YAxis yAxisId="A" domain={["auto", "auto"]} tick={{ fontSize: 11 }} width={56} tickFormatter={(v: number) => `${v.toFixed(0)}%`} />
                  <ReferenceLine yAxisId="A" y={0} stroke="#9ca3af" />
                </>
              )}
              <Tooltip
                formatter={(v: unknown, name: unknown) => [
                  mode === "pct" ? `${(v as number) > 0 ? "+" : ""}${(v as number).toFixed(2)}%` : fmt(v as number),
                  name === "A" ? labelOf(a) : labelOf(b),
                ]}
                labelFormatter={(d: unknown) => String(d)}
              />
              <Legend formatter={(name: string) => (name === "A" ? labelOf(a) : labelOf(b))} />
              <Line yAxisId="A" dataKey="A" stroke={COLOR_A} dot={false} strokeWidth={2} connectNulls isAnimationActive={false} />
              <Line yAxisId={mode === "dual" ? "B" : "A"} dataKey="B" stroke={COLOR_B} dot={false} strokeWidth={2} connectNulls isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>
      <p style={{ fontSize: 12, color: "#6b7280", marginTop: 8 }}>
        雙軸：左軸為{labelOf(a)}、右軸為{labelOf(b)}，看各自的走勢與轉折時間差。漲跌幅：兩者都以區間第一天為 0%，直接比較強弱。兩邊交易日不同時（台股與美股假日），缺的日子以前後連線。
      </p>
    </div>
  );
}

// useSearchParams 需要 Suspense 邊界
export default function MacroComparePage() {
  return (
    <Suspense fallback={null}>
      <ComparePage />
    </Suspense>
  );
}
