// 總經儀表板的資料存取：Yahoo 日線 → Supabase（macro_prices），並逐日記錄非常態訊號。
// 每次 /api/macro 執行時都會補齊：
//   - 價格：保留至少兩年（不滿兩年就往前補）；並從最後一筆日期往後補到今天（中間幾天沒開也會一次補齊）
//   - 訊號：從最後檢查過的日期往後逐日重算；最近 3 天每次都重算，盤中數字收盤後會被更正
import { getSupabase } from "@/lib/supabase";
import { fetchAllRows } from "@/lib/supabase-paginate";
import type { ChipDay } from "@/lib/macro-regime";
import { MACRO_INSTRUMENTS, SIGNAL_SOURCES, buildQuote, macroSignals, type MacroQuote, type MacroSignal } from "@/lib/macro";

const UA = { "User-Agent": "Mozilla/5.0" };
const DAY = 24 * 3600 * 1000;
const RECHECK_DAYS = 3;
// 兩年均線需要約 480 個交易日，讀回最近約 2.2 年
const HISTORY_DAYS = 800;

export type PriceRow = { key: string; date: string; close: number };
export type LivePrice = Record<string, number | null>;

type YahooResult = { live: number | null; rows: PriceRow[] };

async function fetchYahoo(key: string, symbol: string, query: string): Promise<YahooResult> {
  const res = await fetch(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?${query}&interval=1d`,
    { headers: UA, cache: "no-store", signal: AbortSignal.timeout(8000) },
  );
  if (!res.ok) throw new Error(`Yahoo ${symbol} ${res.status}`);
  const r = (await res.json())?.chart?.result?.[0];
  const ts: number[] = r?.timestamp ?? [];
  const closes: unknown[] = r?.indicators?.quote?.[0]?.close ?? [];
  // 時間戳加上交易所時差，日期才會落在當地的交易日。
  // 再多加 6 小時：Yahoo 只給「現在」的時差，外匯（如 TWD=X）在英國夏令時間時，
  // 日線時間戳是前一天 23:00 UTC，不加的話整個夏天都會被記到前一天、週五被併掉。
  // 日線時間戳都落在當地開盤時段，加 6 小時不會讓其他市場跨到隔天。
  const offset: number = (r?.meta?.gmtoffset ?? 0) + 6 * 3600;
  const rows: PriceRow[] = [];
  ts.forEach((t, i) => {
    const c = closes[i];
    if (typeof c === "number" && Number.isFinite(c) && c > 0) {
      rows.push({ key, date: new Date((t + offset) * 1000).toISOString().slice(0, 10), close: c });
    }
  });
  const live = r?.meta?.regularMarketPrice;
  return { live: typeof live === "number" && Number.isFinite(live) ? live : null, rows };
}

// 櫃買指數：櫃買中心按月查詢（民國年），Yahoo 只有當日一筆、沒有歷史。
// 櫃買中心收盤後才有當天資料，盤中的現價改用證交所 MIS 即時報價補上（見 withMisIntraday）。
async function fetchTpexIndex(key: string, from: Date): Promise<YahooResult> {
  const months: { y: number; m: number }[] = [];
  const end = new Date();
  for (let d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1)); d <= end; d.setUTCMonth(d.getUTCMonth() + 1)) {
    months.push({ y: d.getUTCFullYear(), m: d.getUTCMonth() + 1 });
  }
  const rows: PriceRow[] = [];
  // 一次 3 個月，避免對櫃買中心同時發太多請求
  for (let i = 0; i < months.length; i += 3) {
    const results = await Promise.all(months.slice(i, i + 3).map(async ({ y, m }) => {
      try {
      const res = await fetch(
        `https://www.tpex.org.tw/web/stock/iNdex_info/inxh/Inx_result.php?l=zh-tw&d=${y - 1911}/${String(m).padStart(2, "0")}&o=json`,
        { headers: UA, cache: "no-store", signal: AbortSignal.timeout(8000) },
      );
      // 單月失敗（櫃買中心偶爾擋連續請求）就跳過這個月，不讓整段作廢；下次執行會再補
      if (!res.ok) return [];
      const json = await res.json().catch(() => null);
      const data: string[][] = json?.tables?.[0]?.data ?? [];
      return data.map((r) => ({ key, date: r[0].replace(/\//g, "-"), close: Number(String(r[4]).replace(/,/g, "")) }));
      } catch {
        return [];
      }
    }));
    for (const r of results.flat()) if (r.close > 0 && /^\d{4}-\d{2}-\d{2}$/.test(r.date)) rows.push(r);
  }
  // 盤中：櫃買中心的日資料收盤後才有，以證交所即時價補上今天
  return withMisIntraday(key, "otc_o00", { live: rows.at(-1)?.close ?? null, rows });
}

