"use client";

import { useState } from "react";

// 3-3J／3-3K「為什麼不平均分？」三角型試算器：
// 同一筆資金、同樣三個階段價格，比較單筆、平均分、倒三角、正三角的均價成本與帳上損益。
// 均價成本用實際買到的股數計算（總金額 ÷ 總股數）

type Plan = { key: string; name: string; note: string; w: [number, number, number] };

const PLANS: Plan[] = [
  { key: "single", name: "單筆一次投入", note: "早期一次買在剛跌", w: [1, 0, 0] },
  { key: "even", name: "平均分", note: "三批各三分之一", w: [1 / 3, 1 / 3, 1 / 3] },
  { key: "inverse", name: "倒三角形", note: "高檔重壓、越跌越少", w: [0.5, 0.3, 0.2] },
  { key: "triangle", name: "正三角形", note: "越跌越買、底部最重", w: [0.2, 0.3, 0.5] },
];

const num = (s: string) => {
  const v = Number(s.replace(/,/g, ""));
  return Number.isFinite(v) && v > 0 ? v : null;
};
const round2 = (v: number) => Math.round(v * 100) / 100;
const fmtP = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: v >= 1000 ? 0 : 2 });
const fmtWan = (v: number) => `${(v / 10000).toLocaleString("en-US", { maximumFractionDigits: 1 })} 萬`;
const pct = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
const color = (v: number) => (v > 0 ? "#dc2626" : v < 0 ? "#15803d" : "#374151");

export type TriangleInit = { high: number; prices: [number, number, number]; test: number; labels?: [string, string, string] };

export const COURSE_DEFAULT: TriangleInit = { high: 100, prices: [85, 75, 65], test: 50 };

export default function TriangleCalc({ init = COURSE_DEFAULT, title = "三角型試算器", note }: { init?: TriangleInit; title?: string; note?: string }) {
  const [total, setTotal] = useState("100");
  const [high, setHigh] = useState(String(round2(init.high)));
  const [p, setP] = useState(init.prices.map((x) => String(round2(x))) as [string, string, string]);
  const [test, setTest] = useState(String(round2(init.test)));

  const T = num(total), H = num(high), P = p.map(num), X = num(test);
  const ready = T != null && H != null && X != null && P.every((v) => v != null);

  const rows = ready
    ? PLANS.map((pl) => {
        const amounts = pl.w.map((w) => T! * 10000 * w);
        const shares = amounts.reduce((a, amt, i) => a + amt / P[i]!, 0);
        const cost = (T! * 10000) / shares;
        const valueAtTest = shares * X!;
        return {
          ...pl, amounts, cost,
          costVsHigh: ((cost - H!) / H!) * 100,
          pnlTest: valueAtTest - T! * 10000,
          pnlTestPct: ((valueAtTest - T! * 10000) / (T! * 10000)) * 100,
          pnlHighPct: ((shares * H! - T! * 10000) / (T! * 10000)) * 100,
        };
      })
    : [];
  const best = rows.length ? Math.min(...rows.map((r) => r.cost)) : null;
  const labels = init.labels ?? ["階段 1", "階段 2", "階段 3"];

  const field = (label: string, value: string, set: (v: string) => void, sub?: string) => (
    <label className="tc-field">
      <span>{label}</span>
      <input inputMode="decimal" value={value} onChange={(e) => set(e.target.value)} />
      {sub && <em>{sub}</em>}
    </label>
  );

  return (
    <div className="tc">
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <div className="tc-title">{title}</div>
      <div className="tc-inputs">
        {field("投入總金額（萬）", total, setTotal)}
        {field("崩跌前高點", high, setHigh)}
        {p.map((v, i) => field(`${labels[i]}價格`, v, (s) => setP((old) => { const n = [...old] as [string, string, string]; n[i] = s; return n; }),
          H != null && P[i] != null ? `${pct(((P[i]! - H) / H) * 100)}` : undefined))}
        {field("試算：跌到", test, setTest, H != null && X != null ? pct(((X - H) / H) * 100) : undefined)}
      </div>

      {!ready ? <div className="tc-note">請輸入大於 0 的數字。</div> : (
        <div className="tc-rows">
          {rows.map((r) => (
            <div key={r.key} className={`tc-row ${r.cost === best ? "best" : ""}`}>
              <div className="tc-name">
                <b>{r.name}</b><span>{r.note}</span>
                {r.cost === best && <span className="tc-best">成本最低</span>}
              </div>
              <div className="tc-alloc">{r.amounts.map((a) => (a > 0 ? fmtWan(a) : "-")).join("／")}</div>
              <div className="tc-cell"><span>均價成本</span><b>{fmtP(r.cost)}</b><em>{pct(r.costVsHigh)}</em></div>
              <div className="tc-cell"><span>跌到 {fmtP(X!)}</span><b style={{ color: color(r.pnlTestPct) }}>{pct(r.pnlTestPct)}</b><em>{r.pnlTest < 0 ? "-" : "+"}{fmtWan(Math.abs(r.pnlTest))}</em></div>
              <div className="tc-cell"><span>回到高點</span><b style={{ color: color(r.pnlHighPct) }}>{pct(r.pnlHighPct)}</b></div>
            </div>
          ))}
        </div>
      )}
      <div className="tc-note">
        均價成本以實際買到的股數計算（總金額 ÷ 總股數），會比投影片 3-3K 以金額加權平均價格的簡化算法（78、72 元）略低。
        {note && <> {note}</>}
      </div>
    </div>
  );
}

