// 3-1「市場氛圍儀表板」：水溫五區（定位）、長週期均線位階（位置）與五格警示燈。
// 純計算，伺服器（/api/macro）與瀏覽器（儀表板）共用。

import type { MacroQuote } from "@/lib/macro";
import { triangleBatch } from "@/lib/long-ma";

export type Dir = "up" | "flat" | "down";
export type WaterZone = "boil" | "hot" | "warm" | "cold" | "ice";

// 3-1G・3-1H 的五個水溫區
export const ZONES: Record<WaterZone, { label: string; color: string; meaning: string; rule: string }> = {
  boil: { label: "滾水區", color: "#dc2626", meaning: "右側非常態", rule: "三均線全部上揚，價格在長均之上（遠）" },
  hot: { label: "熱水區", color: "#ea580c", meaning: "偏高、市場主流", rule: "長均之上、中均向上、長均向上（短均貼近）" },
  warm: { label: "溫水區", color: "#16a34a", meaning: "回溫、盤整", rule: "貼近長均、短中均向上" },
  cold: { label: "冷水區", color: "#2563eb", meaning: "打底、嘗試回升", rule: "長均之下、中均向上、長均向下（短均貼近）" },
  ice: { label: "冰水區", color: "#7dd3fc", meaning: "左側非常態", rule: "三均線全部下彎、價格跌破長均線" },
};

export const ARROW: Record<Dir, string> = { up: "↑", flat: "→", down: "↓" };

// 均線方向：本根 K 棒的 10 均與上一根的 10 均比較，變化小於 0.1% 視為走平
const FLAT_PCT = 0.1;
// 「貼近長均」：價格與長均差距在 ±3% 以內；「遠」：高於長均 10% 以上
const NEAR_PCT = 3;
const FAR_PCT = 10;

export type MaLine = { ma: number; dir: Dir };
export type WaterTemp = {
  zone: WaterZone;
  price: number;
  short: MaLine; // 10 日均線（短循環）
  mid: MaLine; // 10 週均線（中循環）
  long: MaLine; // 10 月均線（長循環）
  devLong: number; // 價格相對長均（%）
  // 三條均線的方向是否符合 3-1H 該區的組合；不符合時（課程沒有定義的組合）依價格位置歸到最接近的一區
  exact: boolean;
  asOf: string;
};

type Row = { date: string; close: number };

const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

function ma10(closes: number[]): MaLine | null {
  if (closes.length < 11) return null;
  const ma = avg(closes.slice(-10));
  const prev = avg(closes.slice(-11, -1));
  const r = ((ma - prev) / prev) * 100;
  return { ma, dir: r > FLAT_PCT ? "up" : r < -FLAT_PCT ? "down" : "flat" };
}

// 週 K、月 K：每週（週一起算）、每月的最後一筆收盤；最新一根是進行中的週／月，收盤就是目前價格
const weekKey = (d: string) => {
  const t = Date.parse(`${d}T00:00:00Z`);
  const back = (new Date(t).getUTCDay() + 6) % 7;
  return new Date(t - back * 86400000).toISOString().slice(0, 10);
};
function resample(rows: Row[], key: (d: string) => string): number[] {
  const m = new Map<string, number>();
  for (const r of rows) m.set(key(r.date), r.close);
  return [...m.values()];
}