// 證交所 MIS 即時指數（otc_o00 櫃買、tse_t00 加權）。
// 偶爾回「因為安全性考量」的擋頁（非 JSON），跟 /api/stock 一樣重試幾次；都失敗回 null
export type MisIndex = { date: string; close: number; open: number | null; high: number | null; low: number | null; yesterday: number | null };

export async function fetchMisIndex(code: "otc_o00" | "tse_t00"): Promise<MisIndex | null> {
  const ex = code.startsWith("otc") ? "otc" : "tse";
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 500 * attempt));
      const res = await fetch(`https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=${ex}_${code.slice(4)}.tw&json=1&delay=0`, {
        headers: UA, cache: "no-store", signal: AbortSignal.timeout(5000),
      });
      const x = (await res.json())?.msgArray?.[0];
      const z = Number(x?.z);
      const d = String(x?.d ?? "");
      if (!(z > 0) || !/^\d{8}$/.test(d)) return null;
      const n = (v: unknown) => { const x = Number(v); return x > 0 ? x : null; };
      return { date: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`, close: z, open: n(x?.o), high: n(x?.h), low: n(x?.l), yesterday: n(x?.y) };
    } catch {
      // 被擋或逾時：重試
    }
  }
  return null;
}

// 以證交所即時價當作今天的數字（取代同一天的那筆）；抓不到就維持原本的日資料。
// 盤中寫入的今天數字，下次執行從最後一筆前一天起重抓，會被正式收盤價覆蓋
async function withMisIntraday(key: string, code: "otc_o00" | "tse_t00", r: YahooResult): Promise<YahooResult> {
  const mis = await fetchMisIndex(code);
  if (!mis) return r;
  const rows = [...r.rows];
  const last = rows.at(-1)?.date;
  if (last && mis.date < last) return r;
  if (last === mis.date) rows.pop();
  rows.push({ key, date: mis.date, close: mis.close });
  return { live: mis.close, rows };
}


// 美國財政部每日殖利率曲線（CSV，按年份）。只有收盤後的官方數字，現價就用最後一筆。
async function fetchTreasury(key: string, column: string, from: Date): Promise<YahooResult> {
  const rows: PriceRow[] = [];
  for (let y = from.getUTCFullYear(); y <= new Date().getUTCFullYear(); y++) {
    const res = await fetch(
      `https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/${y}/all?type=daily_treasury_yield_curve&field_tdr_date_value=${y}&page&_format=csv`,
      { headers: UA, cache: "no-store", signal: AbortSignal.timeout(10000) },
    );
    if (!res.ok) throw new Error(`Treasury ${y} ${res.status}`);
    const [header, ...lines] = (await res.text()).trim().split(/\r?\n/);
    const cols = header.split(",").map((c) => c.replace(/"/g, ""));
    const idx = cols.indexOf(column);
    if (idx < 0) throw new Error(`Treasury column ${column} not found`);
    for (const line of lines) {
      const f = line.split(",");
      const [mm, dd, yyyy] = f[0].split("/");
      const v = Number(f[idx]);
      if (yyyy && v > 0) rows.push({ key, date: `${yyyy}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}`, close: v });
    }
  }
  const since = from.toISOString().slice(0, 10);
  const sorted = rows.filter((r) => r.date >= since).sort((a, b) => a.date.localeCompare(b.date));
  return { live: sorted.at(-1)?.close ?? null, rows: sorted };
}

// 依資料來源抓 from 之後的日線
function fetchSince(m: { key: string; symbol: string; source?: "tpex" | "treasury" }, from: Date, yahooQuery: string) {
  if (m.source === "tpex") return fetchTpexIndex(m.key, from);
  if (m.source === "treasury") return fetchTreasury(m.key, m.symbol, from);
  // 加權指數：歷史日線用 Yahoo，今天的現價改用證交所即時價（與櫃買同一來源，兩者比較才準）
  if (m.key === "twii") return fetchYahoo(m.key, m.symbol, yahooQuery).then((r) => withMisIntraday(m.key, "tse_t00", r));
  return fetchYahoo(m.key, m.symbol, yahooQuery);
}

async function latestDates(): Promise<Record<string, string | null>> {
  const sb = getSupabase();
  const entries = await Promise.all(
    MACRO_INSTRUMENTS.map(async (m) => {
      const { data, error } = await sb
        .from("macro_prices")
        .select("date")
        .eq("key", m.key)
        .order("date", { ascending: false })
        .limit(1);
      if (error) throw new Error(error.message);
      return [m.key, data?.[0]?.date ?? null] as const;
    }),
  );
  return Object.fromEntries(entries);
}

async function upsertPrices(input: PriceRow[]) {
  // 同一批裡同一項目同一天只能出現一次，否則 upsert 會報
  // 「ON CONFLICT DO UPDATE command cannot affect row a second time」。
  // Yahoo 有時對當天回傳兩筆（日線＋即時點），往前補與往後補的範圍也可能重疊；保留後出現的那筆
  const dedup = new Map<string, PriceRow>();
  for (const r of input) dedup.set(`${r.key}|${r.date}`, r);
  const rows = [...dedup.values()];
  const sb = getSupabase();
  const now = new Date().toISOString();
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await sb
      .from("macro_prices")
      .upsert(rows.slice(i, i + 500).map((r) => ({ ...r, updated_at: now })), { onConflict: "key,date" });
    if (error) throw new Error(error.message);
  }
}

// 補價格，同時回傳 Yahoo 的即時價（盤中顯示用）
// 歷史至少保留兩年，兩年均線（480 日）才算得出來
const BACKFILL_DAYS = 2 * 365 + 7;

async function earliestDates(): Promise<Record<string, string | null>> {
  const sb = getSupabase();
  const entries = await Promise.all(
    MACRO_INSTRUMENTS.map(async (m) => {
      const { data, error } = await sb
        .from("macro_prices")
        .select("date")
        .eq("key", m.key)
        .order("date", { ascending: true })
        .limit(1);
      if (error) throw new Error(error.message);
      return [m.key, data?.[0]?.date ?? null] as const;
    }),
  );
  return Object.fromEntries(entries);
}

const yahooRange = (from: Date, to: Date) =>
  `period1=${Math.floor(from.getTime() / 1000)}&period2=${Math.floor(to.getTime() / 1000)}`;

// 補價格，同時回傳 Yahoo 的即時價（盤中顯示用）。
// backfilled：這次有往前補舊歷史（例如由一年延長到兩年），訊號需要整段重算
export async function syncPrices(): Promise<{ live: LivePrice; backfilled: boolean }> {
  const [latest, earliest] = await Promise.all([latestDates(), earliestDates()]);
  const live: LivePrice = {};
  const now = new Date();
  const target = new Date(now.getTime() - BACKFILL_DAYS * DAY);
  let backfilled = false;
  const fetched = await Promise.all(
    MACRO_INSTRUMENTS.map(async (m) => {
      const last = latest[m.key];
      const first = earliest[m.key];
      const rows: PriceRow[] = [];
      try {
        // 從最後一筆的前一天起抓到今天（包含最後一筆，讓盤中寫入的數字被收盤價更正）；
        // 完全沒有資料時直接抓兩年
        const from = last ? new Date(Date.parse(`${last}T00:00:00Z`) - DAY) : target;
        if (!last) backfilled = true; // 整段新補的項目，訊號也要整段重算
        const r = await fetchSince(m, from, yahooRange(from, now));
        live[m.key] = r.live;
        rows.push(...r.rows);
      } catch {
        live[m.key] = null;
      }
      // 已有資料但不滿兩年：往前補到兩年前（只會發生一次）
      if (first && Date.parse(`${first}T00:00:00Z`) > target.getTime() + 14 * DAY) {
        try {
          const end = new Date(Date.parse(`${first}T00:00:00Z`) + DAY);
          const r = await fetchSince(m, target, yahooRange(target, end));
          const older = r.rows.filter((x) => x.date < first);
          if (older.length > 0) { rows.push(...older); backfilled = true; }
        } catch {
          // 補舊資料失敗不影響今天的數字，下次再試
        }
      }
      return rows;
    }),
  );
  await upsertPrices(fetched.flat());
  return { live, backfilled };
}

// 清空訊號紀錄，下次 syncSignals 會依目前的歷史整段重算
export async function resetSignals() {
  const sb = getSupabase();
  const { error: e1 } = await sb.from("macro_signals").delete().gte("date", "1900-01-01");
  if (e1) throw new Error(e1.message);
  const { error: e2 } = await sb.from("macro_signal_days").delete().gte("date", "1900-01-01");
  if (e2) throw new Error(e2.message);
}

export async function loadHistory(): Promise<Record<string, PriceRow[]>> {
  const since = new Date(Date.now() - HISTORY_DAYS * DAY).toISOString().slice(0, 10);
  const { rows, error } = await fetchAllRows<{ key: string; date: string; close: number | string }>((from, to) =>
    getSupabase()
      .from("macro_prices")
      .select("key, date, close")
      .in("key", MACRO_INSTRUMENTS.map((m) => m.key))
      .gte("date", since)
      .order("key", { ascending: true })
      .order("date", { ascending: true })
      .range(from, to),
  );
  if (error) throw new Error(error);
  const out: Record<string, PriceRow[]> = {};
  for (const r of rows) (out[r.key] ??= []).push({ key: r.key, date: r.date, close: Number(r.close) });
  return out;
}

const toTs = (date: string) => Date.parse(`${date}T00:00:00Z`) / 1000;

// 某一天（含）以前的資料算出的各項指標；live 有值時以即時價當現價
export function quotesAsOf(history: Record<string, PriceRow[]>, date?: string, live?: LivePrice): Record<string, MacroQuote> {
  const out: Record<string, MacroQuote> = {};
  for (const m of MACRO_INSTRUMENTS) {
    const all = history[m.key] ?? [];
    const rows = date ? all.filter((r) => r.date <= date) : all;
    const lp = live?.[m.key];
    out[m.key] = buildQuote(
      m.key,
      lp != null ? { regularMarketPrice: lp } : undefined,
      rows.map((r) => r.close),
      rows.map((r) => toTs(r.date)),
    );
  }
  return out;
}

// 要重算訊號的日期：第一次跑是歷史裡的每一天；之後從最後檢查日往前 3 天起
// （中間幾天沒開也會全部補到；最近幾天重算是因為盤中數字在收盤後會變）
export function datesToCheck(history: Record<string, PriceRow[]>, lastChecked?: string): string[] {
  const allDates = [...new Set(Object.values(history).flat().map((r) => r.date))].sort();
  const from = lastChecked
    ? new Date(Date.parse(`${lastChecked}T00:00:00Z`) - RECHECK_DAYS * DAY).toISOString().slice(0, 10)
    : "";
  return allDates.filter((d) => d > from);
}

// 逐日記錄訊號。回傳這次處理的天數
export async function syncSignals(history: Record<string, PriceRow[]>): Promise<number> {
  const sb = getSupabase();
  const { data: lastRow, error } = await sb
    .from("macro_signal_days")
    .select("date")
    .order("date", { ascending: false })
    .limit(1);
  if (error) throw new Error(error.message);

  const dates = datesToCheck(history, lastRow?.[0]?.date);
  if (dates.length === 0) return 0;

  const signalRows: (MacroSignal & { date: string })[] = [];
  const dayRows: { date: string; signal_count: number; updated_at: string }[] = [];
  const now = new Date().toISOString();
  // 各市場有交易的日期，用來判斷某條訊號當天能不能記
  const traded = new Map<string, Set<string>>();
  for (const [k, rows] of Object.entries(history)) traded.set(k, new Set(rows.map((r) => r.date)));
  for (const d of dates) {
    const sigs = macroSignals(quotesAsOf(history, d)).filter((s) =>
      (SIGNAL_SOURCES[s.key] ?? []).some((k) => traded.get(k)?.has(d)),
    );
    for (const s of sigs) signalRows.push({ ...s, date: d });
    dayRows.push({ date: d, signal_count: sigs.length, updated_at: now });
  }

  // 重算的日期先清掉舊訊號，再寫入（某天的訊號可能在收盤後消失）
  const { error: delErr } = await sb.from("macro_signals").delete().gte("date", dates[0]);
  if (delErr) throw new Error(delErr.message);
  for (let i = 0; i < signalRows.length; i += 500) {
    const batch = signalRows.slice(i, i + 500).map((s) => ({
      date: s.date, signal_key: s.key, level: s.level, title: s.title, meaning: s.meaning,
    }));
    const { error: e } = await sb.from("macro_signals").upsert(batch, { onConflict: "date,signal_key" });
    if (e) throw new Error(e.message);
  }
  for (let i = 0; i < dayRows.length; i += 500) {
    const { error: e } = await sb.from("macro_signal_days").upsert(dayRows.slice(i, i + 500), { onConflict: "date" });
    if (e) throw new Error(e.message);
  }
  return dates.length;
}

export type SignalLog = { date: string; signal_key: string; level: "alert" | "watch"; title: string; meaning: string };

export async function recentSignals(days = 365): Promise<SignalLog[]> {
  const since = new Date(Date.now() - days * DAY).toISOString().slice(0, 10);
  const { rows, error } = await fetchAllRows<SignalLog>((from, to) =>
    getSupabase()
      .from("macro_signals")
      .select("date, signal_key, level, title, meaning")
      .gte("date", since)
      .order("date", { ascending: false })
      .order("signal_key", { ascending: true })
      .range(from, to),
  );
  if (error) throw new Error(error);
  return rows;
}

// 資料表還沒建立或 Supabase 無法連線時：直接向 Yahoo 抓兩年，跟改版前一樣即時計算
export async function directFromYahoo(): Promise<{ quotes: Record<string, MacroQuote>; history: Record<string, PriceRow[]> }> {
  const history: Record<string, PriceRow[]> = {};
  const live: LivePrice = {};
  await Promise.all(
    MACRO_INSTRUMENTS.map(async (m) => {
      try {
        const r = await fetchSince(m, new Date(Date.now() - 2 * 365 * DAY), "range=2y");
        history[m.key] = r.rows;
        live[m.key] = r.live;
      } catch {
        history[m.key] = [];
      }
    }),
  );
  return { quotes: quotesAsOf(history, undefined, live), history };
}

// ─── 3-1 市場氛圍儀表板 ───

// 加權指數月 K（約 15 年），算兩年／五年／十年均線。月線一天變化不大，同一個執行環境內快取 6 小時
let monthlyCache: { at: number; rows: PriceRow[] } | null = null;
export async function fetchTwiiMonthly(): Promise<PriceRow[]> {
  if (monthlyCache && Date.now() - monthlyCache.at < 6 * 3600 * 1000) return monthlyCache.rows;
  const res = await fetch("https://query1.finance.yahoo.com/v8/finance/chart/%5ETWII?interval=1mo&range=15y", {
    headers: UA, cache: "no-store", signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Yahoo ^TWII monthly ${res.status}`);
  const r = (await res.json())?.chart?.result?.[0];
  const ts: number[] = r?.timestamp ?? [];
  const closes: unknown[] = r?.indicators?.quote?.[0]?.close ?? [];
  const offset: number = (r?.meta?.gmtoffset ?? 0) + 6 * 3600;
  const byMonth = new Map<string, PriceRow>();
  ts.forEach((t, i) => {
    const c = closes[i];
    if (typeof c === "number" && Number.isFinite(c) && c > 0) {
      const date = new Date((t + offset) * 1000).toISOString().slice(0, 10);
      byMonth.set(date.slice(0, 7), { key: "twii_m", date, close: c });
    }
  });
  const rows = [...byMonth.values()];
  if (rows.length > 0) monthlyCache = { at: Date.now(), rows };
  return rows;
}

