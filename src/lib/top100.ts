// ② 位置：權值 100 大有多少落入長週期均線之下（3-1I：指數會被台積電「美化」，要看權值股的真實深度）。
// 名單：期交所「臺灣證券交易所發行量加權股價指數成分股暨市值比重」前 100 名；
// 均線：Yahoo 月 K 收盤（未還原）的兩年／五年／十年線，與個股頁「長均位階」同一套算法
import { longMa } from "@/lib/long-ma";
import { fetchMonthly } from "@/lib/yahoo-monthly";
import type { Top100, Top100Stock } from "@/lib/macro-regime";

const TAIFEX_URL = "https://www.taifex.com.tw/cht/9/futuresQADetail";

type Weight = { rank: number; code: string; name: string; weight: number };

async function fetchWeights(): Promise<Weight[]> {
  const res = await fetch(TAIFEX_URL, { headers: { "User-Agent": "Mozilla/5.0" }, cache: "no-store", signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`期交所 ${res.status}`);
  const html = await res.text();
  const out: Weight[] = [];
  // 每列有左右兩組：排行、證券代號、證券名稱、市值佔大盤比重
  for (const tr of html.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) ?? []) {
    const cells = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1].replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").trim());
    for (let i = 0; i + 3 < cells.length; i += 4) {
      const rank = Number(cells[i]), code = cells[i + 1], weight = Number(cells[i + 3].replace("%", ""));
      if (Number.isInteger(rank) && rank > 0 && /^\d{4,6}[A-Z]?$/.test(code) && Number.isFinite(weight)) {
        out.push({ rank, code, name: cells[i + 2], weight });
      }
    }
  }
  return out.sort((a, b) => a.rank - b.rank);
}

async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}

// 月線一天變化不大：同一個執行環境內快取 6 小時
let memo: { at: number; data: Top100 } | null = null;
const TTL = 6 * 3600 * 1000;

export async function computeTop100(): Promise<Top100> {
  if (memo && Date.now() - memo.at < TTL) return memo.data;
  const weights = (await fetchWeights()).slice(0, 100);
  if (weights.length < 100) throw new Error("期交所權值排行讀取不完整");
  const today = new Date();
  const stocks = await pool(weights, 8, async (w): Promise<Top100Stock> => {
    let bars = await fetchMonthly(`${w.code}.TW`).catch(() => []);
    if (bars.length === 0) bars = await fetchMonthly(`${w.code}.TW`).catch(() => []);
    const price = bars.at(-1)?.close ?? null;
    const r = price != null ? longMa(bars, price, today) : null;
    const [y2, y5, y10] = r?.lines.map((l) => l.ma) ?? [null, null, null];
    return { rank: w.rank, code: w.code, name: w.name, weight: w.weight, price, ma2y: y2, ma5y: y5, ma10y: y10 };
  });
  const data = summarize(stocks);
  memo = { at: Date.now(), data };
  return data;
}

function summarize(stocks: Top100Stock[]): Top100 {
  const below = (k: "ma2y" | "ma5y" | "ma10y") => {
    const has = stocks.filter((s) => s.price != null && s[k] != null);
    const hit = has.filter((s) => s.price! < s[k]!);
    const w = has.reduce((a, s) => a + s.weight, 0);
    return {
      n: has.length,
      count: hit.length,
      pct: has.length ? (hit.length / has.length) * 100 : null,
      weightPct: w > 0 ? (hit.reduce((a, s) => a + s.weight, 0) / w) * 100 : null,
    };
  };
  return { asOf: new Date().toISOString(), y2: below("ma2y"), y5: below("ma5y"), y10: below("ma10y"), stocks };
}