// 3-1G：短線 10 日均線、中線 10 週均線、長線 10 月均線，三條的方向加上價格位置判斷水溫
export function waterTemp(rows: Row[]): WaterTemp | null {
  if (rows.length === 0) return null;
  const short = ma10(rows.map((r) => r.close));
  const mid = ma10(resample(rows, weekKey));
  const long = ma10(resample(rows, (d) => d.slice(0, 7)));
  if (!short || !mid || !long) return null;
  const price = rows[rows.length - 1].close;
  const devLong = ((price - long.ma) / long.ma) * 100;
  const dirs = [short.dir, mid.dir, long.dir];
  // 3-1H：滾水、冰水是兩端（三均線同向）；熱、溫、冷看三條均線的方向組合＋價格位置
  //   熱水：短→ 中↑ 長↑，仍在長均之上；溫水：短↑ 中↑ 長→，貼近長均；冷水：短→ 中↑ 長↓，跌破長均
  //   「短→」是短均貼近、不限方向；「貼近長均」是 ±3% 以內（本站自訂）
  const [s, m, l] = dirs;
  let zone: WaterZone;
  let exact = true;
  if (dirs.every((d) => d === "down") && devLong < 0) zone = "ice";
  else if (dirs.every((d) => d === "up") && devLong >= FAR_PCT) zone = "boil";
  else if (Math.abs(devLong) < NEAR_PCT && s === "up" && m === "up" && l !== "down") zone = "warm";
  else if (devLong > 0 && m === "up" && l === "up") zone = "hot";
  else if (devLong < 0 && m === "up" && l === "down") zone = "cold";
  else {
    // 課程表格沒有的組合（例如中均向下但還沒全部下彎）：依價格位置歸到最接近的一區，並標示「方向不完全符合」
    exact = false;
    zone = devLong >= NEAR_PCT ? "hot" : devLong > -NEAR_PCT ? "warm" : "cold";
  }
  return { zone, price, short, mid, long, devLong, exact, asOf: rows[rows.length - 1].date };
}

// 3-3I：兩年／五年／十年均線（月 K）與三角型的分批位階
export type LongLines = {
  price: number;
  ma2y: number | null;
  ma5y: number | null;
  ma10y: number | null;
  // 0：兩年線之上；1：兩年～五年線（第一批 20%）；2：五年～十年線（第二批 30%）；3：十年線以下（第三批 50%）
  stage: 0 | 1 | 2 | 3 | null;
  // 3-3N 下跌速度：距近一年最高收盤的跌幅（%）；與均線位階同時到位的批次
  drawdown: number | null;
  batch: 0 | 1 | 2 | 3 | null;
};

export const STAGES = [
  { label: "兩年線之上", batch: "均線條件尚未到位" },
  { label: "兩年線～五年線", batch: "第一批（20%）的均線條件" },
  { label: "五年線～十年線", batch: "第二批（30%）的均線條件" },
  { label: "十年線以下", batch: "第三批（50%）的均線條件" },
] as const;

export function longLines(monthly: number[], price: number, high1y: number | null = null): LongLines {
  const ma = (n: number) => (monthly.length >= n ? avg(monthly.slice(-n)) : null);
  const ma2y = ma(24), ma5y = ma(60), ma10y = ma(120);
  let stage: LongLines["stage"] = null;
  if (ma2y != null && ma5y != null && ma10y != null) {
    stage = price >= ma2y ? 0 : price >= ma5y ? 1 : price >= ma10y ? 2 : 3;
  }
  const drawdown = high1y != null && high1y > 0 ? Math.min(0, ((price - high1y) / high1y) * 100) : null;
  const batch = stage != null && drawdown != null ? triangleBatch(stage, drawdown) : null;
  return { price, ma2y, ma5y, ma10y, stage, drawdown, batch };
}

export type Regime = { twii: WaterTemp | null; twoii: WaterTemp | null; lines: LongLines | null };
export type NsfState = { active: boolean; since: string | null };

// 上市＋上櫃的融資維持率（%）、融資餘額（億）、漲跌停家數（股票，不含權證）；一天一筆
// adv／dec／flat：上漲、下跌、持平家數（市場廣度，2-1L）；twiiChg：當天加權指數漲跌（%，由 /api/macro 依日線補上，不入庫）
export type ChipDay = {
  date: string; marginRatio: number | null; marginAmount: number | null; limitDown: number | null; limitUp: number | null;
  adv: number | null; dec: number | null; flat: number | null; twiiChg?: number | null;
};

// 2-1L 市場廣度收窄：「指數強、個股弱」——加權上漲，但下跌家數多於上漲家數
export const breadthWeak = (c: ChipDay) => c.twiiChg != null && c.twiiChg > 0 && c.adv != null && c.dec != null && c.dec > c.adv;