// 手動標記的旗標：存在 macro_prices，一天一筆，close = 1／0
//   flag_nsf：國安基金進場（1 進場、0 結束；最新一筆就是目前狀態）
//   flag_no_watch：當天有沒有觀察類股（1 沒有、0 有）
export const NSF_KEY = "flag_nsf";
export const NO_WATCH_KEY = "flag_no_watch";
export type FlagRecord = { date: string; on: boolean };

export async function loadFlag(key: string, limit = 50): Promise<FlagRecord[]> {
  const { data, error } = await getSupabase()
    .from("macro_prices")
    .select("date, close")
    .eq("key", key)
    .order("date", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({ date: r.date as string, on: Number(r.close) === 1 }));
}

export async function setFlag(key: string, date: string, on: boolean) {
  const { error } = await getSupabase()
    .from("macro_prices")
    .upsert({ key, date, close: on ? 1 : 0, updated_at: new Date().toISOString() }, { onConflict: "key,date" });
  if (error) throw new Error(error.message);
}

export async function deleteFlag(key: string, date: string) {
  const { error } = await getSupabase().from("macro_prices").delete().eq("key", key).eq("date", date);
  if (error) throw new Error(error.message);
}

// ── ③ 壓力：大盤融資維持率、④ 情緒：跌停家數（上市＋上櫃，每日收盤後） ──
// 融資維持率 = Σ（個股融資今日餘額張數 × 1000 × 收盤價）÷（上市＋上櫃融資金額）× 100%
// 分子只算個股、不算 ETF（代號 00 開頭），分母是全部融資金額：這樣算出來與課程（2025/4/8 126%、4/9 122%）
// 及媒體常引用的數字一致（自算 127.6%、121.8%）
// 2026-12 起改為上市＋上櫃，換新的 key，避免跟只算上市的舊紀錄混在一起
export const CHIP_KEYS = { ratio: "mkt_margin_ratio", amount: "mkt_margin_amt", down: "mkt_limit_down", up: "mkt_limit_up" } as const;

