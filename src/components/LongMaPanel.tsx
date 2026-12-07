"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import TriangleCalc from "@/components/TriangleCalc";
import SignalChecks from "@/components/SignalChecks";
import { useMarketSnapshot } from "@/components/useJsonApi";
import { capTier, diamondSignals, triangleSignals, type MarketSnap, type SigItem, type Top100 } from "@/lib/macro-regime";
import {
  BATCH_TEXT, ETF_STAGES, PLAIN_STAGES, STOCK_STAGES, longMa, tickerKind, triangleBatch, type LongDir, type MonthBar,
} from "@/lib/long-ma";

const ARROW: Record<LongDir, string> = { up: "↑", flat: "→", down: "↓" };
const DIR_TEXT: Record<LongDir, string> = { up: "向上", flat: "走平", down: "向下" };

// 台股：100 元以上取整數、以下兩位小數；美股一律兩位小數
const fmt = (v: number | null | undefined, cur: "TWD" | "USD") => {
  if (v == null) return "-";
  const d = cur === "USD" || v < 100 ? 2 : 0;
  return v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
};
const pct = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;

// 個股頁：長週期均線位階＋菱型（個股）／三角型（指數型 ETF）分批參考價。
// 月線資料只開放給進階以上，沒有權限時整塊不顯示
export default function LongMaPanel({ ticker, price, short10, high1y, currency }: {
  ticker: string;
  price: number | null;
  short10: number | null; // 10 日均線（3-3Q 第三批「站回短均」）
  high1y: number | null; // 近一年最高收盤（三角型的下跌速度、試算的高點）
  currency: "TWD" | "USD";
}) {
  const [monthly, setMonthly] = useState<MonthBar[] | null>(null);
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/stock-longma/${encodeURIComponent(ticker)}`);
        if (cancelled) return;
        if (res.status === 401 || res.status === 403) { setHidden(true); return; }
        const j = await res.json();
        if (cancelled) return;
        if (j.ok) setMonthly(j.monthly); else setError(j.error ?? "讀取失敗");
      } catch {
        if (!cancelled) setError("讀取失敗");
      }
    })();
    return () => { cancelled = true; };
  }, [ticker]);

  const kind = tickerKind(ticker);
  const { snap, top, topError } = useMarketSnapshot(!hidden && kind !== "otherEtf");
  if (hidden) return null;
  const etf = kind === "index";
  const r = monthly && price != null ? longMa(monthly, price) : null;
  // 3-3N 下跌速度：距近一年最高收盤的跌幅
  const dd = r && high1y != null && high1y > 0 ? Math.min(0, ((r.price - high1y) / high1y) * 100) : null;
  const batch = etf && r?.stage != null && dd != null ? triangleBatch(r.stage, dd) : null;

  return (
    <div className="lm">
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <div className="lm-head">
        <span className="lm-title">長均位階{etf ? "・三角型配置" : kind === "stock" ? "・菱型配置" : ""}</span>
        <span className="lm-sub">月 K 收盤平均（未還原）</span>
      </div>
      {kind === "stock" && /^\d{4}$/.test(ticker) && <CapTier code={ticker} top={top} error={topError} />}
      {!r ? (
        <div className="lm-note">{error ?? "載入中…"}</div>
      ) : (
        <>
          <div className="lm-lines">
            {r.lines.map((l) => (
              <div key={l.label} className={`lm-line ${l.ma != null && r.price < l.ma ? "below" : ""}`}>
                <div className="lm-line-name">{l.label}{l.dir && <span title={`均線${DIR_TEXT[l.dir]}`}>{ARROW[l.dir]}</span>}</div>
                <div className="lm-line-ma">{l.ma != null ? fmt(l.ma, currency) : "資料不足"}</div>
                {l.ma != null && <div className="lm-line-dev">現價 {pct(((r.price - l.ma) / l.ma) * 100)}</div>}
              </div>
            ))}
          </div>

          {r.stage != null && etf && (
            <div className={`lm-stage s${batch ?? 0}`}>
              <div>① 下跌速度：距近一年高點 {dd != null ? pct(dd) : "-"}　② 均線：{ETF_STAGES[r.stage]}</div>
              <div><b>{batch != null ? BATCH_TEXT[batch] : "-"}</b></div>
            </div>
          )}
          {r.stage != null && !etf && (
            <div className={`lm-stage s${r.stage}`}>
              現價 {fmt(r.price, currency)}：{(kind === "stock" ? STOCK_STAGES : PLAIN_STAGES)[r.stage]}
            </div>
          )}
          {kind === "stock" && r.belowLongBefore && (
            <div className="lm-warn">半年前就已在五年線之下：崩跌前就已跌破 5 年線、非常態只是跌更深，可能本來就有問題（3-2D、2-2J）。「崩跌前」以半年前的月 K 判斷，為本站自訂。</div>
          )}

          {etf ? <EtfTable r={r} batch={batch} currency={currency} snap={snap} />
            : kind === "stock" ? <DiamondTable r={r} short10={short10} currency={currency} snap={snap} />
            : <div className="lm-warn">這檔不是課程列出的指數型 ETF（VT、VTI、VOO、QQQ、0050、006208）。高股息、債券、槓桿／反向、主題型 ETF，課程的三角型與菱型配置都不直接適用，這裡只列長均位階供參考（3-1D、3-3O）。</div>}

          {etf && r.lines.every((l) => l.ma != null) && (
            <TriangleCalc
              key={ticker}
              title="三角型試算：在兩年／五年／十年線分三批"
              init={{
                high: Math.max(high1y ?? r.price, r.price),
                prices: [r.lines[0].ma!, r.lines[1].ma!, r.lines[2].ma!],
                test: r.lines[2].ma! * 0.8,
                labels: ["兩年線", "五年線", "十年線"],
              }}
              note="高點預設為近一年最高收盤，三批價格預設為目前的兩年、五年、十年線。"
            />
          )}

          <div className="lm-note">
            {etf
              ? "指數型 ETF 越跌越買、底部最重（20／30／50）；下跌速度與跌破的長均要同時看（3-3N），每往下一批，都要對應到更極端的狀況。"
              : kind === "stock" ? "個股主力壓中段（20／50／30），避開不可測的最低點；第二批前要回頭用五大面向確認基本面加分項還在。" : ""}
            {etf ? "下跌速度用距近一年最高收盤計算；第二、三批課程都寫 -40%，本站依均線位置區分；「長週期均線到位」以跌破五年線、「三循環集中點」以加權落入冰水區認定，皆為本站自訂。" : ""}
            {kind === "stock" ? "四訊號的「長週期均線」以落入 5～10 年線或以下、「長均附近」以 5～10 年線之間（下緣再放寬 3%）認定，為本站自訂。" : ""}
            參考價只是位階；訊號取自<Link href="/macro">市場氛圍儀表板</Link>的現況。說明見
            <Link href="/atypical#s3-3">非常態投資筆記 3-3</Link>。
          </div>
        </>
      )}
    </div>
  );
}

type R = NonNullable<ReturnType<typeof longMa>>;

// 3-3P／3-3Q：菱型三批
function DiamondTable({ r, short10, currency, snap }: { r: R; short10: number | null; currency: "TWD" | "USD"; snap: MarketSnap | null }) {
  const y5 = r.lines[1].ma, y10 = r.lines[2].ma;
  const hi = y5 != null && y10 != null ? Math.max(y5, y10) : null;
  const lo = y5 != null && y10 != null ? Math.min(y5, y10) : null;
  const rows = [
    {
      batch: "第一批 20%", name: "試單、確認在場內",
      ref: hi != null ? `${fmt(hi, currency)} 以下` : "-",
      cond: "股價落入 5～10 年線的價值位階、一兩個訊號到位時，先投一小批",
      hit: hi != null && r.price <= hi,
    },
    {
      batch: "第二批 50%", name: "主力：風險已被把關、期望值高",
      ref: lo != null && hi != null ? `${fmt(lo, currency)} ～ ${fmt(hi, currency)}` : "-",
      cond: "長均附近又同時四訊號到位（長週期均線＆國安基金、融資維持率 < 140、VIX 40–60、連續沒有觀察類股），基本面加分項仍在；也可參考二手價（庫藏股均價、現增價）",
      hit: lo != null && hi != null && r.price <= hi && r.price >= lo * 0.97,
      sigs: snap ? diamondSignals(snap, r.stage) : undefined,
    },
    {
      batch: "第三批 30%", name: "回升確認",
      ref: short10 != null ? `站回 10 日均線 ${fmt(short10, currency)}` : "-",
      cond: "第二批投入超過一個月後，買進理由未改變，且價格高於前一批、站回短均",
      hit: false,
    },
  ];
  return <BatchTable rows={rows} hitLabel="價位到位" />;
}

// 3-3H／3-3I／3-3N：三角型三批（下跌速度＋跌破的長均，兩個條件同時看）
function EtfTable({ r, batch, currency, snap }: { r: R; batch: number | null; currency: "TWD" | "USD"; snap: MarketSnap | null }) {
  const sigs = snap ? triangleSignals(snap, r.stage) : null;
  const [y2, y5, y10] = r.lines.map((l) => l.ma);
  const rows = [
    { batch: "第一批 20%", name: "訊號浮現", ref: y2 != null ? `跌幅 -30%＋兩年線 ${fmt(y2, currency)} 以下` : "-", cond: "接近三循環集中點、VIX 升破 40、儀表板有一兩格亮起或市場開始恐慌", hit: batch === 1, sigs: sigs?.[0] },
    { batch: "第二批 30%", name: "續跌加碼", ref: y5 != null ? `跌幅 -40%＋五年線 ${fmt(y5, currency)} 以下` : "-", cond: "VIX 破 45、融資維持率殺破 140、觀察類股連續缺席", hit: batch === 2, sigs: sigs?.[1] },
    { batch: "第三批 50%", name: "恐慌極點", ref: y10 != null ? `跌幅 -40% 以上＋十年線 ${fmt(y10, currency)} 以下` : "-", cond: "儀表板五格幾乎全亮：長週期均線到位、融資維持率破 135、VIX 極端 50 以上、國安基金進場、三循環集中區", hit: batch === 3, sigs: sigs?.[2] },
  ];
  return <BatchTable rows={rows} />;
}

function BatchTable({ rows, hitLabel = "跌幅＋均線到位" }: { hitLabel?: string; rows: { batch: string; name: string; ref: string; cond: string; hit: boolean; sigs?: SigItem[] }[] }) {
  return (
    <div className="lm-batches">
      {rows.map((x) => (
        <div key={x.batch} className={`lm-batch ${x.hit ? "hit" : ""}`}>
          <div className="lm-b1"><b>{x.batch}</b><span className="lm-bname">{x.name}</span>{x.hit && <span className="lm-hit">{hitLabel}</span>}</div>
          <div className="lm-ref">{x.ref}</div>
          <div className="lm-cond">{x.cond}{x.sigs && <SignalChecks items={x.sigs} title="現況" />}</div>
        </div>
      ))}
    </div>
  );
}

const CSS = `
.lm { border:1px solid #e5e7eb; border-radius:12px; padding:14px 16px; margin:16px 0; background:#fff; }
.lm-head { display:flex; align-items:baseline; gap:10px; flex-wrap:wrap; margin-bottom:10px; }
.lm-title { font-weight:800; color:#1e3a5f; font-size:15px; }
.lm-sub { font-size:12px; color:#9ca3af; }
.lm-lines { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:8px; }
.lm-line { border:1px solid #e5e7eb; border-radius:10px; padding:8px 10px; background:#f9fafb; }
.lm-line.below { background:#eff6ff; border-color:#bfdbfe; }
.lm-line-name { font-size:12px; font-weight:700; color:#374151; display:flex; gap:6px; }
.lm-line-ma { font-size:16px; font-weight:800; font-variant-numeric:tabular-nums; }
.lm-line-dev { font-size:12px; color:#6b7280; font-variant-numeric:tabular-nums; }
.lm-stage { margin-top:10px; font-size:13px; border-radius:8px; padding:7px 10px; background:#f1f5f9; color:#1f2937; }
.lm-stage.s1 { background:#e0f2fe; } .lm-stage.s2 { background:#bae6fd; font-weight:600; } .lm-stage.s3 { background:#7dd3fc; font-weight:600; }
.lm-warn { margin-top:8px; font-size:13px; border-radius:8px; padding:7px 10px; background:#fef3c7; color:#92400e; }
.lm-batches { margin-top:10px; border:1px solid #e5e7eb; border-radius:10px; overflow:hidden; }
.lm-batch { display:grid; grid-template-columns:150px 170px minmax(0,1fr); gap:4px 12px; padding:9px 12px; border-top:1px solid #f1f5f9; font-size:13px; line-height:1.55; }
.lm-batch:first-child { border-top:none; }
.lm-batch.hit { background:#fffbeb; }
.lm-b1 { display:flex; flex-direction:column; align-items:flex-start; }
.lm-bname { font-size:12px; color:#6b7280; }
.lm-hit { display:inline-block; margin-top:3px; font-size:11px; font-weight:700; color:#b45309; background:#fef3c7; border-radius:999px; padding:0 8px; }
.lm-ref { font-weight:700; font-variant-numeric:tabular-nums; }
@media (max-width:600px) {
  .lm-batch { grid-template-columns:minmax(0,1fr); }
  .lm-b1 { flex-direction:row; flex-wrap:wrap; align-items:baseline; gap:2px 8px; }
}
.lm-cond { color:#374151; }
.lm-tier { font-size:13px; margin:-2px 0 10px; color:#1f2937; display:flex; flex-wrap:wrap; gap:2px 10px; align-items:baseline; }
.lm-tier b { color:#1e3a5f; }
.lm-tier span { font-size:12px; color:#6b7280; }
.lm-tier.na { color:#9ca3af; }
.lm-note { font-size:12px; color:#6b7280; margin-top:8px; line-height:1.6; }
.lm-note a { color:#1a56db; text-decoration:none; margin:0 4px; }
@media (max-width:480px) { .lm-line-ma { font-size:14px; } }
`;

// 3-2G 市值分層：上市＋上櫃普通股市值排名（與儀表板權值 100 大同一份名單）
function CapTier({ code, top, error }: { code: string; top: Top100 | null; error: string | null }) {
  if (!top) return error ? null : <div className="lm-tier na">市值分層讀取中…</div>;
  const s = top.stocks.find((x) => x.code === code);
  const t = capTier(s?.rank ?? null);
  return (
    <div className="lm-tier">
      <b>{s ? `市值第 ${s.rank} 名・` : ""}{t.label}</b>（3-2G 配置比重 {t.weight}）
      <span>可用選股邏輯（3-2J）：{t.logic}</span>
    </div>
  );
}
