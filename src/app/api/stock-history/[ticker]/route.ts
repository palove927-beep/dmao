import { NextRequest, NextResponse } from "next/server";
import { categories } from "@/lib/stock-list";
import { stockNameOr } from "@/lib/stock-name";
import { taiwanToday, isStale } from "@/lib/market-day";
import { getSupabase } from "@/lib/supabase";
import { fetchUsHistory, fetchYahooHistory } from "@/lib/us-quote";
import { findMacro, MIS_CODE } from "@/lib/macro";
import { fetchMisIndex } from "@/lib/macro-store";
import { recomputeMa } from "@/lib/stock-ma";

export const dynamic = "force-dynamic";


const tpexSet = new Set(
  categories.flatMap((c) => c.stocks.filter((s) => s.market === "tpex").map((s) => s.ticker))
);

type PriceRow = {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  // 週線／月線／年線（資料庫已有欄位才會帶）
  ma5?: number | null;
  ma20?: number | null;
  ma240?: number | null;
};

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error("timeout")), ms)),
  ]);
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchMonthsSequentially<T>(
  months: { year: number; month: number }[],
  fetcher: (year: number, month: number) => Promise<T[]>,
  delayMs = 400,
): Promise<T[]> {
  const all: T[] = [];
  for (let i = 0; i < months.length; i++) {
    const { year, month } = months[i];
    let rows = await fetcher(year, month);
    if (rows.length === 0) {
      await delay(delayMs);
      rows = await fetcher(year, month);
    }
    all.push(...rows);
    if (i < months.length - 1) await delay(delayMs);
  }
  return all;
}

function parseNum(s: string): number {
  const n = parseFloat(s.replace(/,/g, ""));
  return isNaN(n) ? 0 : n;
}

// ─── Supabase ────────────────────────────────────────────

async function readFromDb(ticker: string): Promise<PriceRow[]> {
  const sb = getSupabase();
  const oneYearAgo = new Date(Date.now() - 366 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const q = (cols: string) => sb
    .from("dmao_stock_prices")
    .select(cols)
    .eq("ticker", ticker)
    .gte("date", oneYearAgo)
    .order("date", { ascending: true });
  // 均線欄位（supabase/stock-ma.sql）還沒建立時，退回只讀價格
  let res = await q("date, open, high, low, close, volume, ma5, ma20, ma240");
  if (res.error) res = await q("date, open, high, low, close, volume");
  const { data, error } = res as unknown as { data: Record<string, unknown>[] | null; error: unknown };
  if (error || !data) return [];
  const n = (v: unknown) => (v == null ? null : Number(v));
  return data.map((r) => ({
    date: String(r.date),
    ma5: n(r.ma5),
    ma20: n(r.ma20),
    ma240: n(r.ma240),
    open: Number(r.open),
    high: Number(r.high),
    low: Number(r.low),
    close: Number(r.close),
    volume: Number(r.volume ?? 0),
  }));
}

async function getLatestDate(ticker: string): Promise<string | null> {
  const sb = getSupabase();
  const { data } = await sb
    .from("dmao_stock_prices")
    .select("date")
    .eq("ticker", ticker)
    .order("date", { ascending: false })
    .limit(1);
  return data?.[0]?.date ?? null;
}

async function upsertToDb(ticker: string, rows: PriceRow[]) {
  if (rows.length === 0) return;
  const sb = getSupabase();
  const records = rows.map((r) => ({
    ticker,
    date: r.date,
    open: r.open,
    high: r.high,
    low: r.low,
    close: r.close,
    volume: r.volume,
    updated_at: new Date().toISOString(),
  }));
  const BATCH = 500;
  for (let i = 0; i < records.length; i += BATCH) {
    await sb
      .from("dmao_stock_prices")
      .upsert(records.slice(i, i + BATCH), { onConflict: "ticker,date" });
  }
  // 週線／月線／年線：從這批最早的日期起重算（欄位還沒建立時略過）
  const first = rows.reduce((m, r) => (r.date < m ? r.date : m), rows[0].date);
  await recomputeMa(ticker, first).catch(() => {});
}

// ─── Fugle MarketData API ────────────────────────────────

async function fetchFugle(ticker: string, fromDate?: string): Promise<PriceRow[]> {
  const apiKey = process.env.FUGLE_API_KEY;
  if (!apiKey) return [];

  const to = new Date().toISOString().slice(0, 10);
  const from = fromDate ?? new Date(Date.now() - 366 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const url = `https://api.fugle.tw/marketdata/v1.0/stock/historical/candles/${ticker}?resolution=D&from=${from}&to=${to}`;

  try {
    const res = await withTimeout(
      fetch(url, { headers: { "User-Agent": "Mozilla/5.0", "Authorization": `Bearer ${apiKey}` }, cache: "no-store" }),
      8000
    );
    if (!res.ok) return [];
    const json = await res.json();
    const candles: Array<{ date: string; open: number; high: number; low: number; close: number; volume: number }> =
      json?.candles ?? json?.data?.candles ?? json?.data ?? [];
    if (!Array.isArray(candles)) return [];
    return candles
      .filter((c) => c.date && c.close > 0)
      .map((c) => ({
        date: c.date.slice(0, 10),
        open: c.open ?? c.close,
        high: c.high ?? c.close,
        low: c.low ?? c.close,
        close: c.close,
        volume: c.volume ?? 0,
      }))
      .sort((a, b) => a.date.localeCompare(b.date));
  } catch { return []; }
}

// ─── TPEX monthly API ────────────────────────────────────
// fields: 日期, 成交張數, 成交仟元, 開盤, 最高, 最低, 收盤, 漲跌, 筆數

async function fetchTpexMonth(stockNo: string, year: number, month: number): Promise<PriceRow[]> {
  const d = `${year}/${String(month).padStart(2, "0")}/01`;
  const url = `https://www.tpex.org.tw/www/zh-tw/afterTrading/tradingStock?date=${d}&code=${stockNo}&response=json`;
  try {
    const res = await withTimeout(
      fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, cache: "no-store" }),
      10000
    );
    if (!res.ok) return [];
    const json = await res.json();
    const rows: string[][] = json?.tables?.[0]?.data;
    if (!Array.isArray(rows)) return [];
    return rows.flatMap((row) => {
      const parts = row[0].split("/");
      if (parts.length !== 3) return [];
      const isoDate = `${parseInt(parts[0]) + 1911}-${parts[1].padStart(2, "0")}-${parts[2].padStart(2, "0")}`;
      const open = parseNum(row[3]);
      const high = parseNum(row[4]);
      const low = parseNum(row[5]);
      const close = parseNum(row[6]);
      const volume = parseNum(row[1]) * 1000; // 張 → 股
      if (close <= 0) return [];
      return [{ date: isoDate, open: open || close, high: high || close, low: low || close, close, volume }];
    });
  } catch { return []; }
}