const num = (s: unknown) => {
  const v = Number(String(s ?? "").replace(/,/g, ""));
  return Number.isFinite(v) ? v : null;
};
// "715(0)" → 0（括號內是漲停／跌停）
const paren = (s: unknown) => num(/\(([\d,]+)\)/.exec(String(s ?? ""))?.[1]);
const isEtfCode = (code: string) => code.startsWith("00");
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

type ExTable = { title?: string; fields?: string[]; data?: unknown[][]; summary?: unknown[][] };

async function exJson(url: string): Promise<{ stat?: string; tables?: ExTable[] } | null> {
  const res = await fetch(url, { headers: UA, cache: "no-store", signal: AbortSignal.timeout(15000) });
  if (!res.ok) return null;
  // 被證交所限流時回 HTML
  return res.json().catch(() => null);
}

type MarketPart = { value: number; amount: number; down: number | null; up: number | null };

// 上市：融資（MI_MARGN）＋個股收盤與漲跌停家數（MI_INDEX）
async function twsePart(d: string): Promise<MarketPart | null> {
  const m = await exJson(`https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN?date=${d}&selectType=ALL&response=json`);
  const mt = m?.tables?.filter((t) => t.data?.length) ?? [];
  if (mt.length < 2) return null;
  // 第一張表：融資(交易單位)、融券、融資金額(仟元)；最後一欄是今日餘額
  const amtRow = mt[0].data!.find((r) => String(r[0]).includes("融資金額"));
  const amount = amtRow ? num(amtRow[amtRow.length - 1]) : null;
  const per = mt[1];
  const bi = per.fields?.indexOf("今日餘額") ?? -1;
  if (amount == null || amount <= 0 || bi < 0) return null;

  await pause(1500); // 證交所連續請求太快會封鎖
  const p = await exJson(`https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date=${d}&type=ALLBUT0999&response=json`);
  const pt = p?.tables?.find((t) => t.fields?.includes("證券代號") && t.fields?.includes("收盤價"));
  if (!pt) return null;
  const ci = pt.fields!.indexOf("收盤價");
  const close = new Map(pt.data!.map((r) => [String(r[0]).trim(), num(r[ci])]));
  let value = 0;
  for (const r of per.data!) {
    const code = String(r[0]).trim();
    const c = close.get(code), lots = num(r[bi]);
    if (c && lots && !isEtfCode(code)) value += lots * 1000 * c;
  }
  // 漲跌證券數合計：取「股票」欄（整體市場含權證）
  const lim = p!.tables!.find((t) => t.title?.includes("漲跌證券數合計"));
  const si = lim?.fields?.indexOf("股票") ?? -1;
  const row = (k: string) => lim?.data?.find((r) => String(r[0]).startsWith(k));
  return {
    value, amount: amount * 1000,
    down: si >= 0 ? paren(row("下跌")?.[si]) : null,
    up: si >= 0 ? paren(row("上漲")?.[si]) : null,
  };
}