const CSS = `
.tc { border:1px solid #e5e7eb; border-radius:12px; padding:14px 16px; margin:12px 0 16px; background:#fff; }
.tc-title { font-weight:800; color:#1e3a5f; font-size:15px; margin-bottom:10px; }
.tc-inputs { display:grid; grid-template-columns:repeat(auto-fit,minmax(100px,1fr)); gap:8px; }
.tc-field { display:flex; flex-direction:column; gap:2px; font-size:12px; color:#6b7280; min-width:0; }
.tc-field input { font-size:15px; font-weight:700; color:#111827; border:1px solid #d1d5db; border-radius:8px; padding:6px 8px;
  font-variant-numeric:tabular-nums; width:100%; box-sizing:border-box; }
.tc-field input:focus { outline:2px solid #93c5fd; border-color:#60a5fa; }
.tc-field em { font-style:normal; font-size:11px; color:#9ca3af; font-variant-numeric:tabular-nums; }
.tc-rows { margin-top:12px; border:1px solid #e5e7eb; border-radius:10px; overflow:hidden; }
.tc-row { display:grid; grid-template-columns:minmax(0,1.4fr) minmax(0,1.2fr) repeat(3,minmax(0,1fr)); gap:4px 12px; align-items:center;
  padding:9px 12px; border-top:1px solid #f1f5f9; font-size:13px; }
.tc-row:first-child { border-top:none; }
.tc-row.best { background:#fffbeb; }
.tc-name { display:flex; flex-direction:column; align-items:flex-start; }
.tc-name span { font-size:12px; color:#6b7280; }
.tc-name .tc-best { font-size:11px; font-weight:700; color:#b45309; background:#fef3c7; border-radius:999px; padding:0 8px; margin-top:2px; }
.tc-alloc { font-size:12px; color:#374151; font-variant-numeric:tabular-nums; }
.tc-cell { display:flex; flex-direction:column; font-variant-numeric:tabular-nums; }
.tc-cell span { font-size:11px; color:#9ca3af; }
.tc-cell b { font-size:15px; }
.tc-cell em { font-style:normal; font-size:11px; color:#6b7280; }
.tc-note { font-size:12px; color:#6b7280; margin-top:8px; line-height:1.6; }
@media (max-width:640px) {
  .tc-row { grid-template-columns:repeat(3,minmax(0,1fr)); }
  .tc-name { grid-column:1 / -1; flex-direction:row; flex-wrap:wrap; align-items:baseline; gap:2px 8px; }
  .tc-alloc { grid-column:1 / -1; }
}
`;
