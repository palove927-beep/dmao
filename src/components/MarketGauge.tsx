"use client";

import { useEffect, useState } from "react";
import { useJsonApi, type NoWatchResp, type NsfResp } from "@/components/useJsonApi";
import SignalChecks from "@/components/SignalChecks";
import Link from "next/link";
import type { MacroQuote } from "@/lib/macro";
import {
  ARROW, LIMIT_DOWN_EXTREME, NEAR_5Y_PCT, marketSnap, otcYear, triangleSignals, MARGIN_TIERS, STAGES, ZONES, lightsVerdict, marginTier, marketLights, noWatchAction, noWatchHot, NO_WATCH_MONTH, NO_WATCH_STREAK, type ChipDay, breadthWeak, type Top100, TOP100_LIT_PCT, type Regime, type WaterTemp, type WaterZone,
} from "@/lib/macro-regime";
import { BATCH_TEXT } from "@/lib/long-ma";


const fmt = (v: number | null | undefined) => (v == null ? "-" : Math.round(v).toLocaleString("en-US"));
const pct = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
const todayTw = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
const ZONE_ORDER: WaterZone[] = ["boil", "hot", "warm", "cold", "ice"];

// 3-1「市場氛圍儀表板」：五格警示燈＋水溫五區＋長週期均線位階；國安基金、觀察類股由編輯手動標記
export default function MarketGauge({ regime, quotes, chips }: { regime: Regime | null; quotes: Record<string, MacroQuote>; chips: ChipDay[] }) {
  const { data: nsf, error: nsfError, busy, save } = useJsonApi<NsfResp>("/api/macro/nsf");
  const nw = useJsonApi<NoWatchResp>("/api/macro/nowatch");
  const top = useJsonApi<Top100>("/api/macro/top100");
  const [date, setDate] = useState(todayTw);
  const [open, setOpen] = useState<string | null>(null);
  // 彈出視窗：Esc 關閉、背景不捲動
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(null); };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [open]);

  const lights = marketLights(regime, quotes, nsf, chips, nw.data, top.data);
  const lit = lights.filter((l) => l.on).length;
  const judged = lights.filter((l) => l.on !== null).length;
  const verdict = lightsVerdict(lit);
  const lines = regime?.lines ?? null;
  const snap = marketSnap(regime, quotes, chips, nsf, nw.data, lights);
  const otc = otcYear(quotes);
  const tri = triangleSignals(snap, lines?.stage ?? null);

  // 點上方的燈號格，彈出該層的明細
  const boxes: Record<string, React.ReactNode> = {
    "①": (
        <div className="mg-box">
          <div className="mg-box-title">① 水溫：加權與櫃買同時看</div>
          <div className="mg-zones">
            {ZONE_ORDER.map((z) => (
              <span key={z} className="mg-zone" style={{ background: ZONES[z].color, color: zoneText(z) }} title={ZONES[z].rule}>{ZONES[z].label}</span>
            ))}
          </div>
          <Temp label="加權指數" t={regime?.twii ?? null} />
          <Temp label="櫃買指數" t={regime?.twoii ?? null} />
          <More>短線 10 日、中線 10 週、長線 10 月均線；方向為與上一根 K 棒的均線相比（變化 0.1% 以內視為走平）。中間三區依 3-1H 的方向組合判斷；課程表格沒有的組合依價格位置歸到最接近的一區並標示。「貼近長均」±3% 以內、滾水區高於長均 10% 以上，為本站自訂的數字。</More>
        </div>
    ),
    "②": (
        <div className="mg-box">
          <div className="mg-box-title">② 位置：加權的長週期均線</div>
          {lines ? (
            <>
              <table className="mg-tbl">
                <tbody>
                  {([["兩年線", lines.ma2y], ["五年線", lines.ma5y], ["十年線", lines.ma10y]] as const).map(([n, v]) => (
                    <tr key={n}>
                      <td>{n}</td>
                      <td>{fmt(v)}</td>
                      <td style={{ color: v != null && lines.price < v ? "#15803d" : "#dc2626" }}>
                        {v != null ? `距離 ${pct(((lines.price - v) / v) * 100)}` : "-"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {lines.stage != null && (
                <div className={`mg-stage s${lines.batch ?? 0}`}>
                  <div>
                    ① 下跌速度：距近一年高點 {lines.drawdown != null ? pct(lines.drawdown) : "-"}　
                    ② 均線：加權 {fmt(lines.price)} 在<b>{STAGES[lines.stage].label}</b>（{STAGES[lines.stage].batch}）
                  </div>
                  <div><b>{lines.batch != null ? BATCH_TEXT[lines.batch] : "-"}</b></div>
                </div>
              )}
              {otc && (
                <div className={`mg-otcline ${otc.below ? "on" : ""}`} title="3-1I：加權和櫃買要同時看。櫃買常比加權更早破年線，加權還沒跌、櫃買已破底，代表市場內部可能已經冷掉">
                  櫃買 {fmt(otc.price)}／年線 {fmt(otc.ma)}（{pct(otc.dev)}）：{otc.below ? "已跌破年線" : "在年線之上"}
                </div>
              )}
              <details className="mg-more mg-sigs">
                <summary>
                  3-3H 訊號
                  {tri.map((items, i) => (
                    <span key={i} className="mg-sigc">第{["一", "二", "三"][i]}批 <b>{items.filter((x) => x.hit).length}/{items.length}</b></span>
                  ))}
                </summary>
                {tri.map((items, i) => (
                  <SignalChecks key={i} items={items} title={["第一批 20%：訊號浮現", "第二批 30%：續跌加碼", "第三批 50%：恐慌極點"][i]} />
                ))}
              </details>
              <More>
                月 K 收盤平均（未還原）。三角型要兩個條件同時看（3-3N）：跌幅 -30%＋兩年～五年線 → 20%、-40%＋五年～十年線 → 30%、-40% 以上＋十年線以下 → 50%；分批間隔再用上面 3-3H 的訊號確認（3-3I：用速度、訊號和均線決定）。
                以下為本站自訂：下跌速度用「距近一年最高收盤」計算（課程寫「短期跌幅」、從崩跌前的高點起算）；第二、三批課程都寫 -40%，本站依均線位置區分；「接近」5 年線為 5 年線上方 {NEAR_5Y_PCT}% 以內；櫃買跌破年線也讓 ② 亮燈（3-1N 列在 ②，3-1O 未列）；「三循環集中點」以加權落入冰水區、「長週期均線到位」以跌破五年線、「五格幾乎全亮」以 4 格以上認定。
              </More>
            </>
          ) : <div className="mg-note">加權月線讀取失敗。</div>}
          <TopDepth top={top.data} error={top.error} />
        </div>
    ),
    "③": <Chips chips={chips} />,
    "④": (
      <>
        <Chips chips={chips} />
        <NoWatch api={nw} />
      </>
    ),
    "⑤": (
        <div className="mg-box">
          <div className="mg-box-title">⑤ 外部（官方）：國安基金（手動標記）</div>
          {nsf ? (
            <>
              <div className={`mg-nsf ${nsf.active ? "on" : ""}`}>
                {nsf.active ? <>★ 進場中<span>自 {nsf.since} 起</span></> : "目前未標記進場"}
              </div>
              {nsf.canEdit && (
                <div className="mg-nsf-edit">
                  <input type="date" value={date} max={todayTw()} onChange={(e) => setDate(e.target.value)} />
                  <button disabled={busy || !date} onClick={() => save({ date, active: true })}>記錄進場</button>
                  <button disabled={busy || !date} onClick={() => save({ date, active: false })}>記錄結束</button>
                </div>
              )}
              {nsf.records.length > 0 && (
                <ul className="mg-nsf-log">
                  {nsf.records.map((r) => (
                    <li key={r.date}>
                      <span>{r.date}</span>
                      <span className={r.active ? "in" : "out"}>{r.active ? "進場" : "結束"}</span>
                      {nsf.canEdit && (
                        <button className="mg-del" disabled={busy} title="刪除這筆紀錄"
                          onClick={() => { if (confirm(`刪除 ${r.date} 的紀錄？`)) save({ date: r.date, remove: true }); }}>×</button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <div className="mg-note">宣布進場代表「官方認定非常態」，不代表馬上大量投入，但它給了市場信心。{nsf.canEdit ? "" : "由編輯以上權限標記。"}</div>
            </>
          ) : <div className="mg-note">{nsfError ?? "載入中…"}</div>}
          {nsf && nsfError && <div className="mg-err">{nsfError}</div>}
          <div className="mg-note">
        ⑤ 國際指數「同步走弱」的門檻（費半、S&amp;P 500、那斯達克近一個月都下跌，且費半 -15% 或 S&amp;P 500／那斯達克 -5% 以上）為本站自訂，課程只寫「同步走弱」。判讀方式見
        <Link href="/atypical#s3-1">非常態投資筆記 3-1</Link>。
      </div>
        </div>
    ),
  };

  return (
    <div className="mg">
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <div className="mg-head">
        <div>
          <div className="mg-title">市場氛圍儀表板</div>
          <div className="mg-sub">依 3-1 五層警示燈判斷整體市場水溫；同時亮起的訊號越多，水溫越冷、期望值越正</div>
        </div>
        <div className="mg-verdict" style={{ borderColor: verdict.color, color: verdict.color }}>
          <b>{lit}</b> / {judged} 格亮燈・{verdict.text}
        </div>
      </div>

      <div className="mg-lights">
        {lights.map((l) => (
          <button key={l.no} type="button" className={`mg-light ${l.on === null ? "na" : l.on ? "on" : "off"}`} onClick={() => setOpen(l.no)}>
            <div className="mg-light-top"><span className="mg-lamp" />{l.no} {l.name}</div>
            <div className="mg-light-val">{l.value}</div>
            <div className="mg-light-detail">{l.detail}</div>
            <div className="mg-light-more">看明細 ›</div>
          </button>
        ))}
      </div>

      <div className="mg-hint">點燈號格看明細與說明</div>
      {open && (
        <div className="mg-modal" onClick={() => setOpen(null)}>
          <div className="mg-dialog" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <button className="mg-close" onClick={() => setOpen(null)} aria-label="關閉">×</button>
            {boxes[open]}
          </div>
        </div>
      )}
    </div>
  );
}

// ② 權值 100 大的真實深度（3-1I）：指數容易被台積電「美化」，看前 100 大有幾成落入長均之下
function TopDepth({ top, error }: { top: Top100 | null; error: string | null }) {
  const [open, setOpen] = useState(false);
  if (!top) return <div className="mg-top"><div className="mg-note">權值 100 大：{error ?? "計算中…（約需十幾秒）"}</div></div>;
  const rows = [["兩年線", top.y2], ["五年線", top.y5], ["十年線", top.y10]] as const;
  const below5 = top.stocks
    .filter((s) => s.price != null && s.ma5y != null && s.price < s.ma5y)
    .map((s) => ({ ...s, dev: ((s.price! - s.ma5y!) / s.ma5y!) * 100 }));
  return (
    <div className="mg-top">
      <div className="mg-top-title">權值 100 大落入長均之下</div>
      {rows.map(([label, b]) => (
        <div key={label} className="mg-top-row">
          <span className="mg-top-label">{label}之下</span>
          <span className="mg-top-bar">
            <i style={{ width: `${b.pct ?? 0}%`, background: label === "五年線" && (b.pct ?? 0) >= TOP100_LIT_PCT ? "#dc2626" : "#60a5fa" }} />
            {label === "五年線" && <em style={{ left: `${TOP100_LIT_PCT}%` }} />}
          </span>
          <span className="mg-top-val">
            <b>{b.count}</b>/{b.n} 檔{b.pct != null ? `・${b.pct.toFixed(0)}%` : ""}
            {b.weightPct != null && <small>市值 {b.weightPct.toFixed(0)}%</small>}
          </span>
        </div>
      ))}
      {below5.length > 0 && (
        <>
          <button className="mg-top-toggle" onClick={() => setOpen((v) => !v)}>
            {open ? "收起" : `看五年線之下的 ${below5.length} 檔`}
          </button>
          {open && (
            <div className="mg-top-list">
              {below5.map((s) => (
                <Link key={s.code} href={`/stock/${s.code}`}>
                  <span>{s.rank}</span>{s.name}{s.market === "tpex" && <i className="mg-otc">櫃</i>}<b>{pct(s.dev)}</b>
                </Link>
              ))}
            </div>
          )}
        </>
      )}
      <More>
        名單為上市＋上櫃普通股市值前 100 名（發行股數 × {top.date.slice(5).replace("-", "/")} 收盤，每天重排；前 100 大中上櫃 {top.stocks.filter((s) => s.market === "tpex").length} 檔），均線用月 K 收盤（未還原，與個股頁同一套）。五年線之下達 {TOP100_LIT_PCT}% 以上，② 亮燈（課程：3–4 成落入長均之下）；紅線為門檻。上市未滿五年者不計入。
      </More>
    </div>
  );
}

// ④ 連續無觀察類股（2-3T、3-1L），編輯每個交易日手動標記
function NoWatch({ api }: { api: ReturnType<typeof useJsonApi<NoWatchResp>> }) {
  const { data: d, error, busy, save } = api;
  const [date, setDate] = useState(todayTw);
  const hot = noWatchHot(d);
  const marked = d?.records.find((r) => r.date === date);
  return (
    <div className="mg-box">
      <div className="mg-box-title">④ 情緒（廣度）：觀察類股（手動標記）</div>
      {d ? (
        <>
          <div className="mg-nw">
            <div><span>連續無觀察類股</span><b className={d.streak >= NO_WATCH_STREAK ? "hot" : ""}>{d.streak}</b> 天</div>
            <div><span>本月出現次數</span><b className={d.month >= NO_WATCH_MONTH ? "hot" : ""}>{d.month}</b> 次</div>
          </div>
          <div className={`mg-nw-act ${hot ? "on" : ""}`}>{noWatchAction(d.month)}</div>
          {d.canEdit && (
            <div className="mg-nsf-edit">
              <input type="date" value={date} max={todayTw()} onChange={(e) => setDate(e.target.value)} />
              <button disabled={busy || !date} onClick={() => save({ date, none: true })}>沒有觀察類股</button>
              <button disabled={busy || !date} onClick={() => save({ date, none: false })}>有觀察類股</button>
              {marked && <span className="mg-nw-marked">已標記：{marked.none ? "沒有" : "有"}</span>}
            </div>
          )}
          {d.records.length > 0 ? (
            <ul className="mg-nsf-log">
              {d.records.map((r) => (
                <li key={r.date}>
                  <span>{r.date}</span>
                  <span className={r.none ? "in" : "out"}>{r.none ? "沒有觀察類股" : "有觀察類股"}</span>
                  {d.canEdit && (
                    <button className="mg-del" disabled={busy} title="刪除這筆紀錄"
                      onClick={() => { if (confirm(`刪除 ${r.date} 的紀錄？`)) save({ date: r.date, remove: true }); }}>×</button>
                  )}
                </li>
              ))}
            </ul>
          ) : <div className="mg-note">還沒有標記紀錄。</div>}
          <div className="mg-note">
            觀察類股：當天帶量突破、創短期新高的族群或個股。連續天數依標記紀錄計算（從最新一筆往回數），沒標記的交易日不計入；
            連續 {NO_WATCH_STREAK} 天以上或本月第 {NO_WATCH_MONTH} 次以上，④ 亮燈（本站門檻）。課程沒定義「一次」怎麼算，本站以標記一天「沒有」算一次。{d.canEdit ? "" : "由編輯以上權限標記。"}
          </div>
        </>
      ) : <div className="mg-note">{error ?? "載入中…"}</div>}
      {d && error && <div className="mg-err">{error}</div>}
    </div>
  );
}

// ③ 融資維持率（3-1J）、④ 跌停家數（3-1L）與市場廣度（2-1L）
function Chips({ chips }: { chips: ChipDay[] }) {
  const c = chips[0];
  const t = c?.marginRatio != null ? marginTier(c.marginRatio) : null;
  const withBreadth = chips.slice(0, 20).filter((d) => d.adv != null && d.dec != null && d.twiiChg != null);
  const weakDays = withBreadth.filter(breadthWeak).length;
  return (
    <div className="mg-box">
      <div className="mg-box-title">③ 壓力：融資維持率・④ 跌停家數・市場廣度</div>
      {!c ? <div className="mg-note">證交所資料讀取失敗。</div> : (
        <>
          <div className="mg-mr">
            <b style={{ color: t?.color }}>{c.marginRatio != null ? `${c.marginRatio.toFixed(1)}%` : "-"}</b>
            {t && <span>{t.state}：{t.meaning}</span>}
          </div>
          <div className="mg-tiers">
            {MARGIN_TIERS.slice(0, 3).map((x) => (
              <span key={x.max} className={t?.max === x.max ? "hit" : ""} style={{ borderColor: x.color, color: x.color }}>{x.label}</span>
            ))}
          </div>
          <table className="mg-tbl mg-chips">
            <thead><tr><th>日期</th><th>維持率</th><th>融資餘額</th><th>跌停／漲停</th><th>漲／跌家數</th></tr></thead>
            <tbody>
              {chips.slice(0, 8).map((d) => (
                <tr key={d.date}>
                  <td>{d.date.slice(5).replace("-", "/")}</td>
                  <td style={{ color: d.marginRatio != null ? marginTier(d.marginRatio).color : undefined }}>{d.marginRatio != null ? `${d.marginRatio.toFixed(1)}%` : "-"}</td>
                  <td>{d.marginAmount != null ? `${Math.round(d.marginAmount).toLocaleString("en-US")} 億` : "-"}</td>
                  <td>
                    <b style={{ color: d.limitDown != null && d.limitDown >= LIMIT_DOWN_EXTREME ? "#15803d" : undefined }}>{d.limitDown ?? "-"}</b>
                    {" ／ "}{d.limitUp ?? "-"}
                  </td>
                  <td className={breadthWeak(d) ? "mg-weak" : ""} title={d.twiiChg != null ? `加權 ${pct(d.twiiChg)}` : undefined}>
                    {d.adv != null && d.dec != null ? `${d.adv.toLocaleString("en-US")} ／ ${d.dec.toLocaleString("en-US")}` : "-"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {c.adv != null && c.dec != null && (
            <div className={`mg-breadth ${breadthWeak(c) ? "on" : ""}`}>
              <b>市場廣度（2-1L）</b>　{c.date.slice(5).replace("-", "/")} 上漲 {c.adv.toLocaleString("en-US")}・下跌 {c.dec.toLocaleString("en-US")}
              {c.flat != null && `・持平 ${c.flat.toLocaleString("en-US")}`} 家{c.twiiChg != null && `，加權 ${pct(c.twiiChg)}`}
              <div>
                {breadthWeak(c)
                  ? "指數漲、多數個股跌：「指數強、個股弱」，市場廣度收窄，是多頭末期或非常態將至的典型特徵。"
                  : c.twiiChg != null && c.twiiChg > 0 ? "指數漲、多數個股也漲，廣度正常。" : "今天指數沒有上漲，不適用「指數強、個股弱」的判斷。"}
                {withBreadth.length > 1 && ` 近 ${withBreadth.length} 個交易日中有 ${weakDays} 天「指數強、個股弱」。`}
              </div>
            </div>
          )}
          <More>
            上市＋上櫃股票，證交所、櫃買中心每日收盤後資料（融資約晚上 9 點更新）。維持率 = 個股融資餘額 × 收盤價 ÷ 融資金額（個股不含 ETF），
            與課程 2025/4/8 的 126%、4/9 的 122% 相符（本站算法為 127.6%、121.8%）。跌停家數不含權證，{LIMIT_DOWN_EXTREME} 家以上視為情緒極端（本站門檻）。
            漲跌家數為上市＋上櫃股票（含漲跌停）；「指數強、個股弱」以加權當天上漲、但下跌家數多於上漲家數判斷，為本站自訂的判法。
          </More>
        </>
      )}
    </div>
  );
}

// 長說明收合起來，點「說明」展開
function More({ label = "說明・本站自訂", children }: { label?: string; children: React.ReactNode }) {
  return (
    <details className="mg-more">
      <summary>{label}</summary>
      <div className="mg-note">{children}</div>
    </details>
  );
}

// 冷水區是淺藍底，字用深色；冰水區深藍底用白字
const zoneText = (z: WaterZone) => (z === "cold" ? "#0c4a6e" : "#fff");

function Temp({ label, t }: { label: string; t: WaterTemp | null }) {
  if (!t) return <div className="mg-temp"><b>{label}</b><span className="mg-note">資料不足</span></div>;
  const z = ZONES[t.zone];
  return (
    <div className="mg-temp">
      <div className="mg-temp-top">
        <b>{label}</b>
        <span className="mg-zone" style={{ background: z.color, color: zoneText(t.zone) }}>{z.label}</span>
        <span className="mg-temp-mean">{z.meaning}</span>
        {!t.exact && <span className="mg-temp-inexact" title={`3-1H：${z.rule}`}>方向不完全符合，依價格位置歸類</span>}
      </div>
      <div className="mg-temp-ma">
        <span>短 {ARROW[t.short.dir]} {fmt(t.short.ma)}</span>
        <span>中 {ARROW[t.mid.dir]} {fmt(t.mid.ma)}</span>
        <span>長 {ARROW[t.long.dir]} {fmt(t.long.ma)}</span>
        <span>距長均 <b style={{ color: t.devLong < 0 ? "#15803d" : "#dc2626" }}>{pct(t.devLong)}</b></span>
      </div>
    </div>
  );
}

const CSS = `
.mg-hint { font-size:12px; color:#9ca3af; margin-top:6px; text-align:right; }
.mg-modal { position:fixed; inset:0; z-index:1000; background:rgba(15,23,42,.45); display:flex; align-items:flex-start; justify-content:center; padding:5vh 16px; overflow-y:auto; }
.mg-dialog { position:relative; width:100%; max-width:560px; background:#fff; border-radius:14px; padding:16px; box-shadow:0 20px 50px rgba(15,23,42,.3); display:grid; gap:12px; }
.mg-dialog .mg-box { border:none; padding:0; margin:0; box-shadow:none; background:none; }
.mg-dialog .mg-box + .mg-box { border-top:1px solid #e5e7eb; padding-top:12px; }
.mg-dialog .mg-box-title { padding-right:36px; }
.mg-close { position:absolute; top:10px; right:12px; width:30px; height:30px; border:none; background:#f1f5f9; border-radius:50%; font-size:18px; line-height:1; cursor:pointer; color:#374151; }
.mg-close:hover { background:#e2e8f0; }

.mg-otcline { margin-top:8px; font-size:13px; border-radius:8px; padding:6px 10px; background:#f1f5f9; color:#374151; }
.mg-otcline.on { background:#dcfce7; color:#166534; font-weight:600; }
.mg-more { margin-top:8px; }
.mg-more > summary { cursor:pointer; font-size:12px; color:#1a56db; list-style:none; display:flex; flex-wrap:wrap; gap:4px 10px; align-items:baseline; }
.mg-more > summary::-webkit-details-marker { display:none; }
.mg-more > summary::before { content:"▸"; color:#9ca3af; }
.mg-more[open] > summary::before { content:"▾"; }
.mg-more > .mg-note { margin-top:4px; }
.mg-sigs > summary { font-weight:700; color:#1e3a5f; }
.mg-sigc { font-weight:600; color:#6b7280; }
.mg-sigc b { color:#166534; }

.mg { border:1px solid #e5e7eb; background:#fff; border-radius:12px; padding:14px; margin:0 0 14px; }
.mg-head { display:flex; justify-content:space-between; align-items:flex-start; gap:10px; flex-wrap:wrap; margin-bottom:10px; }
.mg-title { font-weight:800; color:#1e3a5f; font-size:15px; }
.mg-sub { font-size:12px; color:#6b7280; }
.mg-verdict { border:2px solid; border-radius:999px; padding:3px 12px; font-size:13px; font-weight:700; white-space:nowrap; }
.mg-verdict b { font-size:16px; }
.mg-mr { display:flex; align-items:baseline; gap:10px; flex-wrap:wrap; }
.mg-mr b { font-size:22px; font-variant-numeric:tabular-nums; }
.mg-mr span { font-size:13px; color:#374151; }
.mg-tiers { display:flex; gap:6px; flex-wrap:wrap; margin:6px 0 4px; }
.mg-tiers span { font-size:11px; border:1px solid; border-radius:999px; padding:0 8px; opacity:.55; }
.mg-tiers span.hit { opacity:1; font-weight:700; }
.mg-chips th { font-size:11px; color:#9ca3af; font-weight:400; text-align:left; }
.mg-nw { display:flex; gap:18px; flex-wrap:wrap; font-size:13px; color:#374151; }
.mg-nw span { display:block; font-size:11px; color:#9ca3af; }
.mg-nw b { font-size:22px; font-variant-numeric:tabular-nums; margin-right:2px; }
.mg-nw b.hot { color:#dc2626; }
.mg-nw-act { margin-top:6px; font-size:13px; border-radius:8px; padding:6px 10px; background:#f1f5f9; color:#1f2937; }
.mg-nw-act.on { background:#fef2f2; color:#b91c1c; font-weight:600; }
.mg-nw-marked { font-size:12px; color:#6b7280; align-self:center; }
.mg-top { margin-top:10px; border-top:1px dashed #e5e7eb; padding-top:8px; }
.mg-top-title { font-size:13px; font-weight:700; color:#374151; margin-bottom:4px; }
.mg-top-row { display:grid; grid-template-columns:72px minmax(0,1fr) auto; gap:8px; align-items:center; font-size:12px; padding:3px 0; }
.mg-top-label { color:#374151; }
.mg-top-bar { position:relative; height:10px; background:#f1f5f9; border-radius:999px; overflow:hidden; }
.mg-top-bar i { position:absolute; left:0; top:0; bottom:0; border-radius:999px; }
.mg-top-bar em { position:absolute; top:-2px; bottom:-2px; width:2px; background:#dc2626; }
.mg-top-val { font-variant-numeric:tabular-nums; white-space:nowrap; }
.mg-top-val b { font-size:14px; }
.mg-top-val small { color:#9ca3af; margin-left:6px; font-size:11px; }
.mg-top-toggle { margin-top:6px; font-size:12px; border:1px solid #d1d5db; background:#fff; border-radius:6px; padding:2px 10px; cursor:pointer; color:#1a56db; }
.mg-top-list { display:grid; grid-template-columns:repeat(auto-fill,minmax(130px,1fr)); gap:2px 10px; margin-top:6px; font-size:12px; }
.mg-top-list a { display:flex; gap:6px; align-items:baseline; color:#1f2937; text-decoration:none; padding:2px 0; }
.mg-top-list a span { color:#9ca3af; font-size:11px; min-width:20px; text-align:right; }
.mg-otc { font-style:normal; font-size:10px; color:#7c3aed; border:1px solid #c4b5fd; border-radius:4px; padding:0 3px; }
.mg-top-list a b { margin-left:auto; color:#15803d; font-weight:600; font-variant-numeric:tabular-nums; }
.mg-temp-inexact { font-size:11px; color:#b45309; background:#fef3c7; border-radius:999px; padding:0 8px; }
.mg-weak { color:#b45309; font-weight:700; }
.mg-breadth { margin-top:8px; font-size:13px; border-radius:8px; padding:7px 10px; background:#f1f5f9; color:#1f2937; line-height:1.6; }
.mg-breadth.on { background:#fef3c7; color:#92400e; }
.mg-lights { display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:8px; }
.mg-light { border:1px solid #e5e7eb; border-radius:10px; padding:8px 10px; background:#f9fafb; text-align:left; font:inherit; color:inherit; cursor:pointer; display:flex; flex-direction:column; }
.mg-light:hover { border-color:#93c5fd; box-shadow:0 2px 8px rgba(30,58,95,.08); }
.mg-light-more { margin-top:auto; padding-top:4px; font-size:11px; color:#1a56db; }
.mg-light.on { background:#fef2f2; border-color:#fca5a5; }
.mg-light.na { border-style:dashed; }
.mg-light-top { display:flex; align-items:center; gap:6px; font-size:13px; font-weight:700; color:#1e3a5f; }
.mg-lamp { width:12px; height:12px; border-radius:50%; background:#d1d5db; flex-shrink:0; }
.mg-light.on .mg-lamp { background:#dc2626; box-shadow:0 0 0 3px #fecaca; }
.mg-light.na .mg-lamp { background:transparent; border:2px dashed #d1d5db; box-sizing:border-box; }
.mg-light-val { font-size:14px; font-weight:700; margin-top:4px; font-variant-numeric:tabular-nums; }
.mg-light.na .mg-light-val { color:#9ca3af; }
.mg-light-detail { font-size:12px; color:#6b7280; line-height:1.5; margin-top:2px; }
.mg-box { border:1px solid #e5e7eb; border-radius:10px; padding:10px 12px; min-width:0; }
.mg-box-title { font-size:13px; font-weight:700; color:#1e3a5f; margin-bottom:8px; }
.mg-zones { display:flex; gap:4px; flex-wrap:wrap; margin-bottom:8px; }
.mg-zone { color:#fff; font-size:11px; font-weight:700; border-radius:999px; padding:1px 8px; white-space:nowrap; }
.mg-temp { border-top:1px solid #f1f5f9; padding:6px 0; }
.mg-temp-top { display:flex; align-items:center; gap:8px; flex-wrap:wrap; font-size:14px; }
.mg-temp-mean { font-size:12px; color:#6b7280; }
.mg-temp-ma { display:flex; gap:4px 12px; flex-wrap:wrap; font-size:12px; color:#374151; margin-top:4px; font-variant-numeric:tabular-nums; }
.mg-tbl { width:100%; border-collapse:collapse; font-size:13px; font-variant-numeric:tabular-nums; }
.mg-tbl td { padding:4px 6px; border-top:1px solid #f1f5f9; }
.mg-tbl td:first-child { font-weight:600; color:#374151; }
.mg-stage { margin-top:8px; font-size:13px; border-radius:8px; padding:6px 10px; background:#f1f5f9; }
.mg-stage.s1 { background:#e0f2fe; } .mg-stage.s2 { background:#bae6fd; } .mg-stage.s3 { background:#7dd3fc; }
.mg-nsf { font-size:15px; font-weight:700; color:#6b7280; }
.mg-nsf.on { color:#b91c1c; }
.mg-nsf span { font-size:12px; font-weight:400; color:#6b7280; margin-left:8px; }
.mg-nsf-edit { display:flex; gap:6px; flex-wrap:wrap; margin-top:8px; }
.mg-nsf-edit input { font-size:13px; border:1px solid #d1d5db; border-radius:6px; padding:3px 6px; }
.mg-nsf-edit button { font-size:13px; border:1px solid #d1d5db; background:#fff; border-radius:6px; padding:3px 10px; cursor:pointer; }
.mg-nsf-edit button:first-of-type { border-color:#fca5a5; color:#b91c1c; }
.mg-nsf-edit button:disabled { opacity:.5; cursor:default; }
.mg-nsf-log { list-style:none; margin:8px 0 0; padding:0; font-size:12px; }
.mg-nsf-log li { display:flex; gap:10px; align-items:center; padding:2px 0; font-variant-numeric:tabular-nums; }
.mg-nsf-log .in { color:#b91c1c; font-weight:600; } .mg-nsf-log .out { color:#6b7280; }
.mg-del { border:none; background:none; color:#9ca3af; cursor:pointer; font-size:14px; padding:0 4px; }
.mg-del:hover { color:#dc2626; }
.mg-note { font-size:12px; color:#6b7280; margin-top:8px; line-height:1.6; }
.mg-note a { color:#1a56db; text-decoration:none; margin:0 4px; }
.mg-err { font-size:12px; color:#dc2626; margin-top:6px; }
`;