// 上櫃：融資餘額、個股收盤、當日彙總（漲跌停家數）
async function tpexPart(date: string): Promise<MarketPart | null> {
  const q = encodeURIComponent(date.replace(/-/g, "/"));
  const base = "https://www.tpex.org.tw/www/zh-tw";
  const m = await exJson(`${base}/margin/balance?date=${q}&response=json`);
  const mt = m?.tables?.[0];
  const bi = mt?.fields?.indexOf("資餘額") ?? -1;
  const amtRow = mt?.summary?.find((r) => String(r[1]).includes("融資金"));
  const amount = amtRow && bi >= 0 ? num(amtRow[bi]) : null;
  if (!mt?.data?.length || amount == null || amount <= 0) return null;

  const p = await exJson(`${base}/afterTrading/otc?date=${q}&type=EW&response=json`);
  const pt = p?.tables?.[0];
  const ci = pt?.fields?.findIndex((f) => f.trim() === "收盤") ?? -1;
  if (!pt?.data?.length || ci < 0) return null;
  const close = new Map(pt.data.map((r) => [String(r[0]).trim(), num(r[ci])]));
  let value = 0;
  for (const r of mt.data) {
    const code = String(r[0]).trim();
    const c = close.get(code), lots = num(r[bi]);
    if (c && lots && !isEtfCode(code)) value += lots * 1000 * c;
  }

  const h = await exJson(`${base}/afterTrading/highlight?date=${q}&response=json`);
  const ht = h?.tables?.[0];
  const hv = (f: string) => {
    const i = ht?.fields?.indexOf(f) ?? -1;
    return i >= 0 ? num(ht!.data?.[0]?.[i]) : null;
  };
  return { value, amount: amount * 1000, down: hv("跌停家數"), up: hv("漲停家數") };
}

