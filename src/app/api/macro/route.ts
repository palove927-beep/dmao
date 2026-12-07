import { NextRequest, NextResponse } from "next/server";
import {
  directChips, directFromYahoo, fetchTwiiMonthly, syncChips, loadHistory, quotesAsOf, recentSignals, resetSignals, syncPrices, syncSignals,
  type PriceRow, type SignalLog,
} from "@/lib/macro-store";
import { longLines, waterTemp, type ChipDay, type Regime } from "@/lib/macro-regime";
import type { MacroQuote } from "@/lib/macro";

export const dynamic = "force-dynamic";
// 第一次執行（或由一年延長到兩年）要補大量價格並重算訊號，給長一點的時限
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  // ?debug=1：各項目在資料庫裡的筆數與日期範圍，排查補資料用
  if (req.nextUrl.searchParams.get("debug") === "1") {
    try {
      const history = await loadHistory();
      const stats = Object.fromEntries(
        Object.entries(history).map(([k, rows]) => [k, { count: rows.length, first: rows[0]?.date ?? null, last: rows.at(-1)?.date ?? null }]),
      );
      return NextResponse.json({ ok: true, stats }, { headers: { "Cache-Control": "no-store" } });
    } catch (e) {
      return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
    }
  }

  let data: Record<string, MacroQuote>;
  let signals: SignalLog[] = [];
  let source: "supabase" | "yahoo" = "supabase";
  let storeError: string | null = null;
  let history: Record<string, PriceRow[]> = {};

  try {
    const { live, backfilled } = await syncPrices();
    // 往前補了舊歷史（兩年均線等指標會變），或手動 ?rebuild=signals（規則修改後）：訊號紀錄整段重算
    if (backfilled || req.nextUrl.searchParams.get("rebuild") === "signals") await resetSignals();
    history = await loadHistory();
    await syncSignals(history);
    data = quotesAsOf(history, undefined, live);
    signals = await recentSignals(365);
  } catch (e) {
    // 資料表尚未建立或 Supabase 無法連線：退回直接抓 Yahoo，頁面照常顯示
    storeError = e instanceof Error ? e.message : String(e);
    source = "yahoo";
    ({ quotes: data, history } = await directFromYahoo());
  }

  const regime = await buildRegime(history, data.twii?.price ?? null);

  // ③ 融資維持率、④ 跌停家數（證交所）；抓不到不影響其他資料
  let chips: ChipDay[] = [];
  try {
    chips = source === "supabase" ? await syncChips() : await directChips();
  } catch {
    chips = await directChips().catch(() => []);
  }
  // 2-1L 市場廣度要對照「指數強弱」：補上每天的加權漲跌幅
  const tw = history.twii ?? [];
  const twIdx = new Map(tw.map((r, i) => [r.date, i]));
  chips = chips.map((c) => {
    const i = twIdx.get(c.date);
    const twiiChg = i != null && i > 0 ? ((tw[i].close - tw[i - 1].close) / tw[i - 1].close) * 100 : null;
    return { ...c, twiiChg };
  });

  // 訊號紀錄要列出沒有訊號的日子：近一年任一市場有收盤的日期
  const since = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10);
  const signalDays = [...new Set(Object.values(history).flat().map((r) => r.date))].filter((d) => d >= since).sort().reverse();

  return NextResponse.json(
    { ok: true, data, regime, chips, signals, signalDays, source, storeError, updatedAt: new Date().toISOString() },
    { headers: { "Cache-Control": "s-maxage=300, stale-while-revalidate=600" } },
  );
}

// 3-1 市場氛圍儀表板：加權、櫃買的水溫，以及加權的兩年／五年／十年均線位階
async function buildRegime(history: Record<string, PriceRow[]>, twPrice: number | null): Promise<Regime> {
  let lines: Regime["lines"] = null;
  try {
    const monthly = await fetchTwiiMonthly();
    const price = twPrice ?? monthly.at(-1)?.close ?? null;
    if (price != null && monthly.length > 0) {
      // 最新一根月 K 是進行中的月份，收盤以目前價格代替
      const closes = monthly.map((r) => r.close);
      if (monthly.at(-1)!.date.slice(0, 7) === new Date().toISOString().slice(0, 7)) closes[closes.length - 1] = price;
      // 3-3N 下跌速度：近一年（約 250 個交易日）最高收盤
      const tw = history.twii ?? [];
      const high1y = tw.length ? Math.max(price, ...tw.slice(-250).map((r) => r.close)) : null;
      lines = longLines(closes, price, high1y);
    }
  } catch {
    // 月線抓不到：位置燈顯示資料不足
  }
  return { twii: waterTemp(history.twii ?? []), twoii: waterTemp(history.twoii ?? []), lines };
}