// 3-1J：融資維持率層級
export const MARGIN_TIERS = [
  { max: 130, label: "130% 以下", state: "強制斷頭、系統性賣壓", meaning: "最強反向布局點，需要極大勇氣", color: "#dc2626" },
  { max: 140, label: "140% 以下", state: "接近追繳區、多殺多風險升高", meaning: "重要布局窗口，條件越嚴勝率越高、次數越少", color: "#ea580c" },
  { max: 150, label: "150% 以下", state: "融資戶開始承壓", meaning: "開始關注、可準備", color: "#eab308" },
  // 課程只有「166% 以上」與「150% 以下」，中間這段為本站自訂
  { max: 166, label: "150～166%", state: "融資戶壓力不大（本站自訂區間）", meaning: "正常觀察", color: "#65a30d" },
  { max: Infinity, label: "166% 以上", state: "融資戶無壓力", meaning: "正常觀察，無特殊訊號", color: "#16a34a" },
] as const;
export const marginTier = (r: number) => MARGIN_TIERS.find((t) => r <= t.max)!;

// ② 權值 100 大（上市＋上櫃市值前 100 名）落入長均之下的比例（3-1I、3-1O：有 3–4 成落入長均之下）
// weightPct：跌破者的市值占這 100 檔總市值的比例
export type Top100Stock = {
  rank: number; code: string; name: string; market: "twse" | "tpex"; cap: number; // cap：市值（億）
  price: number | null; ma2y: number | null; ma5y: number | null; ma10y: number | null;
};
export type Top100Below = { n: number; count: number; pct: number | null; weightPct: number | null };
export type Top100 = { asOf: string; date: string; y2: Top100Below; y5: Top100Below; y10: Top100Below; stocks: Top100Stock[] };
export const TOP100_LIT_PCT = 30;

// ④ 連續無觀察類股（2-3T、3-1L）：編輯每個交易日手動標記當天有沒有觀察類股
export type NoWatchRecord = { date: string; none: boolean };
export type NoWatchStats = {
  streak: number; // 從最新一筆往回，連續標記「沒有」的天數
  month: number; // 本月（台灣時間）標記「沒有」的次數
  lastDate: string | null; // 最新一筆標記的日期
};

// records：新到舊
export function noWatchStats(records: NoWatchRecord[], today: string): NoWatchStats {
  let streak = 0;
  for (const r of records) {
    if (!r.none) break;
    streak++;
  }
  const ym = today.slice(0, 7);
  const month = records.filter((r) => r.none && r.date.startsWith(ym)).length;
  return { streak, month, lastDate: records[0]?.date ?? null };
}

// 3-1L：當月出現次數與對應動作
export function noWatchAction(month: number): string {
  if (month >= 5) return "第 5 次：當日配置（通常已是極端恐慌）";
  if (month === 4) return "第 4 次（課程未列，本站比照第 3 次）：保持追蹤，月底可以開始分批配置";
  if (month >= 3) return "第 3 次：保持追蹤，月底可以開始分批配置";
  if (month === 2) return "第 2 次：開始檢視要配置的 ETF 走勢與位階";
  if (month === 1) return "第 1 次：提高注意力";
  return "本月尚未出現";
}

// 亮燈門檻（本站自訂）：連續 3 天以上，或本月第 3 次以上
export const NO_WATCH_STREAK = 3;
export const NO_WATCH_MONTH = 3;
export const noWatchHot = (n: NoWatchStats | null) => !!n && (n.streak >= NO_WATCH_STREAK || n.month >= NO_WATCH_MONTH);

// 跌停家數「極端」的門檻（本站自訂，課程未給數字）：上市＋上櫃股票跌停 200 家以上
// （2025/4/8 為 770 家：上市 421、上櫃 349）
export const LIMIT_DOWN_EXTREME = 200;

export type Light = {
  no: string;
  name: string;
  on: boolean | null; // null：尚未納入
  value: string;
  detail: string;
};

const pct = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;

// ② 「接近」5 年線：5 年線上方 5% 以內（本站自訂，3-1O 只寫「接近或跌破」）
export const NEAR_5Y_PCT = 5;