// 某一天（YYYY-MM-DD）的上市＋上櫃融資維持率與漲跌停家數；那天沒開盤、資料還沒出來或任一市場抓不到回傳 null
export async function fetchMarketChips(date: string): Promise<ChipDay | null> {
  const t = await twsePart(date.replace(/-/g, ""));
  if (!t) return null;
  const o = await tpexPart(date);
  if (!o) return null;
  const amount = t.amount + o.amount;
  const add = (a: number | null, b: number | null) => (a != null && b != null ? a + b : null);
  return {
    date,
    marginRatio: Math.round(((t.value + o.value) / amount) * 10000) / 100,
    marginAmount: Math.round(amount / 1e7) / 10, // 元 → 億（一位小數）
    limitDown: add(t.down, o.down),
    limitUp: add(t.up, o.up),
  };
}

const twDate = (ms: number) => new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10);

// 從今天（台灣時間）往前找最近一個有資料的交易日；比 after 舊就停
async function latestChips(after: string | null): Promise<ChipDay | null> {
  for (let i = 0; i < 6; i++) {
    const date = twDate(Date.now() - i * DAY);
    if (after && date <= after) return null;
    const wd = new Date(`${date}T00:00:00Z`).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    const c = await fetchMarketChips(date);
    if (c) return c;
  }
  return null;
}

