import { NextRequest, NextResponse } from "next/server";
import { canSeeCourse, requireUser } from "@/lib/editor-auth";
import { categories } from "@/lib/stock-list";
import { yahooSymbols, type MonthBar } from "@/lib/long-ma";

// 個股頁「長均位階」用的月 K（約 15 年，未還原；Yahoo 的收盤只調整分割，不調整股利）。
// 判讀依課程（3-2、3-3），需進階以上權限
export const dynamic = "force-dynamic";

const tpexSet = new Set(categories.flatMap((c) => c.stocks.filter((s) => s.market === "tpex").map((s) => s.ticker)));

// 月線一天變化不大：同一個執行環境內每檔快取 6 小時
const cache = new Map<string, { at: number; bars: MonthBar[] }>();
const TTL = 6 * 3600 * 1000;

async function fetchMonthly(symbol: string): Promise<MonthBar[]> {
  const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1mo&range=15y`, {
    headers: { "User-Agent": "Mozilla/5.0" }, cache: "no-store", signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return [];
  const r = (await res.json().catch(() => null))?.chart?.result?.[0];
  const ts: number[] = r?.timestamp ?? [];
  const closes: unknown[] = r?.indicators?.quote?.[0]?.close ?? [];
  // 月 K 的時間戳是當月第一個交易日的開盤；加上時差再多 6 小時，避免落到前一個月
  const offset: number = (r?.meta?.gmtoffset ?? 0) + 6 * 3600;
  const byMonth = new Map<string, MonthBar>();
  ts.forEach((t, i) => {
    const c = closes[i];
    if (typeof c === "number" && Number.isFinite(c) && c > 0) {
      const date = new Date((t + offset) * 1000).toISOString().slice(0, 10);
      byMonth.set(date.slice(0, 7), { date, close: c });
    }
  });
  return [...byMonth.values()];
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ ticker: string }> }) {
  const u = await requireUser(req);
  if (u instanceof NextResponse) return u;
  if (!canSeeCourse(u)) return NextResponse.json({ ok: false, error: "需要進階權限" }, { status: 403 });

  const { ticker } = await params;
  if (!/^[A-Za-z0-9.-]{1,12}$/.test(ticker)) return NextResponse.json({ ok: false, error: "代號格式錯誤" }, { status: 400 });

  const hit = cache.get(ticker);
  let bars = hit && Date.now() - hit.at < TTL ? hit.bars : null;
  if (!bars) {
    bars = [];
    try {
      // 上市／上櫃不確定時兩個都試
      for (const s of yahooSymbols(ticker, tpexSet.has(ticker))) {
        bars = await fetchMonthly(s);
        if (bars.length > 0) break;
      }
    } catch {
      bars = [];
    }
    if (bars.length > 0) cache.set(ticker, { at: Date.now(), bars });
  }
  if (bars.length === 0) return NextResponse.json({ ok: false, error: "抓不到月線資料" }, { status: 502 });
  return NextResponse.json({ ok: true, monthly: bars }, { headers: { "Cache-Control": "private, max-age=3600" } });
}
