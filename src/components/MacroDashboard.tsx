"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import MarketGauge from "@/components/MarketGauge";
import type { ChipDay, Regime } from "@/lib/macro-regime";
import { MACRO_INSTRUMENTS, macroSignals, type MacroGroup, type MacroQuote, type TipBlock, SIGNAL_SOURCES, shortDate } from "@/lib/macro";

type SignalLog = { date: string; signal_key: string; level: "alert" | "watch"; title: string; meaning: string };

// 2-1 總經：國際股市與金融市場的即時儀表板，並依課程門檻標出非常態訊號
const GROUPS: { key: MacroGroup; title: string }[] = [
  { key: "stocks", title: "國際股市（五層連動）" },
  { key: "taiwan", title: "台股內部" },
  { key: "markets", title: "股市以外的五個金融市場訊號" },
];

const pctColor = (v: number | null | undefined) =>
  v == null || v === 0 ? "#6b7280" : v > 0 ? "#dc2626" : "#15803d";
const fmtPct = (v: number | null | undefined) =>
  v == null ? "-" : `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;

// 「標題：內容」把冒號前的短標題加粗，跟筆記頁的寫法一致
function Line({ text }: { text: string }) {
  const m = text.match(/^([^：]{1,16})：(.+)$/);
  return <p>{m ? <><strong>{m[1]}：</strong>{m[2]}</> : text}</p>;
}

// 「?」說明：hover 或點一下（手機）顯示。說明框橫跨整個區塊（而不是單張卡片），表格才放得下；
// 垂直位置在 hover／focus 時依「?」的位置算出來，放在它的正下方
function placeTip(e: React.SyntheticEvent<HTMLDivElement>) {
  const help = e.currentTarget;
  const tip = help.querySelector<HTMLElement>(".mdb-tip");
  const parent = tip?.offsetParent as HTMLElement | null;
  if (!tip || !parent) return;
  const top = help.getBoundingClientRect().bottom - parent.getBoundingClientRect().top + 2;
  tip.style.top = `${top}px`;
}

function Help({ blocks, label }: { blocks: TipBlock[]; label: string }) {
  return (
    <div className="mdb-help" tabIndex={0} aria-label={`${label}的看點`} onMouseEnter={placeTip} onFocus={placeTip}>
      ?
      <div className="mdb-tip" role="tooltip">
        <div className="mdb-tip-head">{label}</div>
        {blocks.map((b, i) => (
          <div key={i} className="mdb-tip-block">
            <div className="mdb-tip-title">
              {b.title}<span className="mdb-tip-slide">{b.slide}</span>
            </div>
            {/* 依區塊內欄位的順序呈現：有的投影片先文字後表格，有的相反 */}
            {Object.keys(b).map((k) => {
              if (k === "lines") return b.lines!.map((l, j) => <Line key={`l${j}`} text={l} />);
              if (k === "table") return (
                <div key="t" className={`mdb-tip-tbl${b.table!.rows.every((r) => r[0].length <= 16) ? " bf" : ""}`}>
                  <table>
                    <thead><tr>{b.table!.head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
                    <tbody>{b.table!.rows.map((r, ri) => <tr key={ri}>{r.map((c, ci) => <td key={ci}>{c}</td>)}</tr>)}</tbody>
                  </table>
                </div>
              );
              return null;
            })}
          </div>
        ))}
      </div>
    </div>
  );
}


export type MacroTips = { tips: Record<string, TipBlock[]>; signal: TipBlock[] };

export function useMacroTips(): MacroTips | null {
  const [tips, setTips] = useState<MacroTips | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const json = await (await fetch("/api/macro/tips")).json();
        if (!cancelled && json.ok) setTips({ tips: json.tips, signal: json.signal });
      } catch {
        // 讀不到就不顯示「?」
      }
    })();
    return () => { cancelled = true; };
  }, []);
  return tips;
}

function Spark({ data, color }: { data: number[]; color: string }) {
  if (data.length < 2) return null;
  const w = 100, h = 28;
  const min = Math.min(...data), max = Math.max(...data);
  const span = max - min || 1;
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * w},${h - ((v - min) / span) * h}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" style={{ width: "100%", height: 28, display: "block" }} aria-hidden>
      <polyline points={pts} fill="none" stroke={color} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export default function MacroDashboard() {
  const [data, setData] = useState<Record<string, MacroQuote> | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [log, setLog] = useState<SignalLog[]>([]);
  const [signalDays, setSignalDays] = useState<string[]>([]);
  const [source, setSource] = useState<"supabase" | "yahoo" | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [regime, setRegime] = useState<Regime | null>(null);
  const [chips, setChips] = useState<ChipDay[]>([]);
  // 「?」說明是課程原文，登入後才從伺服器取得（不打包進公開的 JS）
  const tips = useMacroTips();

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const json = await (await fetch("/api/macro")).json();
        if (cancelled) return;
        if (json.ok) {
          setData(json.data); setUpdatedAt(json.updatedAt); setError(false);
          setLog(json.signals ?? []); setSignalDays(json.signalDays ?? []); setSource(json.source ?? null); setRegime(json.regime ?? null); setChips(json.chips ?? []);
        }
        else setError(true);
      } catch {
        if (!cancelled) setError(true);
      }
    };
    load();
    const t = setInterval(load, 5 * 60 * 1000);
    return () => { cancelled = true; clearInterval(t); };
  }, []);

  const signals = data ? macroSignals(data) : [];
  const y10 = data?.us10y?.price ?? null;
  const y2 = data?.ust2y?.price ?? null;

  return (
    <div className="mdb">
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <div className="mdb-head">
        <div>
          <div className="mdb-title">即時市場儀表板</div>
          <div className="mdb-sub">
            {updatedAt ? `更新於 ${new Date(updatedAt).toLocaleString("zh-TW")}・每 5 分鐘自動更新` : error ? "讀取失敗" : "載入中…"}
          </div>
        <Link href="/macro/compare" className="mdb-cmp">疊圖比較 →</Link>
        </div>
      </div>

      {data && <MarketGauge regime={regime} quotes={data} chips={chips} />}

      {data && (
        <div className="mdb-signals">
          <div className="mdb-gtitle mdb-gtitle-help">非常態訊號檢查 {tips && <Help label="非常態訊號的判斷門檻" blocks={tips.signal} />}</div>
          {signals.length === 0 ? (
            <div className="mdb-ok">目前沒有觸發 2-1 速查表中的非常態門檻。</div>
          ) : (
            <ul>
              {signals.map((s) => {
                // 訊號依據的市場最新一筆收盤日期（例如費半週一亞洲盤時仍是上週五）
                const asOf = (SIGNAL_SOURCES[s.key] ?? [])
                  .map((k) => data[k]?.asOf)
                  .filter((d): d is string => !!d)
                  .sort()
                  .at(-1);
                return (
                  <li key={s.title} className={s.level}>
                    <b>
                      {s.title}
                      {asOf && <span className="mdb-asof" title={`資料日期 ${asOf}`}>{shortDate(asOf)}</span>}
                    </b>
                    <span>{s.meaning}</span>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="mdb-note">「急跌／急漲」以約一個月（21 個交易日）的變化衡量；美元指數看點數，其餘看百分比。</div>
        </div>
      )}

      {GROUPS.map((g) => (
        <div key={g.key} className="mdb-group">
          <div className="mdb-gtitle">{g.title}</div>
          <div className="mdb-grid">
            {MACRO_INSTRUMENTS.filter((m) => m.group === g.key).map((m) => {
              const q = data?.[m.key];
              const digits = m.digits ?? 2;
              const up1m = q?.change1mPercent ?? null;
              return (
                <div key={m.key} className="mdb-card">
                  <div className="mdb-card-top">
                    <Link className="mdb-name" href={`/macro/${m.key}`} title={`前往 ${m.label} 走勢圖`}>{m.label}</Link>
                    {m.layer && <span className="mdb-layer">{m.layer}</span>}
                    {tips?.tips[m.key] && <Help label={m.label} blocks={tips.tips[m.key]} />}
                  </div>
                  <div className="mdb-price">
                    {q?.price != null ? q.price.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }) : "-"}
                    {q?.price != null && m.suffix}
                  </div>
                  <div className="mdb-chg">
                    <span style={{ color: pctColor(q?.changePercent) }}>今日 {fmtPct(q?.changePercent)}</span>
                    <span style={{ color: pctColor(up1m) }}>月 {m.key === "dxy" && q?.change1m != null ? `${q.change1m > 0 ? "+" : ""}${q.change1m.toFixed(2)} 點` : fmtPct(up1m)}</span>
                  </div>
                  <Spark data={q?.spark ?? []} color={pctColor(up1m)} />
                  {q?.ma240 != null && q.price != null && (m.group !== "markets") && (
                    <div className="mdb-ma">
                      {q.price >= q.ma240 ? "年線之上" : "年線之下"}
                      {q.ma240Rising != null && `・年線${q.ma240Rising ? "向上" : "向下"}`}
                      {q.ma480 != null && `・${q.price >= q.ma480 ? "兩年線之上" : "兩年線之下"}`}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {g.key === "markets" && y10 != null && y2 != null && (
            <div className="mdb-note">
              10 年－2 年利差：<b style={{ color: y10 - y2 < 0 ? "#dc2626" : "#15803d" }}>{(y10 - y2).toFixed(3)}%</b>
              {y10 - y2 < 0 ? "（倒掛）" : "（正斜率）"}；美債殖利率 2 年期取自美國財政部每日殖利率曲線。
            </div>
          )}
        </div>
      ))}
      <div className="mdb-gtitle">訊號紀錄（近一年）</div>
      {source === "yahoo" ? (
        <div className="mdb-note">尚未連上資料庫（請先在 Supabase 建立 macro_* 資料表），目前僅顯示即時數據，沒有訊號紀錄。</div>
      ) : (() => {
        const byDate = new Map<string, SignalLog[]>();
        for (const s of log) (byDate.get(s.date) ?? byDate.set(s.date, []).get(s.date)!).push(s);
        // 沒有訊號的日子也列出來，才看得出已經幾天沒有訊號
        const dates = [...new Set([...signalDays, ...byDate.keys()])].sort().reverse();
        if (dates.length === 0) return <div className="mdb-note">{data ? "近一年沒有觸發任何非常態訊號。" : "載入中…"}</div>;
        const quiet = dates.findIndex((d) => byDate.has(d));
        const shown = showAll ? dates : dates.slice(0, 15);
        return (
          <>
            <div className="mdb-note mdb-quiet">
              {quiet === 0 ? "最新一天有訊號。" : quiet < 0 ? `近一年 ${dates.length} 個交易日都沒有訊號。` : `已連續 ${quiet} 個交易日沒有訊號（上次：${dates[quiet]}）。`}
            </div>
            <div className="mdb-log">
              {shown.map((d) => (
                <div key={d} className={`mdb-log-row ${byDate.has(d) ? "" : "none"}`}>
                  <div className="mdb-log-date">{d}</div>
                  <div className="mdb-log-items">
                    {byDate.has(d)
                      ? byDate.get(d)!.map((s) => (
                          <span key={s.signal_key} className={`mdb-pill ${s.level}`} title={s.meaning}>{s.title} {shortDate(d)}</span>
                        ))
                      : <span className="mdb-log-none">無訊號</span>}
                  </div>
                </div>
              ))}
            </div>
            {dates.length > 15 && (
              <button className="mdb-more" onClick={() => setShowAll((v) => !v)}>
                {showAll ? "收合" : `顯示全部 ${dates.length} 天`}
              </button>
            )}
          </>
        );
      })()}

      <div className="mdb-note">資料來源：Yahoo Finance（櫃買指數：櫃買中心；美債 2 年期：美國財政部），每日收盤存於資料庫，延遲報價，僅供參考；台股慣例紅漲綠跌。點名稱可前往該項目的走勢圖頁面。</div>
    </div>
  );
}

const CSS = `
.mdb { border:1px solid #dbeafe; background:linear-gradient(180deg,#f8fbff,#fff); border-radius:12px; padding:16px; margin:6px 0 20px; }
.mdb-head { display:flex; justify-content:space-between; align-items:flex-start; gap:12px; flex-wrap:wrap; margin-bottom:12px; }
.mdb-cmp { font-size:13px; font-weight:600; color:#1a56db; text-decoration:none; border:1px solid #bfdbfe;
  background:#eff6ff; border-radius:8px; padding:6px 12px; white-space:nowrap; }
.mdb-cmp:hover { background:#dbeafe; }
.mdb-title { font-weight:800; color:#1e3a5f; font-size:16px; }
.mdb-sub { font-size:12px; color:#6b7280; }
.mdb-dot { display:inline-block; width:10px; height:10px; border-radius:50%; margin-right:6px; }
.mdb-gtitle { font-size:13px; font-weight:700; color:#1e3a5f; margin:14px 0 8px; }
.mdb-grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(170px,1fr)); gap:10px; }
.mdb-group { position:relative; }
.mdb-card { background:#fff; border:1px solid #e5e7eb; border-radius:10px; padding:10px 12px; }
.mdb-card-top { display:flex; align-items:center; gap:6px; }
.mdb-card-top .mdb-name { flex:1; min-width:0; }
.mdb-name { font-size:13px; font-weight:600; color:#1a56db; text-decoration:none; }
.mdb-name:hover { text-decoration:underline; }
.mdb-layer { font-size:11px; color:#1a56db; background:#eff6ff; border-radius:999px; padding:0 7px; white-space:nowrap; }
.mdb-price { font-size:18px; font-weight:800; font-variant-numeric:tabular-nums; margin:2px 0; }
.mdb-chg { display:flex; justify-content:space-between; gap:6px; font-size:12px; font-weight:600; font-variant-numeric:tabular-nums; margin-bottom:4px; }
.mdb-ma { font-size:11px; color:#6b7280; margin-top:4px; }
.mdb-signals ul { list-style:none; margin:0; padding:0; display:grid; gap:8px; }
.mdb-signals li { border-radius:8px; padding:8px 12px; display:flex; flex-direction:column; gap:2px; font-size:14px; }
.mdb-signals li.alert { background:#fee2e2; border:1px solid #fecaca; }
.mdb-signals li.watch { background:#fef3c7; border:1px solid #fde68a; }
.mdb-signals li span { font-size:13px; color:#374151; }
.mdb-signals li .mdb-asof { font-size:12px; font-weight:600; color:#6b7280; background:rgba(255,255,255,.7);
  border-radius:6px; padding:1px 8px; margin-left:8px; }
.mdb-ok { background:#dcfce7; border:1px solid #bbf7d0; border-radius:8px; padding:8px 12px; font-size:14px; color:#166534; }
.mdb-note { font-size:12px; color:#6b7280; margin-top:8px; }
.mdb-help { display:inline-flex; align-items:center; justify-content:center; width:16px; height:16px; margin-left:5px;
  border-radius:50%; background:#e5e7eb; color:#4b5563; font-size:11px; font-weight:800; cursor:help; vertical-align:1px; outline:none; flex-shrink:0; }
.mdb-help:hover, .mdb-help:focus { background:#1a56db; color:#fff; }
.mdb-tip { display:none; position:absolute; left:0; right:0; top:0; z-index:20; box-sizing:border-box;
  max-height:70vh; overflow-y:auto; background:#fff; color:#1f2937; border:1px solid #93c5fd; border-radius:12px;
  padding:14px 16px; box-shadow:0 12px 32px rgba(15,23,42,.2); font-size:14px; font-weight:400; line-height:1.7;
  text-align:left; cursor:default; }
.mdb-tip::before { content:""; position:absolute; left:0; right:0; top:-8px; height:8px; }
.mdb-tip-head { display:block; font-size:15px; font-weight:800; color:#1e3a5f; }
.mdb-tip-block { display:block; margin-top:12px; }
.mdb-tip-title { display:flex; align-items:center; gap:8px; font-weight:700; color:#1e3a5f; padding-left:10px;
  border-left:4px solid #1a56db; line-height:1.4; margin-bottom:6px; }
.mdb-tip-slide { font-size:11px; font-weight:600; color:#9ca3af; border:1px solid #e5e7eb; border-radius:6px; padding:0 6px; }
.mdb-tip p { margin:4px 0; }
.mdb-tip strong { color:#111827; }
.mdb-tip-tbl { display:block; overflow-x:auto; margin:8px 0; border:1px solid #e5e7eb; border-radius:10px; }
.mdb-tip-tbl table { width:100%; border-collapse:collapse; font-size:14px; }
.mdb-tip-tbl th { background:#f1f5f9; color:#1e3a5f; text-align:left; font-size:13px; padding:8px 12px; white-space:nowrap; }
.mdb-tip-tbl td { padding:8px 12px; border-top:1px solid #f1f5f9; vertical-align:top; }
.mdb-tip-tbl tbody tr:nth-child(even) td { background:#fafbfc; }
.mdb-tip-tbl.bf td:first-child { font-weight:600; color:#111827; }
.mdb-help:hover .mdb-tip, .mdb-help:focus .mdb-tip, .mdb-help:focus-within .mdb-tip { display:block; }
.mdb-signals { position:relative; }
.mdb-gtitle-help { display:flex; align-items:center; justify-content:space-between; }
.mdb-log { border:1px solid #e5e7eb; border-radius:10px; background:#fff; }
.mdb-log-row.none { padding-top:4px; padding-bottom:4px; }
.mdb-log-row.none .mdb-log-date { color:#9ca3af; }
.mdb-log-none { font-size:12px; color:#9ca3af; }
.mdb-quiet { margin:0 0 6px; font-weight:600; color:#374151; }
.mdb-log-row { display:flex; gap:12px; padding:8px 12px; border-top:1px solid #f1f5f9; align-items:flex-start; }
.mdb-log-row:first-child { border-top:none; }
.mdb-log-date { font-size:13px; font-weight:700; color:#374151; font-variant-numeric:tabular-nums; flex-shrink:0; width:88px; }
.mdb-log-items { display:flex; flex-wrap:wrap; gap:6px; }
.mdb-pill { font-size:12px; border-radius:999px; padding:2px 10px; }
.mdb-pill.alert { background:#fee2e2; color:#991b1b; }
.mdb-pill.watch { background:#fef3c7; color:#92400e; }
.mdb-more { margin-top:8px; font-size:13px; border:1px solid #d1d5db; background:#fff; border-radius:6px; padding:4px 12px; cursor:pointer; }
`;