const toChips = (rows: { key: string; date: string; close: number }[]): ChipDay[] => {
  const by = new Map<string, ChipDay>();
  for (const r of rows) {
    const c = by.get(r.date) ?? { date: r.date, marginRatio: null, marginAmount: null, limitDown: null, limitUp: null };
    if (r.key === CHIP_KEYS.ratio) c.marginRatio = Number(r.close);
    if (r.key === CHIP_KEYS.amount) c.marginAmount = Number(r.close);
    if (r.key === CHIP_KEYS.down) c.limitDown = Number(r.close);
    if (r.key === CHIP_KEYS.up) c.limitUp = Number(r.close);
    by.set(r.date, c);
  }
  return [...by.values()].sort((a, b) => b.date.localeCompare(a.date));
};

// 同一個執行環境 30 分鐘內只去證交所問一次
let chipsTriedAt = 0;
let chipsMemo: ChipDay | null = null;

// 補最新一天、回傳最近 days 個交易日（新到舊）
export async function syncChips(days = 20): Promise<ChipDay[]> {
  const sb = getSupabase();
  const load = async () => {
    const { data, error } = await sb
      .from("macro_prices")
      .select("key, date, close")
      .in("key", Object.values(CHIP_KEYS))
      .order("date", { ascending: false })
      .limit(days * 4);
    if (error) throw new Error(error.message);
    return toChips((data ?? []) as { key: string; date: string; close: number }[]);
  };
  let chips = await load();
  if (Date.now() - chipsTriedAt > 30 * 60 * 1000) {
    chipsTriedAt = Date.now();
    const fresh = await latestChips(chips[0]?.date ?? null).catch(() => null);
    if (fresh) {
      const rows: PriceRow[] = [];
      const add = (key: string, v: number | null) => { if (v != null) rows.push({ key, date: fresh.date, close: v }); };
      add(CHIP_KEYS.ratio, fresh.marginRatio);
      add(CHIP_KEYS.amount, fresh.marginAmount);
      add(CHIP_KEYS.down, fresh.limitDown);
      add(CHIP_KEYS.up, fresh.limitUp);
      await upsertPrices(rows);
      chips = await load();
    }
  }
  return chips.slice(0, days);
}

