// 個股日線的週線（5 日）、月線（20 日）、年線（240 日）均線，存在 dmao_stock_prices 的 ma5／ma20／ma240 欄位。
// 用未還原的收盤價算；天數不足的日子留空。欄位要先執行 supabase/stock-ma.sql 建立。
import { getSupabase } from "@/lib/supabase";
import { fetchAllRows } from "@/lib/supabase-paginate";

export { MA_LINES, type MaKey } from "@/lib/stock-ma-lines";

const LOOKBACK = 239; // 年線要往前 239 天的收盤
const round4 = (v: number) => Math.round(v * 10000) / 10000;

type Row = { date: string; open: number; high: number; low: number; close: number; volume: number | null };

// 從 fromDate 起重算這檔的均線並寫回。新寫入的日線（或被修正的收盤）會影響之後 240 天的均線，所以一路算到最新
export async function recomputeMa(ticker: string, fromDate: string): Promise<number> {
  const sb = getSupabase();
  const before = await sb
    .from("dmao_stock_prices")
    .select("date, close")
    .eq("ticker", ticker)
    .lt("date", fromDate)
    .order("date", { ascending: false })
    .limit(LOOKBACK);
  if (before.error) throw new Error(before.error.message);
  const { rows: after, error } = await fetchAllRows<Row>((from, to) =>
    sb.from("dmao_stock_prices")
      .select("date, open, high, low, close, volume")
      .eq("ticker", ticker)
      .gte("date", fromDate)
      .order("date", { ascending: true })
      .range(from, to),
  );
  if (error) throw new Error(error);
  if (after.length === 0) return 0;

  const closes = [...(before.data ?? []).reverse().map((r) => Number(r.close)), ...after.map((r) => Number(r.close))];
  const offset = closes.length - after.length;
  // 前綴和：任一區間平均 O(1)
  const sum = [0];
  for (const c of closes) sum.push(sum[sum.length - 1] + c);
  const ma = (i: number, n: number) => (i + 1 >= n ? round4((sum[i + 1] - sum[i + 1 - n]) / n) : null);

  const now = new Date().toISOString();
  const records = after.map((r, k) => {
    const i = offset + k;
    return {
      ticker, date: r.date, open: r.open, high: r.high, low: r.low, close: r.close, volume: r.volume,
      ma5: ma(i, 5), ma20: ma(i, 20), ma240: ma(i, 240), updated_at: now,
    };
  });
  for (let i = 0; i < records.length; i += 500) {
    const { error: e } = await sb.from("dmao_stock_prices").upsert(records.slice(i, i + 500), { onConflict: "ticker,date" });
    if (e) throw new Error(e.message);
  }
  return records.length;
}
