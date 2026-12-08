import { NextRequest, NextResponse } from "next/server";
import { categories } from "@/lib/stock-list";
import { allSectorStocks } from "@/lib/sector-groups";
import { getSupabase } from "@/lib/supabase";
import { recomputeMa } from "@/lib/stock-ma";
import { fetchYahooHistory } from "@/lib/us-quote";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// /stock 的清單與族群比較頁的成分股，兩邊都可能要補歷史股價
const listStocks = categories.flatMap((c) => c.stocks);

const tpexSet = new Set(
  [...listStocks, ...allSectorStocks].filter((s) => s.market === "tpex").map((s) => s.ticker)
);

const nameMap = new Map(
  [...listStocks, ...allSectorStocks].map((s) => [s.ticker, s.name] as const)
);

// ?source=list（預設，/stock 清單）｜sectors（族群成分股）｜all（兩者聯集）
function tickersFor(source: string): string[] {
  // 歷史股價只抓得到台股（TWSE／TPEx），美股等非數字代碼略過
  const list = listStocks.map((s) => s.ticker).filter((t) => /^\d+$/.test(t));
  const sectors = allSectorStocks.map((s) => s.ticker);
  if (source === "sectors") return [...new Set(sectors)];
  if (source === "all") return [...new Set([...list, ...sectors])];
  return [...new Set(list)];
}

type PriceRow = {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error("timeout")), ms)),
  ]);
}

function parseNum(s: string): number {
  const n = parseFloat(s.replace(/,/g, ""));
  return isNaN(n) ? 0 : n;
}

// ─── Fetch helpers (duplicated to keep this route self-contained) ───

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
      const volume = parseNum(row[1]) * 1000;
      if (close <= 0) return [];
      return [{ date: isoDate, open: open || close, high: high || close, low: low || close, close, volume }];
    });
  } catch { return []; }
}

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

async function fetchFugle(ticker: string, fromDate?: string): Promise<PriceRow[]> {
  const apiKey = process.env.FUGLE_API_KEY;
  if (!apiKey) return [];
  const to = new Date().toISOString().slice(0, 10);
  const from = fromDate ?? new Date(Date.now() - 366 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const url = `https://api.fugle.tw/marketdata/v1.0/stock/historical/candles/${ticker}?resolution=D&from=${from}&to=${to}`;
  try {
    const res = await withTimeout(
      fetch(url, { headers: { "User-Agent": "Mozilla/5.0", Authorization: `Bearer ${apiKey}` }, cache: "no-store" }),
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

// months：往回抓幾個月（預設 12；要算一整年的年線走勢需要 24）
function buildMonthRange(months = 12): { year: number; month: number }[] {
  const now = new Date();
  return Array.from({ length: months }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (months - 1 - i), 1);
    return { year: d.getFullYear(), month: d.getMonth() + 1 };
  });
}

async function fetchFullYear(ticker: string, isTpex: boolean, monthCount = 12): Promise<PriceRow[]> {
  const months = buildMonthRange(monthCount);
  const all: PriceRow[] = [];
  const fetcher = isTpex ? fetchTpexMonth : fetchTwseMonth;
  const delayMs = isTpex ? 400 : 500;

  for (let i = 0; i < months.length; i++) {
    const { year, month } = months[i];
    let rows = await fetcher(ticker, year, month);
    if (rows.length === 0) {
      await delay(delayMs);
      rows = await fetcher(ticker, year, month);
    }
    all.push(...rows);
    if (i < months.length - 1) await delay(delayMs);
  }

  if (all.length === 0) {
    const fugle = await fetchFugle(ticker);
    if (fugle.length > 0) return fugle;
    // 興櫃股票：上市櫃日資料都沒有，改向 Yahoo（代號.TWO）取日線
    const yahoo = await fetchYahooHistory(`${ticker}.TWO`, monthCount > 12 ? "2y" : "1y");
    if (yahoo.length > 0) return yahoo;
  }

  return all.sort((a, b) => a.date.localeCompare(b.date));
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

// ─── Route handler ───

export async function GET(req: NextRequest) {
  const threshold = parseInt(req.nextUrl.searchParams.get("threshold") ?? "239");
  const dryRun = req.nextUrl.searchParams.get("dry") === "1";
  const source = req.nextUrl.searchParams.get("source") ?? "list";
  // ?months=24：抓兩年（年線要往前 240 個交易日）；?limit=：這次最多處理幾檔（兩年一檔約 15 秒，避免超過執行時限）
  const months = Math.min(Math.max(parseInt(req.nextUrl.searchParams.get("months") ?? "12") || 12, 1), 36);
  const limit = parseInt(req.nextUrl.searchParams.get("limit") ?? "0") || Infinity;
  // ?skip=代號,代號：這次略過（上市未滿兩年、抓不到資料的股票永遠補不滿，分批補資料時排除）
  const skip = new Set((req.nextUrl.searchParams.get("skip") ?? "").split(",").filter(Boolean));

  const sb = getSupabase();
  const allTickers = tickersFor(source);

  const toRefresh: { ticker: string; name: string; count: number }[] = [];

  for (const ticker of allTickers) {
    const { count } = await sb
      .from("dmao_stock_prices")
      .select("*", { count: "exact", head: true })
      .eq("ticker", ticker);
    if ((count ?? 0) < threshold && !skip.has(ticker)) {
      toRefresh.push({ ticker, name: nameMap.get(ticker) ?? ticker, count: count ?? 0 });
    }
  }

  if (dryRun) {
    return NextResponse.json({
      mode: "dry-run",
      source,
      threshold,
      toRefresh: toRefresh.length,
      stocks: toRefresh,
    });
  }

  const results: { ticker: string; name: string; before: number; after: number; status: string }[] = [];

  const batch = toRefresh.slice(0, limit);
  for (let i = 0; i < batch.length; i++) {
    const { ticker, name, count: before } = batch[i];
    const isTpex = tpexSet.has(ticker);

    try {
      const prices = await fetchFullYear(ticker, isTpex, months);
      await upsertToDb(ticker, prices);
      results.push({ ticker, name, before, after: prices.length, status: "ok" });
    } catch (e) {
      results.push({ ticker, name, before, after: 0, status: `error: ${e}` });
    }

    if (i < batch.length - 1) await delay(1500);
  }

  return NextResponse.json({
    mode: "refresh",
    source,
    threshold,
    processed: results.length,
    remaining: toRefresh.length - results.length,
    results,
  });
}