// 資料庫連不上時：直接抓最新一天（30 分鐘快取）
export async function directChips(): Promise<ChipDay[]> {
  if (!chipsMemo || Date.now() - chipsTriedAt > 30 * 60 * 1000) {
    chipsTriedAt = Date.now();
    chipsMemo = (await latestChips(null).catch(() => null)) ?? chipsMemo;
  }
  return chipsMemo ? [chipsMemo] : [];
}

// ② 權值 100 大落入長均之下的比例：每個交易日一筆（%）
export const TOP100_KEYS = { y2: "top100_below_2y", y5: "top100_below_5y", y10: "top100_below_10y", w5: "top100_below_5y_cap" } as const;
export type Top100Day = { date: string; y2: number | null; y5: number | null; y10: number | null; w5: number | null };

export async function saveTop100Day(d: Top100Day) {
  const rows: PriceRow[] = [];
  for (const k of ["y2", "y5", "y10", "w5"] as const) {
    const v = d[k];
    if (v != null) rows.push({ key: TOP100_KEYS[k], date: d.date, close: Math.round(v * 100) / 100 });
  }
  if (rows.length) await upsertPrices(rows);
}

// 由舊到新
export async function loadTop100History(): Promise<Top100Day[]> {
  const { rows, error } = await fetchAllRows<{ key: string; date: string; close: number | string }>((from, to) =>
    getSupabase().from("macro_prices").select("key, date, close").in("key", Object.values(TOP100_KEYS))
      .order("date").order("key").range(from, to),
  );
  if (error) throw new Error(error);
  const by = new Map<string, Top100Day>();
  const back = Object.fromEntries(Object.entries(TOP100_KEYS).map(([k, v]) => [v, k])) as Record<string, keyof typeof TOP100_KEYS>;
  for (const r of rows) {
    const d = by.get(r.date) ?? { date: r.date, y2: null, y5: null, y10: null, w5: null };
    d[back[r.key]] = Number(r.close);
    by.set(r.date, d);
  }
  return [...by.values()].sort((a, b) => a.date.localeCompare(b.date));
}
