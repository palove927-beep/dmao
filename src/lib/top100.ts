// ② 位置：權值 100 大有多少落入長週期均線之下（3-1I：指數會被台積電「美化」，要看權值股的真實深度）。
// 名單：上市＋上櫃普通股市值前 100 名（發行股數 × 最新收盤，每天重排）
//   上市：證交所 OpenAPI 的上市公司基本資料（已發行普通股數）＋每日收盤
//   上櫃：櫃買中心每日收盤行情（含發行股數）
// 均線：Yahoo 月 K 收盤（未還原）的兩年／五年／十年線，與個股頁「長均位階」同一套算法
import { longMa } from "@/lib/long-ma";
import { fetchMonthly } from "@/lib/yahoo-monthly";
import type { Top100, Top100Stock } from "@/lib/macro-regime";
import { loadTop100History, saveTop100Day, type Top100Day } from "@/lib/macro-store";

const UA = { "User-Agent": "Mozilla/5.0" };
type Cap = { code: string; name: string; market: "twse" | "tpex"; cap: number; close: number };

const num = (s: unknown) => {
  const v = Number(String(s ?? "").replace(/,/g, "").trim());
  return Number.isFinite(v) ? v : null;
};
// 四碼普通股；排除 ETF（00 開頭）、特別股（代號帶字母）、TDR（91 開頭六碼）
const isCommon = (code: string) => /^[1-9]\d{3}$/.test(code);

async function getJson(url: string) {
  const res = await fetch(url, { headers: UA, cache: "no-store", signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`${new URL(url).host} ${res.status}`);
  return res.json();
}

// 回傳市值（元）由大到小，以及資料日期（YYYY-MM-DD）
async function fetchCaps(): Promise<{ date: string; caps: Cap[] }> {
  const [quotes, info] = await Promise.all([
    getJson("https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL") as Promise<Record<string, string>[]>,
    getJson("https://openapi.twse.com.tw/v1/opendata/t187ap03_L") as Promise<Record<string, string>[]>,
  ]);
  const shares = new Map(info.map((r) => [String(r["公司代號"]).trim(), num(r["已發行普通股數或TDR原股發行股數"])]));
  const roc = String(quotes[0]?.Date ?? "");
  if (!/^\d{7}$/.test(roc)) throw new Error("證交所收盤資料日期讀取失敗");
  const date = `${Number(roc.slice(0, 3)) + 1911}-${roc.slice(3, 5)}-${roc.slice(5, 7)}`;
  const caps: Cap[] = [];
  for (const r of quotes) {
    const code = String(r.Code).trim(), c = num(r.ClosingPrice), sh = shares.get(code);
    if (isCommon(code) && c && sh) caps.push({ code, name: String(r.Name).trim(), market: "twse", cap: c * sh, close: c });
  }

  // 上櫃：同一個交易日的收盤行情
  const o = await getJson(`https://www.tpex.org.tw/www/zh-tw/afterTrading/otc?date=${encodeURIComponent(date.replace(/-/g, "/"))}&type=EW&response=json`);
  const t = o?.tables?.[0] as { fields?: string[]; data?: unknown[][] } | undefined;
  const f = (name: string) => t?.fields?.findIndex((x) => x.trim() === name) ?? -1;
  const ci = f("收盤"), si = f("發行股數");
  if (!t?.data?.length || ci < 0 || si < 0) throw new Error("櫃買中心收盤行情讀取失敗");
  for (const r of t.data) {
    const code = String(r[0]).trim(), c = num(r[ci]), sh = num(r[si]);
    if (isCommon(code) && c && sh) caps.push({ code, name: String(r[1]).trim(), market: "tpex", cap: c * sh, close: c });
  }
  return { date, caps: caps.sort((a, b) => b.cap - a.cap) };
}

async function pool<T, R>(items: T[], n: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }));
  return out;
}

// 月線一天變化不大：同一個執行環境內快取 6 小時
let memo: { at: number; data: Top100 } | null = null;
const TTL = 6 * 3600 * 1000;

export async function computeTop100(): Promise<Top100> {
  if (memo && Date.now() - memo.at < TTL) return memo.data;
  const { date, caps } = await fetchCaps();
  const top = caps.slice(0, 100);
  if (top.length < 100) throw new Error("市值排行讀取不完整");
  // 均線以資料日當天的收盤計算：月 K 只取到資料日所在月份，該月收盤以當天收盤代替；
  // 盤中或隔月初讀到的仍是上個交易日的數字，每日紀錄才一致
  const asOf = new Date(`${date}T12:00:00Z`);
  const ym = date.slice(0, 7);
  const stocks = await pool(top, 8, async (w, i): Promise<Top100Stock> => {
    const symbol = `${w.code}.${w.market === "tpex" ? "TWO" : "TW"}`;
    let bars = await fetchMonthly(symbol).catch(() => []);
    if (bars.length === 0) bars = await fetchMonthly(symbol).catch(() => []);
    bars = bars.filter((b) => b.date.slice(0, 7) <= ym);
    if (bars.length > 0 && bars[bars.length - 1].date.slice(0, 7) !== ym) bars.push({ date, close: w.close });
    const price = w.close;
    const r = bars.length > 0 ? longMa(bars, price, asOf) : null;
    const [y2, y5, y10] = r?.lines.map((l) => l.ma) ?? [null, null, null];
    return {
      rank: i + 1, code: w.code, name: w.name, market: w.market, cap: Math.round(w.cap / 1e8),
      price, ma2y: y2, ma5y: y5, ma10y: y10,
    };
  });
  const data = summarize(stocks, date);
  memo = { at: Date.now(), data };
  // 每日紀錄：資料庫連不上不影響顯示
  await saveTop100Day({ date, y2: data.y2.pct, y5: data.y5.pct, y10: data.y10.pct, w5: data.y5.weightPct }).catch(() => {});
  return data;
}

function summarize(stocks: Top100Stock[], date: string): Top100 {
  const below = (k: "ma2y" | "ma5y" | "ma10y") => {
    const has = stocks.filter((s) => s.price != null && s[k] != null);
    const hit = has.filter((s) => s.price! < s[k]!);
    const w = has.reduce((a, s) => a + s.cap, 0);
    return {
      n: has.length,
      count: hit.length,
      pct: has.length ? (hit.length / has.length) * 100 : null,
      weightPct: w > 0 ? (hit.reduce((a, s) => a + s.cap, 0) / w) * 100 : null,
    };
  };
  return { asOf: new Date().toISOString(), date, y2: below("ma2y"), y5: below("ma5y"), y10: below("ma10y"), stocks };
}

export async function top100History(): Promise<Top100Day[]> {
  return loadTop100History().catch(() => []);
}