// 櫃買與年線（240 日均線）
export function otcYear(q: Record<string, MacroQuote>): { price: number; ma: number; dev: number; below: boolean } | null {
  const o = q.twoii;
  if (o?.price == null || o.ma240 == null) return null;
  return { price: o.price, ma: o.ma240, dev: ((o.price - o.ma240) / o.ma240) * 100, below: o.price < o.ma240 };
}

// 3-3H 三角型、3-3P 菱型第二批要對照的市場訊號（取自儀表板現況）
export type MarketSnap = {
  zone: WaterZone | null; vix: number | null; ratio: number | null;
  noWatch: NoWatchStats | null; nsf: boolean | null; lit: number; judged: number;
};
export type SigItem = { label: string; hit: boolean | null; value: string };

export function marketSnap(
  regime: Regime | null, q: Record<string, MacroQuote>, chips: ChipDay[], nsf: NsfState | null, noWatch: NoWatchStats | null, lights: Light[],
): MarketSnap {
  return {
    zone: regime?.twii?.zone ?? null,
    vix: q.vix?.price ?? null,
    ratio: chips[0]?.marginRatio ?? null,
    noWatch,
    nsf: nsf ? nsf.active : null,
    lit: lights.filter((l) => l.on).length,
    judged: lights.filter((l) => l.on !== null).length,
  };
}

const sigVix = (s: MarketSnap, label: string, hit: (v: number) => boolean): SigItem =>
  ({ label, hit: s.vix == null ? null : hit(s.vix), value: s.vix == null ? "-" : `VIX ${s.vix.toFixed(2)}` });
const sigRatio = (s: MarketSnap, t: number): SigItem =>
  ({ label: `融資維持率 < ${t}%`, hit: s.ratio == null ? null : s.ratio < t, value: s.ratio == null ? "-" : `${s.ratio.toFixed(1)}%` });
const sigNoWatch = (s: MarketSnap, label: string): SigItem =>
  ({ label, hit: s.noWatch == null ? null : noWatchHot(s.noWatch), value: s.noWatch == null ? "-" : `連續 ${s.noWatch.streak} 天、本月 ${s.noWatch.month} 次` });
const sigNsf = (s: MarketSnap): SigItem =>
  ({ label: "國安基金進場", hit: s.nsf, value: s.nsf == null ? "-" : s.nsf ? "進場中" : "未進場" });
const sigIce = (s: MarketSnap, label: string): SigItem =>
  ({ label, hit: s.zone == null ? null : s.zone === "ice", value: s.zone == null ? "-" : `加權${ZONES[s.zone].label}` });
const sigLit = (s: MarketSnap, n: number, label: string): SigItem =>
  ({ label, hit: s.judged ? s.lit >= n : null, value: s.judged ? `${s.lit}/${s.judged} 格亮` : "-" });
const STAGE_TEXT = ["兩年線之上", "兩年～五年線", "五年～十年線", "十年線以下"] as const;

// 3-3H 三角型三批的訊號；maStage：標的本身的長均位階（「長週期均線到位」以跌破五年線認定，本站自訂）
export function triangleSignals(s: MarketSnap, maStage: 0 | 1 | 2 | 3 | null): [SigItem[], SigItem[], SigItem[]] {
  return [
    [sigIce(s, "接近三循環集中點（加權冰水區）"), sigVix(s, "VIX 升破 40", (v) => v > 40), sigLit(s, 1, "儀表板有一兩格亮起")],
    [sigVix(s, "VIX 破 45", (v) => v > 45), sigRatio(s, 140), sigNoWatch(s, "觀察類股連續缺席")],
    [
      sigLit(s, 4, "儀表板五格幾乎全亮（4 格以上）"),
      { label: "長週期均線到位（跌破五年線）", hit: maStage == null ? null : maStage >= 2, value: maStage == null ? "-" : STAGE_TEXT[maStage] },
      sigRatio(s, 135), sigVix(s, "VIX 極端 50 以上", (v) => v >= 50), sigNsf(s), sigIce(s, "三循環集中區（加權冰水區）"),
    ],
  ];
}

