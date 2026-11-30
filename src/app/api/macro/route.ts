import { NextRequest, NextResponse } from "next/server";
import {
  directFromYahoo, loadHistory, quotesAsOf, recentSignals, resetSignals, syncPrices, syncSignals, type SignalLog,
} from "@/lib/macro-store";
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

  try {
    const { live, backfilled } = await syncPrices();
    // 往前補了舊歷史（兩年均線等指標會變），或手動 ?rebuild=signals（規則修改後）：訊號紀錄整段重算
    if (backfilled || req.nextUrl.searchParams.get("rebuild") === "signals") await resetSignals();
    const history = await loadHistory();
    await syncSignals(history);
    data = quotesAsOf(history, undefined, live);
    signals = await recentSignals(365);
  } catch (e) {
    // 資料表尚未建立或 Supabase 無法連線：退回直接抓 Yahoo，頁面照常顯示
    storeError = e instanceof Error ? e.message : String(e);
    source = "yahoo";
    data = await directFromYahoo();
  }

  return NextResponse.json(
    { ok: true, data, signals, source, storeError, updatedAt: new Date().toISOString() },
    { headers: { "Cache-Control": "s-maxage=300, stale-while-revalidate=600" } },
  );
}