async function fetchTpex(ticker: string, sinceDate?: string): Promise<PriceRow[]> {
  const months = buildMonthRange(sinceDate);
  const all = await fetchMonthsSequentially(months, (y, m) => fetchTpexMonth(ticker, y, m), 400);
  all.sort((a, b) => a.date.localeCompare(b.date));
  return sinceDate ? all.filter((r) => r.date > sinceDate) : all;
}

// ─── TWSE monthly API ────────────────────────────────────
// fields: 日期, 成交股數, 成交金額, 開盤價, 最高價, 最低價, 收盤價, 漲跌價差, 成交筆數

function parseTwseRows(rows: string[][]): PriceRow[] {
  return rows.flatMap((row) => {
    const parts = row[0].split("/");
    if (parts.length !== 3) return [];
    const isoDate = `${parseInt(parts[0]) + 1911}-${parts[1]}-${parts[2]}`;
    const open = parseNum(row[3]);
    const high = parseNum(row[4]);
    const low = parseNum(row[5]);
    const close = parseNum(row[6]);
    const volume = parseNum(row[1]);
    if (close <= 0) return [];
    return [{ date: isoDate, open: open || close, high: high || close, low: low || close, close, volume }];
  });
}

async function fetchTwseMonth(stockNo: string, year: number, month: number): Promise<PriceRow[]> {
  const date = `${year}${String(month).padStart(2, "0")}01`;
  try {
    const res = await withTimeout(
      fetch(`https://www.twse.com.tw/exchangeReport/STOCK_DAY?response=json&date=${date}&stockNo=${stockNo}`, {
        headers: { "User-Agent": "Mozilla/5.0" },
        cache: "no-store",
      }),
      10000
    );
    if (!res.ok) return [];
    const json = await res.json();
    if (json.stat !== "OK" || !Array.isArray(json.data)) return [];
    return parseTwseRows(json.data);
  } catch { return []; }
}

async function fetchTwse(ticker: string, sinceDate?: string): Promise<PriceRow[]> {
  const months = buildMonthRange(sinceDate);
  const all = await fetchMonthsSequentially(months, (y, m) => fetchTwseMonth(ticker, y, m), 500);
  all.sort((a, b) => a.date.localeCompare(b.date));
  return sinceDate ? all.filter((r) => r.date > sinceDate) : all;
}

// ─── Helpers ─────────────────────────────────────────────