// 3-3P 菱型第二批的四個訊號：長週期均線＆國安基金、融資維持率 < 140、VIX 40–60、連續沒有觀察類股
export function diamondSignals(s: MarketSnap, maStage: 0 | 1 | 2 | 3 | null): SigItem[] {
  return [
    { label: "長週期均線（落入 5～10 年線或以下）", hit: maStage == null ? null : maStage >= 2, value: maStage == null ? "-" : STAGE_TEXT[maStage] },
    sigNsf(s), sigRatio(s, 140), sigVix(s, "VIX 40–60", (v) => v >= 40), sigNoWatch(s, "連續沒有觀察類股"),
  ];
}

// 3-2G 市值分層與配置比重；3-2J 各層可用的選股邏輯
export const CAP_TIERS = [
  { label: "前 50 大", weight: "50%", logic: "權值股（地基）、成長股（攻）、高殖利率股（守）、股價淨值 < 1（價值區間）" },
  { label: "51–100 大", weight: "30%", logic: "成長股（攻）、高殖利率股（守）、股價淨值 < 1（價值區間）" },
  { label: "100 大以後", weight: "20%", logic: "成長股（攻）、股價淨值 < 1（價值區間）" },
] as const;
export const capTier = (rank: number | null) => CAP_TIERS[rank == null ? 2 : rank <= 50 ? 0 : rank <= 100 ? 1 : 2];

// 3-1K：VIX 區間與 ETF 配置意義
export function vixTier(v: number): string {
  if (v > 60) return "極度罕見的崩跌：歷史級的配置窗口";
  if (v > 50) return "極端恐慌：分批配置的核心區間";
  if (v > 40) return "明顯恐慌：進入配置觀察區，可投第一批";
  if (v > 30) return "市場緊張氛圍：提高注意，尚未到配置區";
  return "未達 30，情緒面沒有亮燈";
}

