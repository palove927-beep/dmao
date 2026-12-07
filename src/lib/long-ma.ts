// 個股頁的長週期均線位階（3-2D 技術面、3-3P／3-3Q 菱型配置、3-3I 三角型配置）。
// 以月 K 收盤（未還原）算兩年／五年／十年線；純計算，瀏覽器與伺服器共用。

export type MonthBar = { date: string; close: number };
export type LongDir = "up" | "flat" | "down";

export type LongLine = { label: string; months: number; ma: number | null; dir: LongDir | null };

export type LongMa = {
  price: number;
  lines: [LongLine, LongLine, LongLine]; // 兩年、五年、十年
  // 0：兩年線之上；1：兩年～五年線；2：五年～十年線（價值位階）；3：十年線以下
  stage: 0 | 1 | 2 | 3 | null;
  // 半年前就已經在五年線之下（3-2D：崩跌前就已跌破 5 年線，非常態只是跌更深）
  belowLongBefore: boolean;
};

const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const maAt = (c: number[], n: number, end = c.length) => (end >= n ? avg(c.slice(end - n, end)) : null);

// 均線方向：本月與上個月的均線相比，變化 0.1% 以內視為走平
function dirOf(c: number[], n: number): LongDir | null {
  const now = maAt(c, n), prev = maAt(c, n, c.length - 1);
  if (now == null || prev == null) return null;
  const r = ((now - prev) / prev) * 100;
  return r > 0.1 ? "up" : r < -0.1 ? "down" : "flat";
}

// monthly：由舊到新的月 K；最新一根若是本月，收盤以現價代替
export function longMa(monthly: MonthBar[], price: number, today = new Date()): LongMa | null {
  if (monthly.length === 0 || !(price > 0)) return null;
  const c = monthly.map((m) => m.close);
  if (monthly[monthly.length - 1].date.slice(0, 7) === today.toISOString().slice(0, 7)) c[c.length - 1] = price;
  const mk = (label: string, months: number): LongLine => ({ label, months, ma: maAt(c, months), dir: dirOf(c, months) });
  const lines: LongMa["lines"] = [mk("兩年線", 24), mk("五年線", 60), mk("十年線", 120)];
  const [y2, y5, y10] = lines.map((l) => l.ma);
  let stage: LongMa["stage"] = null;
  if (y2 != null && y5 != null && y10 != null) {
    // 五年線、十年線不一定是五年在上：價值位階取兩者之間
    const hi = Math.max(y5, y10), lo = Math.min(y5, y10);
    stage = price >= y2 && price >= hi ? 0 : price >= hi ? 1 : price >= lo ? 2 : 3;
  }
  const end6 = c.length - 6;
  const ma5Then = maAt(c, 60, end6);
  const belowLongBefore = y5 != null && price < y5 && ma5Then != null && c[end6 - 1] < ma5Then;
  return { price, lines, stage, belowLongBefore };
}

// 菱型（個股，3-3P／3-3Q）與三角型（指數型 ETF，3-3I）各階段的說明
export const STOCK_STAGES = [
  "尚未落入長均線，還不在菱型的配置區",
  "接近長均線（兩年線～價值位階之間），保持觀察",
  "落入 5～10 年線的價值位階：菱型第一批試單區",
  "跌破 5、10 年線：先確認是一次性失真還是結構性惡化",
] as const;

// 三角型的均線條件（只是 3-3N 兩個條件之一，另一個是下跌速度）
export const ETF_STAGES = [
  "兩年線之上，均線條件尚未到位",
  "兩年線～五年線：第一批（20%）的均線條件",
  "五年線～十年線：第二批（30%）的均線條件",
  "十年線以下：第三批（50%）的均線條件",
] as const;

// 長均位階本身（非課程指數型 ETF 用）
export const PLAIN_STAGES = ["兩年線之上", "兩年線～五年線之間", "五年線～十年線之間", "十年線以下"] as const;

// 3-1D 列出的指數型 ETF（三角型配置的對象）：全球 VT、美股 VTI／VOO／QQQ、台股 0050／006208
export const INDEX_ETFS = ["VT", "VTI", "VOO", "QQQ", "0050", "006208"] as const;
export type TickerKind = "index" | "otherEtf" | "stock";
// index：課程的指數型 ETF → 三角型；otherEtf：其他台股 ETF（高股息、債券、槓桿／反向、主題）→ 課程沒有對應配置；stock：個股 → 菱型
export function tickerKind(ticker: string): TickerKind {
  const t = ticker.toUpperCase();
  if ((INDEX_ETFS as readonly string[]).includes(t)) return "index";
  if (/^00\d{2,4}[A-Z]?$/.test(t)) return "otherEtf";
  return "stock";
}

// 3-3N 三角型觸發買進的兩個條件（同時看）：① 下跌速度（距崩跌前高點的跌幅）② 跌破越長期的均線
//   -30%：兩年～五年均線 → 投入 20%；-40%：五年～十年均線 → 投入 30%；-40% 以上：十年均線以下 → 第三批 50%
export const SPEED_STEPS = [-30, -40] as const;
// maStage：0 兩年線之上、1 兩年～五年、2 五年～十年、3 十年線以下；drawdown：距高點跌幅（%，負數）
// 回傳兩個條件都到的批次（0 = 還沒到第一批）
export function triangleBatch(maStage: 0 | 1 | 2 | 3, drawdown: number): 0 | 1 | 2 | 3 {
  if (drawdown <= SPEED_STEPS[1]) return maStage;
  if (drawdown <= SPEED_STEPS[0]) return Math.min(maStage, 1) as 0 | 1;
  return 0;
}
export const BATCH_TEXT = [
  "兩個條件尚未同時到位，還不到三角型第一批",
  "三角型第一批（投入 20%）：跌幅達 -30% 且落在兩年～五年線",
  "三角型第二批（投入 30%）：跌幅達 -40% 且落在五年～十年線",
  "三角型第三批（投入 50%）：跌幅超過 -40% 且在十年線以下",
] as const;

// 台股代號在 Yahoo 的寫法（上櫃 .TWO、上市 .TW）；美股原樣
export function yahooSymbols(ticker: string, isTpex: boolean): string[] {
  if (/^\d{4,6}[A-Z]?$/.test(ticker)) return isTpex ? [`${ticker}.TWO`, `${ticker}.TW`] : [`${ticker}.TW`, `${ticker}.TWO`];
  return [ticker.toUpperCase()];
}