function buildMonthRange(sinceDate?: string): { year: number; month: number }[] {
  const now = new Date();
  if (sinceDate) {
    const start = new Date(sinceDate);
    const months: { year: number; month: number }[] = [];
    const d = new Date(start.getFullYear(), start.getMonth(), 1);
    while (d <= now) {
      months.push({ year: d.getFullYear(), month: d.getMonth() + 1 });
      d.setMonth(d.getMonth() + 1);
    }
    return months;
  }
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (11 - i), 1);
    return { year: d.getFullYear(), month: d.getMonth() + 1 };
  });
}

// ─── Fetch external data (TWSE/TPEX + Fugle fallback) ───

// 未列在 stock-list 的代碼（比價頁可自由加入）無從得知上市或上櫃，
// 因此兩個市場都試過才放棄。
async function fetchListed(ticker: string, isTpex: boolean, sinceDate?: string): Promise<PriceRow[]> {
  if (isTpex) {
    const tpexPrices = await fetchTpex(ticker, sinceDate);
    if (tpexPrices.length > 0) return tpexPrices;
    const fuglePrices = await fetchFugle(ticker, sinceDate);
    if (fuglePrices.length > 0) return fuglePrices;
    return fetchTwse(ticker, sinceDate);
  }
  const twsePrices = await fetchTwse(ticker, sinceDate);
  if (twsePrices.length > 0) return twsePrices;
  const fuglePrices = await fetchFugle(ticker, sinceDate);
  if (fuglePrices.length > 0) return fuglePrices;
  return fetchTpex(ticker, sinceDate);
}

// 興櫃股票：證交所、櫃買的上市櫃日資料都沒有，改向 Yahoo（代號.TWO）取日線
async function fetchEmerging(ticker: string, sinceDate?: string): Promise<PriceRow[]> {
  const rows = await fetchYahooHistory(`${ticker}.TWO`, sinceDate ? "3mo" : "1y");
  return sinceDate ? rows.filter((r) => r.date > sinceDate) : rows;
}

async function fetchExternal(ticker: string, isTpex: boolean, sinceDate?: string): Promise<PriceRow[]> {
  const listed = await fetchListed(ticker, isTpex, sinceDate);
  return listed.length > 0 ? listed : fetchEmerging(ticker, sinceDate);
}