// 3-1O 警示燈清單：① 定位 ② 位置 ③ 壓力 ④ 情緒 ⑤ 外部（官方）
export function marketLights(
  regime: Regime | null, q: Record<string, MacroQuote>, nsf: NsfState | null, chips: ChipDay[] = [], noWatch: NoWatchStats | null = null, top100: Top100 | null = null,
): Light[] {
  const tw = regime?.twii ?? null;
  const lines = regime?.lines ?? null;

  const l1: Light = tw
    ? {
        no: "①", name: "定位（水溫）", on: tw.zone === "ice",
        value: `加權 ${ZONES[tw.zone].label}`,
        detail: `短 ${ARROW[tw.short.dir]}・中 ${ARROW[tw.mid.dir]}・長 ${ARROW[tw.long.dir]}，距長均 ${pct(tw.devLong)}`,
      }
    : { no: "①", name: "定位（水溫）", on: null, value: "資料不足", detail: "需要約一年的加權指數日線" };

  // 「接近」5 年線：價格在 5 年線上方 5% 以內（本站自訂）；或權值 100 大有 3 成以上跌破 5 年線；
  // 或櫃買跌破年線（3-1I 加權和櫃買要同時看、3-1N 把「櫃買在年線之下」列在 ②；3-1O 未列，本站納入）
  const t5 = top100?.y5 ?? null;
  const topOn = t5?.pct != null && t5.pct >= TOP100_LIT_PCT;
  const topText = t5?.pct != null ? `權值 100 大 ${t5.count}/${t5.n} 檔（${t5.pct.toFixed(0)}%）在 5 年線下` : null;
  const near5 = lines?.ma5y != null && lines.price <= lines.ma5y * (1 + NEAR_5Y_PCT / 100);
  const otc = otcYear(q);
  const otcText = otc ? `櫃買${otc.below ? "跌破" : "在"}年線${otc.below ? "" : "之上"}（${pct(otc.dev)}）` : null;
  const l2: Light = lines?.ma5y != null || topText || otcText
    ? {
        no: "②", name: "位置（深度）", on: near5 || topOn || !!otc?.below,
        value: lines?.ma5y != null ? `距 5 年線 ${pct(((lines.price - lines.ma5y) / lines.ma5y) * 100)}` : (topText ?? otcText!),
        detail: [lines?.stage != null ? `加權在${STAGES[lines.stage].label}` : null, lines?.ma5y != null ? topText : null, otcText].filter(Boolean).join("；"),
      }
    : { no: "②", name: "位置（深度）", on: null, value: "資料不足", detail: "需要加權指數十年月線" };

  const c = chips[0] ?? null;
  const ratio = c?.marginRatio ?? null;
  const l3: Light = ratio != null
    ? { no: "③", name: "壓力（籌碼）", on: ratio <= 150, value: `融資維持率 ${ratio.toFixed(1)}%`, detail: `${marginTier(ratio).state}（${c!.date.slice(5)}）` }
    : { no: "③", name: "壓力（籌碼）", on: null, value: "資料不足", detail: "大盤融資維持率讀取失敗" };

  // 情緒：VIX 升破 30、跌停家數極端，或連續多日無觀察類股
  const vix = q.vix?.price ?? null;
  const down = c?.limitDown ?? null;
  const downHot = down != null && down >= LIMIT_DOWN_EXTREME;
  const downText = down != null ? `跌停 ${down} 家` : null;
  const nwHot = noWatchHot(noWatch);
  const nwText = noWatch && (noWatch.streak > 0 || noWatch.month > 0)
    ? `連續 ${noWatch.streak} 天無觀察類股（本月 ${noWatch.month} 次）`
    : noWatch ? "近期有觀察類股" : null;
  const vixOn = vix != null && vix > 30;
  const hot = [vixOn ? `VIX ${vix!.toFixed(2)}` : null, downHot ? downText : null, nwHot ? (noWatch!.streak >= NO_WATCH_STREAK ? `連續 ${noWatch!.streak} 天無觀察類股` : `本月第 ${noWatch!.month} 次無觀察類股`) : null].filter(Boolean);
  const l4: Light = vix != null || down != null || noWatch != null
    ? {
        no: "④", name: "情緒（廣度）", on: vixOn || downHot || nwHot,
        value: hot.length ? hot.join("・") : vix != null ? `VIX ${vix.toFixed(2)}` : downText ?? nwText ?? "-",
        detail: [
          vix != null ? `3-1K：${vixTier(vix)}` : "VIX 讀取失敗",
          !downHot ? downText : null,
          nwText,
        ].filter(Boolean).join("；"),
      }
    : { no: "④", name: "情緒（廣度）", on: null, value: "-", detail: "VIX、跌停家數讀取失敗" };

  // 費半、S&P 500、那斯達克近一個月同步下跌，且至少一項觸發 2-1 的急跌門檻（費半 -15%、S&P 500／那斯達克 -5%）
  const m = (k: string) => q[k]?.change1mPercent ?? null;
  const sox = m("sox"), spx = m("spx"), ixic = m("ixic");
  const intl = sox != null && spx != null && ixic != null;
  const intlWeak = intl && sox < 0 && spx < 0 && ixic < 0 && (sox <= -15 || spx <= -5 || ixic <= -5);
  const nsfOn = !!nsf?.active;
  const l5: Light = {
    no: "⑤", name: "外部（官方）", on: nsfOn || intlWeak,
    value: nsfOn ? `★ 國安基金進場中${nsf?.since ? `（${nsf.since} 起）` : ""}` : intlWeak ? "國際指數同步走弱" : "未亮燈",
    detail: intl ? `近一個月：費半 ${pct(sox)}・S&P 500 ${pct(spx)}・那斯達克 ${pct(ixic)}` : "國際指數讀取失敗",
  };
  return [l1, l2, l3, l4, l5];
}

// 3-1O：亮一格，提高警覺；亮三格、四格，才是非常態的強烈訊號
export function lightsVerdict(lit: number): { text: string; color: string } {
  if (lit >= 3) return { text: "非常態的強烈訊號", color: "#dc2626" };
  if (lit >= 1) return { text: "提高警覺", color: "#d97706" };
  return { text: "目前沒有亮燈", color: "#16a34a" };
}
