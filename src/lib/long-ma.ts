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

export const ETF_STAGES = [
  "兩年線之上，尚未進入三角型配置區",
  "兩年線～五年線：三角型第一批（投入 20%）的位階",
  "五年線～十年線：三角型第二批（投入 30%）的位階",
  "十年線以下：三角型第三批（投入 50%）的位階",
] as const;

export const isEtf = (ticker: string) => /^00\d{2,4}[A-Z]?$/.test(ticker);

// 台股代號在 Yahoo 的寫法（上櫃 .TWO、上市 .TW）；美股原樣
export function yahooSymbols(ticker: string, isTpex: boolean): string[] {
  if (/^\d{4,6}[A-Z]?$/.test(ticker)) return isTpex ? [`${ticker}.TWO`, `${ticker}.TW`] : [`${ticker}.TW`, `${ticker}.TWO`];
  return [ticker.toUpperCase()];
}
