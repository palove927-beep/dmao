import type { MonthBar } from "@/lib/long-ma";

// Yahoo 月 K（未還原；收盤只調整分割，不調整股利）。伺服器端用
export async function fetchMonthly(symbol: string, range = "15y"): Promise<MonthBar[]> {
  const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1mo&range=${range}`, {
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