// ─── Route handler ───────────────────────────────────────

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ ticker: string }> }
) {
  const { ticker } = await params;
  const isTpex = tpexSet.has(ticker);

  // 總經儀表板的指數與商品（macro-sox 等）：Yahoo 來源取近一年 K 線；
  // 櫃買指數、美債 2 年期只有收盤價，從 macro_prices 讀近一年畫折線
  const macro = findMacro(ticker);
  if (macro) {
    let prices: { date: string; open?: number; high?: number; low?: number; close: number; volume?: number }[] = [];
    if (!macro.source) prices = await fetchUsHistory(macro.symbol);
    if (prices.length === 0) {
      try {
        const since = new Date(Date.now() - 366 * 24 * 3600 * 1000).toISOString().slice(0, 10);
        const { data } = await getSupabase()
          .from("macro_prices")
          .select("date, close")
          .eq("key", macro.key)
          .gte("date", since)
          .order("date", { ascending: true });
        prices = (data ?? []).map((r) => ({ date: r.date, close: Number(r.close) }));
      } catch {
        // Supabase 無法連線：下面回查無資料
      }
    }
    // 加權、櫃買：今天那根用證交所即時的開高低收（資料庫要等 /api/macro 跑過才會更新）
    const misCode = MIS_CODE[macro.key];
    if (misCode) {
      const mis = await fetchMisIndex(misCode);
      if (mis && (!prices.length || mis.date >= prices[prices.length - 1].date)) {
        if (prices.at(-1)?.date === mis.date) prices.pop();
        prices.push(mis.open && mis.high && mis.low
          ? { date: mis.date, open: mis.open, high: mis.high, low: mis.low, close: mis.close }
          : { date: mis.date, close: mis.close });
      }
    }
    if (prices.length === 0) {
      return NextResponse.json({ ok: false, error: "查無資料" }, { status: 404 });
    }
    // 一分鐘內的重複請求（含「重新抓取」）由 CDN 快取回應，不重複打 Yahoo／證交所
    return NextResponse.json(
      { ok: true, ticker, name: macro.label, currency: "USD", prices, source: "api" },
      { headers: { "Cache-Control": "s-maxage=60, stale-while-revalidate=60" } },
    );
  }

  // 美股（非數字代碼）：直接向 Yahoo／Stooq 取近一年日線，不寫進資料庫
  if (!/^\d+$/.test(ticker)) {
    const prices = await fetchUsHistory(ticker.toUpperCase());
    if (prices.length === 0) {
      return NextResponse.json({ ok: false, error: "查無資料" }, { status: 404 });
    }
    return NextResponse.json({
      ok: true,
      ticker,
      name: stockNameOr(ticker),
      currency: "USD",
      prices,
      source: "api",
    });
  }

  // ?debug=1 returns diagnostic info
  if (req.nextUrl.searchParams.get("debug") === "1") {
    const diag: Record<string, unknown> = { ticker, isTpex, hasFugleKey: !!process.env.FUGLE_API_KEY };
    const latestDate = await getLatestDate(ticker).catch(() => null);
    diag.db = { latestDate, isStale: latestDate ? isStale(latestDate) : true };

    if (isTpex) {
      const now = new Date();
      const tpexUrl = `https://www.tpex.org.tw/www/zh-tw/afterTrading/tradingStock?date=${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, "0")}/01&code=${ticker}&response=json`;
      try {
        const res = await fetch(tpexUrl, { headers: { "User-Agent": "Mozilla/5.0" } });
        const text = await res.text();
        diag.tpex = { status: res.status, url: tpexUrl, bodyPreview: text.slice(0, 500) };
      } catch (e) { diag.tpex = { error: String(e) }; }
    } else {
      const twseUrl = `https://www.twse.com.tw/exchangeReport/STOCK_DAY?response=json&date=${new Date().getFullYear()}${String(new Date().getMonth() + 1).padStart(2, "0")}01&stockNo=${ticker}`;
      try {
        const res = await fetch(twseUrl, { headers: { "User-Agent": "Mozilla/5.0" } });
        const text = await res.text();
        diag.twse = { status: res.status, bodyPreview: text.slice(0, 500) };
      } catch (e) { diag.twse = { error: String(e) }; }
    }

    return NextResponse.json(diag);
  }

  try {
    // ?refresh=1 forces a full re-fetch
    const forceRefresh = req.nextUrl.searchParams.get("refresh") === "1";

    // 1. Read existing data from Supabase
    const latestDate = await getLatestDate(ticker);
    const needsFetch = forceRefresh || !latestDate || isStale(latestDate);

    // 2. Fetch missing data from external API if needed
    if (needsFetch) {
      const sinceDate = forceRefresh ? undefined : (latestDate ?? undefined);
      const newData = await fetchExternal(ticker, isTpex, sinceDate);

      if (newData.length > 0) {
        await upsertToDb(ticker, newData).catch(() => {});
      } else if (latestDate) {
        // Incremental fetch returned nothing — data might be from wrong source
        // (e.g. stock transferred from TPEX to TWSE). Try full re-fetch.
        const today = taiwanToday();
        const gap = (new Date(today).getTime() - new Date(latestDate).getTime()) / (24 * 3600 * 1000);
        if (gap > 3) {
          const fullData = await fetchExternal(ticker, isTpex);
          if (fullData.length > 0) {
            await upsertToDb(ticker, fullData).catch(() => {});
          }
        }
      }
    }

    // ?sync=1：只補資料、不回傳整年價格。族群頁要一次補上百檔，
    // 每檔都回一整年的日線會讓瀏覽器收到幾 MB 的無用資料。
    if (req.nextUrl.searchParams.get("sync") === "1") {
      return NextResponse.json({
        ok: true,
        ticker,
        latestDate: await getLatestDate(ticker),
        fetched: needsFetch,
      });
    }

    // 3. Read full dataset from DB
    const prices = await readFromDb(ticker);

    if (prices.length > 0) {
      return NextResponse.json({
        ok: true,
        ticker,
        name: stockNameOr(ticker),
        currency: "TWD",
        prices,
        source: needsFetch ? "api+db" : "db",
      });
    }

    // 4. DB still empty — try direct external fetch as last resort
    const directPrices = await fetchExternal(ticker, isTpex);
    if (directPrices.length > 0) {
      await upsertToDb(ticker, directPrices).catch(() => {});
      return NextResponse.json({
        ok: true,
        ticker,
        name: stockNameOr(ticker),
        currency: "TWD",
        prices: directPrices,
        source: "api",
      });
    }

    return NextResponse.json({ ok: false, error: "查無資料" }, { status: 404 });
  } catch {
    // Supabase unavailable — fall back to direct external fetch
    const prices = await fetchExternal(ticker, isTpex);
    if (prices.length > 0) {
      return NextResponse.json({
        ok: true,
        ticker,
        name: stockNameOr(ticker),
        currency: "TWD",
        prices,
        source: "api-fallback",
      });
    }
    return NextResponse.json({ ok: false, error: "查無資料" }, { status: 404 });
  }
}
