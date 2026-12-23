"use client";

import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import Link from "next/link";
import { Layers } from "lucide-react";
import { useRouter } from "next/navigation";
import PageHeader from "@/components/PageHeader";
import { annotationKeywords, renderParagraph } from "@/lib/highlight";
import { stockNameOr } from "@/lib/stock-name";
import { findMacro } from "@/lib/macro";
import MacroSignalPanel from "@/components/MacroSignalPanel";
import LongMaPanel from "@/components/LongMaPanel";
import { MA_LINES } from "@/lib/stock-ma-lines";
import type { TrackQuote } from "@/app/api/track/route";
import {
  ComposedChart, Bar, BarChart, Cell, Area, Line, XAxis, YAxis, Tooltip,
  ResponsiveContainer, CartesianGrid, ReferenceDot, ReferenceLine,
} from "recharts";

type PricePoint = {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  // 週線／月線／年線（台股，存在 dmao_stock_prices）
  ma5?: number | null;
  ma20?: number | null;
  ma240?: number | null;
};

type HistoryData = {
  ticker: string;
  name: string;
  currency?: "TWD" | "USD";
  prices: PricePoint[];
};

type ChartMode = "candlestick" | "line";
type DateRange = "1m" | "3m" | "6m" | "1y";

const dateRanges: { key: DateRange; label: string; days: number }[] = [
  { key: "1m", label: "1M", days: 30 },
  { key: "3m", label: "3M", days: 90 },
  { key: "6m", label: "6M", days: 180 },
  { key: "1y", label: "1Y", days: 366 },
];

function filterByRange(prices: PricePoint[], range: DateRange): PricePoint[] {
  const days = dateRanges.find((r) => r.key === range)!.days;
  const cutoff = new Date(Date.now() - days * 24 * 3600 * 1000).toISOString().slice(0, 10);
  return prices.filter((p) => p.date >= cutoff);
}

function formatDateShort(d: string) {
  const dt = new Date(d);
  return `${dt.getMonth() + 1}/${dt.getDate()}`;
}

function formatDateFull(d: string) {
  const dt = new Date(d);
  return `${dt.getFullYear()}/${String(dt.getMonth() + 1).padStart(2, "0")}/${String(dt.getDate()).padStart(2, "0")}`;
}

function pickTicks(prices: PricePoint[], count = 10): string[] {
  if (prices.length === 0) return [];
  const step = Math.max(1, Math.floor(prices.length / count));
  return prices.filter((_, i) => i % step === 0).map((p) => p.date);
}

type CandleData = PricePoint & {
  bodyLow: number;
  candleBody: number;
  isUp: boolean;
};

// ─── 標記資料 ─────────────────────────────────────────────
type AnnotationRow = {
  id: string;
  ticker: string;
  stock_name: string;
  paragraph: string;
  is_summary: boolean;
  article_id: string;
  aliases?: string[];
  // 同段落中所有被標記的個股（含其他股票），由 /api/annotations 回傳
  paragraph_stocks?: { ticker: string; stock_name: string; aliases?: string[] }[];
  dmao_articles: { id: string; title: string; article_date: string | null } | null;
};

// 標記段落卡片：每則獨立成卡，避免相鄰文章之間界線不明顯
const annotationCardStyle: React.CSSProperties = {
  background: "#fff",
  border: "1px solid #e5e7eb",
  borderRadius: 8,
  padding: "12px 16px",
};

const annotationHeadStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "baseline",
  justifyContent: "space-between",
  gap: 12,
  fontSize: 13,
  color: "#666",
  marginBottom: 8,
  paddingBottom: 8,
  borderBottom: "1px solid #f1f5f9",
};

const annotationLinkStyle: React.CSSProperties = {
  flex: "0 0 auto",
  color: "#1a56db",
  fontSize: 12,
  textDecoration: "none",
  whiteSpace: "nowrap",
};

// 段落內要標色的關鍵字：同段落所有被標記的個股（名稱／代碼／別名）；
// ─── 文章事件圖釘 ─────────────────────────────────────────
type ArticleParagraph = { text: string; is_summary: boolean };
type ArticleEvent = { id: string; title: string; date: string; paragraphs: ArticleParagraph[] };
type ArticlePinGroup = { date: string; articles: ArticleEvent[] };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function ArticlePinShape(props: any) {
  // 導航交給呼叫端（它拿得到 router），這裡維持單純的圖形元件
  const { cx, cy, pin, onHover, onLeave, onSelect } = props as {
    cx?: number;
    cy?: number;
    pin: ArticlePinGroup;
    onHover: (pin: ArticlePinGroup, x: number, y: number) => void;
    onLeave: () => void;
    onSelect: (articleId: string) => void;
  };
  if (cx == null || cy == null) return null;
  return (
    <g
      style={{ cursor: "pointer" }}
      onClick={() => onSelect(pin.articles[0].id)}
      onMouseEnter={() => onHover(pin, cx, cy)}
      onMouseLeave={onLeave}
    >
      {/* 放大 hover/點擊範圍 */}
      <circle cx={cx} cy={cy} r={12} fill="transparent" />
      <circle cx={cx} cy={cy} r={6} fill="#1a56db" stroke="#fff" strokeWidth={1.5} />
      {pin.articles.length > 1 ? (
        <text x={cx} y={cy + 3} fontSize={8.5} fontWeight="bold" fill="#fff" textAnchor="middle">
          {pin.articles.length}
        </text>
      ) : (
        <circle cx={cx} cy={cy} r={2} fill="#fff" />
      )}
    </g>
  );
}

// 漲停紅底、跌停綠底
function limitBadgeStyle(limit: "up" | "down"): React.CSSProperties {
  return {
    padding: "2px 10px",
    borderRadius: 6,
    background: limit === "up" ? "#dc2626" : "#15803d",
    color: "#fff",
  };
}

function YahooIcon({ size = 20 }: { size?: number }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 3386.34 3010.5"
      width={size}
      height={size}
      shapeRendering="geometricPrecision"
      textRendering="geometricPrecision"
      imageRendering="optimizeQuality"
      fillRule="evenodd"
      clipRule="evenodd"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M0 732.88h645.84l376.07 962.1 380.96-962.1h628.76l-946.8 2277.62H451.98l259.19-603.53L.02 732.88zm2763.84 768.75h-704.26L2684.65 0l701.69.03-622.5 1501.6zm-519.78 143.72c216.09 0 391.25 175.17 391.25 391.22 0 216.06-175.16 391.23-391.25 391.23-216.06 0-391.19-175.17-391.19-391.23 0-216.05 175.16-391.22 391.19-391.22z"
        fill="#5f01d1"
        fillRule="nonzero"
      />
    </svg>
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function CandlestickShape(props: any) {
  const { x, y, width, height, payload } = props;
  if (!payload) return null;
  const { high, low, bodyLow, candleBody, isUp } = payload as CandleData;
  const bodyHigh = bodyLow + candleBody;

  const fill = isUp ? "#dc2626" : "#16a34a";
  const candleWidth = Math.max(width * 0.7, 1);
  const cx = x + width / 2;
  const bodyX = cx - candleWidth / 2;

  // y = top of visible candle body (bodyHigh in price)
  // y + height = bottom of visible candle body (bodyLow in price)
  // Calculate pixel-per-price scale from the body
  const scale = candleBody > 0 && height > 0 ? height / candleBody : 0;
  const wickTop = scale > 0 ? y - (high - bodyHigh) * scale : y;
  const wickBottom = scale > 0 ? y + height + (bodyLow - low) * scale : y + height;
  const bodyH = Math.max(height, 1);

  return (
    <g>
      <line x1={cx} y1={wickTop} x2={cx} y2={wickBottom} stroke={fill} strokeWidth={1} />
      <rect x={bodyX} y={y} width={candleWidth} height={bodyH} fill={fill} stroke={fill} strokeWidth={0.5} />
    </g>
  );
}

// 游標讀值改顯示在圖表上方的固定列，tooltip 本身只負責畫十字游標、不畫卡片，
// 免得浮動卡片蓋住游標附近的走勢
const noTooltipCard = () => null;
const tooltipCursor = { stroke: "#94a3b8", strokeDasharray: "3 3" };

// 個股走勢頁的主體：/stock/[ticker] 與 /macro/[id]（總經項目，ticker 為 macro-<id>）共用
export default function StockDetail({ ticker }: { ticker: string }) {
  const router = useRouter();
  // 站內換頁走 router，不要用 window.location（那會整頁重載）
  const openArticle = useCallback((articleId: string) => {
    router.push(`/articles/${articleId}`);
  }, [router]);
  const [data, setData] = useState<HistoryData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [chartMode, setChartMode] = useState<ChartMode>("candlestick");
  const [dateRange, setDateRange] = useState<DateRange>("1y");
  const [showMa, setShowMa] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [quote, setQuote] = useState<TrackQuote | null>(null);
  const [articleEvents, setArticleEvents] = useState<ArticleEvent[]>([]);
  const [annotationRows, setAnnotationRows] = useState<AnnotationRow[]>([]);
  // wrapW 在 hover 當下量測並存起來，render 期間不去讀 ref
  const [hoverPin, setHoverPin] = useState<{ pin: ArticlePinGroup; x: number; y: number; wrapW: number } | null>(null);
  // 游標停在哪一根 K 棒（null = 沒有 hover，讀值列顯示最新一日）
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chartWrapRef = useRef<HTMLDivElement>(null);

  // recharts 的 onMouseMove 會帶目前游標對應的資料索引；
  // v3 給的是字串（"18"）、v2 是數字，兩種都接
  const handleChartMove = useCallback((state: { activeTooltipIndex?: unknown }) => {
    const raw = state?.activeTooltipIndex;
    const parsed = typeof raw === "number" ? raw : typeof raw === "string" && raw !== "" ? Number(raw) : NaN;
    const idx = Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
    setHoverIdx((prev) => (prev === idx ? prev : idx));
  }, []);
  const handleChartLeave = useCallback(() => setHoverIdx(null), []);

  const showPinPopup = useCallback((pin: ArticlePinGroup, x: number, y: number) => {
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    setHoverPin({ pin, x, y, wrapW: chartWrapRef.current?.clientWidth ?? 800 });
  }, []);

  const hidePinPopupSoon = useCallback(() => {
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = setTimeout(() => setHoverPin(null), 200);
  }, []);

  const cancelPinPopupHide = useCallback(() => {
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
  }, []);

  // 該股被標記的文章（K 線圖事件圖釘用）
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/annotations?ticker=${ticker}`)
      .then((r) => r.json())
      .then((json) => {
        if (cancelled || !json.ok) return;
        setAnnotationRows(json.annotations);
        const seen = new Map<string, ArticleEvent>();
        for (const ann of json.annotations) {
          const art = ann.dmao_articles;
          if (!art?.article_date) continue;
          let ev = seen.get(ann.article_id);
          if (!ev) {
            ev = {
              id: ann.article_id,
              title: art.title || "無標題",
              date: String(art.article_date).slice(0, 10),
              paragraphs: [],
            };
            seen.set(ann.article_id, ev);
          }
          if (ann.paragraph) {
            // AI 摘要排最前面
            if (ann.is_summary) ev.paragraphs.unshift({ text: ann.paragraph, is_summary: true });
            else ev.paragraphs.push({ text: ann.paragraph, is_summary: false });
          }
        }
        setArticleEvents(Array.from(seen.values()));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [ticker]);

  // 今日即時報價（含當日漲跌）。按「重新抓取」時 quoteTick 加一，立刻重抓一次
  const [quoteTick, setQuoteTick] = useState(0);
  useEffect(() => {
    const isTw = /^\d{4,6}$/.test(ticker);
    const isUs = /^[A-Za-z][A-Za-z0-9.-]*$/.test(ticker);
    if (!isTw && !isUs) return;
    let cancelled = false;
    const load = async () => {
      try {
        // 台股走 /api/track，美股走 /api/us-quote，兩者回傳形狀相同
        const res = await fetch(isTw ? `/api/track?tickers=${ticker}` : `/api/us-quote?ticker=${ticker}`);
        const json = await res.json();
        if (!cancelled && json.ok && json.data[ticker]) setQuote(json.data[ticker]);
      } catch {
        // ignore
      }
    };
    load();
    const interval = setInterval(load, 30000);
    return () => { cancelled = true; clearInterval(interval); };
  }, [ticker, quoteTick]);

  // loading 初值就是 true，首次載入不需要再設一次；
  // 「重新抓取」的 refreshing 由事件處理器負責，不放在 effect 裡
  const fetchData = useCallback(async (refresh = false) => {
    const url = refresh ? `/api/stock-history/${ticker}?refresh=1` : `/api/stock-history/${ticker}`;
    try {
      const res = await fetch(url);
      const json = await res.json();
      if (json.ok) { setData(json); setError(null); }
      else setError(json.error ?? "載入失敗");
    } catch {
      setError("網路錯誤");
    } finally {
      setLoading(false);
      setRefreshing(false);
      setFetchedAt(Date.now());
    }
  }, [ticker]);

  // 「重新抓取」一分鐘內只能按一次，避免過度操作（外部行情站對連續請求敏感）
  const REFRESH_COOLDOWN = 60;
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (fetchedAt == null) return;
    const id = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t - fetchedAt > (REFRESH_COOLDOWN + 1) * 1000) clearInterval(id);
    }, 1000);
    return () => clearInterval(id);
  }, [fetchedAt]);
  const cooldownLeft = fetchedAt == null
    ? 0
    : Math.min(REFRESH_COOLDOWN, Math.max(0, REFRESH_COOLDOWN - Math.floor((now - fetchedAt) / 1000)));

  // 同上：setState 都在 await 之後，包一層本地 async 讓非同步的事實看得出來
  useEffect(() => {
    const run = async () => { await fetchData(); };
    run();
  }, [fetchData]);

  // 走勢圖最後一根跟著即時報價更新，否則盤中上方現價（每 30 秒更新）與 K 線最後一根
  // （載入時抓一次）會對不上。只有確認最後一根是「今天」才改：即時報價的昨收
  // 等於倒數第二根的收盤；最後一根若是昨天就不動，避免把今天的價格寫到昨天
  const allPrices = useMemo(() => {
    const base = data?.prices ?? [];
    const live = quote?.price;
    const y = quote?.yesterday;
    if (base.length < 2 || live == null || y == null || y <= 0) return base;
    const prev = base[base.length - 2].close;
    if (Math.abs(prev - y) / y > 0.001) return base;
    const last = base[base.length - 1];
    const merged = {
      ...last,
      close: live,
      ...(last.high != null ? { high: Math.max(last.high, live) } : {}),
      ...(last.low != null ? { low: Math.min(last.low, live) } : {}),
    };
    return [...base.slice(0, -1), merged];
  }, [data, quote]);
  const prices = filterByRange(allPrices, dateRange);
  const hasOhlc = prices.length > 0 && prices[0].open != null;

  const candleData: CandleData[] = prices.map((p) => {
    const o = p.open ?? p.close;
    const h = p.high ?? p.close;
    const l = p.low ?? p.close;
    const isUp = p.close >= o;
    const bodyLow = Math.min(o, p.close);
    const bodyHigh = Math.max(o, p.close);
    return {
      ...p,
      open: o,
      high: h,
      low: l,
      bodyLow,
      candleBody: Math.max(bodyHigh - bodyLow, 0.01),
      isUp,
    };
  });

  // 只有顯示的是即時報價時才標漲跌停（歷史收盤價沒有漲跌停資訊）
  const showLimit = quote?.price != null ? quote.limit : null;

  const latest = prices[prices.length - 1]?.close;
  const first = prices[0]?.close;
  const change = latest != null && first != null ? latest - first : null;
  const changePct = change != null && first ? (change / first) * 100 : null;
  const isUp = (change ?? 0) >= 0;
  const rangeLabel = dateRanges.find((r) => r.key === dateRange)!.label;

  // 有均線資料才畫；Y 軸範圍把顯示中的均線一起算進去，線才不會被裁掉
  const hasMa = prices.some((p) => p.ma5 != null || p.ma20 != null || p.ma240 != null);
  const maOn = hasMa && showMa;
  const maVals = maOn ? prices.flatMap((p) => MA_LINES.map((m) => p[m.key]).filter((v): v is number => v != null)) : [];
  const allLows = [...candleData.map((p) => p.low), ...maVals];
  const allHighs = [...candleData.map((p) => p.high), ...maVals];
  const minVal = allLows.length ? Math.min(...allLows) : 0;
  const maxVal = allHighs.length ? Math.max(...allHighs) : 0;
  const pad = (maxVal - minVal) * 0.06;
  const yMin = Math.floor((minVal - pad) / 5) * 5;
  const yMax = Math.ceil((maxVal + pad) / 5) * 5;

  // 文章事件對齊到區間內最近的交易日
  const pinGroups: ArticlePinGroup[] = (() => {
    if (prices.length === 0 || articleEvents.length === 0) return [];
    const firstDate = prices[0].date;
    const lastDate = prices[prices.length - 1].date;
    const groups = new Map<string, ArticleEvent[]>();
    for (const ev of articleEvents) {
      if (ev.date < firstDate || ev.date > lastDate) continue;
      const snapped = prices.find((p) => p.date >= ev.date)?.date ?? lastDate;
      if (!groups.has(snapped)) groups.set(snapped, []);
      groups.get(snapped)!.push(ev);
    }
    return Array.from(groups, ([date, articles]) => ({
      date,
      articles: [...articles].sort((a, b) => b.date.localeCompare(a.date)),
    }));
  })();

  const volumeData = candleData.map((p) => ({
    date: p.date,
    volume: p.volume ?? 0,
    isUp: p.isUp,
  }));
  // 台股成交量以「張」（千股）計；美股沒有張的概念，直接以「股」計
  const isUsd = data?.currency === "USD";
  const volumeUnit = isUsd ? "股" : "張";
  const maxVolume = Math.max(...volumeData.map((v) => v.volume), 0);

  // 圖表上方的游標讀值列：沒有 hover 時顯示最新一日
  const readoutIdx = hoverIdx != null && hoverIdx < candleData.length ? hoverIdx : candleData.length - 1;
  const readout = candleData[readoutIdx];
  const readoutPrev = candleData[readoutIdx - 1];
  const readoutChange = readout && readoutPrev ? readout.close - readoutPrev.close : null;
  const readoutPct = readoutChange != null && readoutPrev ? (readoutChange / readoutPrev.close) * 100 : null;

  // volume 以「股」儲存；刻度、提示框、讀值列：台股換成張、美股維持股，小數無條件捨去
  function formatVolume(v: number) {
    return Math.floor(isUsd ? v : v / 1000).toLocaleString();
  }
  // 量圖左側刻度寬度有限：美股股數動輒上億，刻度改用 K／M／B（小數無條件捨去）
  function formatVolumeTick(v: number) {
    if (isUsd) {
      if (v >= 1e9) return `${Math.floor(v / 1e9)}B`;
      if (v >= 1e6) return `${Math.floor(v / 1e6)}M`;
      if (v >= 1e3) return `${Math.floor(v / 1e3)}K`;
    }
    return formatVolume(v);
  }

  const toggleStyle = (active: boolean): React.CSSProperties => ({
    padding: "5px 14px",
    fontSize: 13,
    border: "1px solid #1a56db",
    background: active ? "#1a56db" : "#fff",
    color: active ? "#fff" : "#1a56db",
    cursor: "pointer",
    fontWeight: active ? "bold" : "normal",
  });

  // 標記段落內容只跟 annotationRows 有關；獨立 memo 起來，游標在圖表上移動
  // 觸發 re-render 時就不會重跑每張卡片的關鍵字標色
  const annotationSection = useMemo(() => {
    if (annotationRows.length === 0) return null;
    return (
      <div style={{ marginTop: 32 }}>
        <h2 style={{ fontSize: 17, fontWeight: "bold", margin: "0 0 12px", color: "#1e3a5f" }}>
          標記段落
          <span style={{ marginLeft: 8, fontSize: 13, fontWeight: "normal", color: "#9ca3af" }}>
            {annotationRows.length} 筆
          </span>
        </h2>
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {annotationRows.map((ann) => (
            <div key={ann.id} style={annotationCardStyle}>
              <div style={annotationHeadStyle}>
                <span style={{ minWidth: 0, flex: "1 1 auto" }}>
                  <strong style={{ color: "#1e3a5f" }}>{ann.dmao_articles?.title || "無標題"}</strong>
                  {ann.dmao_articles?.article_date && (
                    <span style={{ marginLeft: 8, color: "#9ca3af", fontSize: 12 }}>
                      {new Date(ann.dmao_articles.article_date).toLocaleDateString("zh-TW")}
                    </span>
                  )}
                </span>
                <a href={`/articles/${ann.article_id}`} style={annotationLinkStyle}>
                  查看全文 →
                </a>
              </div>
              <div style={{ fontSize: 14, color: "#333", lineHeight: 1.7, whiteSpace: "pre-wrap" }}>
                {ann.is_summary && (
                  <span style={{ fontSize: 11, padding: "1px 6px", borderRadius: 4, background: "#fef3c7", color: "#92400e", marginRight: 6 }}>AI 摘要</span>
                )}
                {renderParagraph(ann.paragraph, annotationKeywords(ann))}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }, [annotationRows]);

  return (
    <div style={{ maxWidth: 860, margin: "0 auto", padding: "20px 24px", fontFamily: "sans-serif", background: "#fff", color: "#222", minHeight: "100vh" }}>
      <PageHeader />

      <div style={{ margin: "20px 0" }}>
        {loading ? (
          <div style={{ color: "#999" }}>載入中...</div>
        ) : error ? (
          <div style={{ marginTop: 32 }}>
            <div style={{ fontSize: 16, color: "#374151", marginBottom: 8 }}>{stockNameOr(ticker)}</div>
            <div style={{ fontSize: 14, color: "#9ca3af", padding: "20px 0", borderTop: "1px solid #e5e7eb" }}>
              {error}
            </div>
          </div>
        ) : data && (
          <>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <h1 style={{ fontSize: 26, fontWeight: "bold", margin: 0 }}>
                {data.name === ticker ? stockNameOr(ticker) : data.name}
              </h1>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 15, color: "#6b7280" }}>
                {/* 總經項目（macro-sox）顯示 Yahoo 代號；櫃買、美債 2 年期不是 Yahoo 來源，只顯示名稱 */}
                {findMacro(ticker) ? (findMacro(ticker)!.source ? "" : findMacro(ticker)!.symbol) : ticker}
                {!findMacro(ticker)?.source && (
                <a
                  href={/^\d+$/.test(ticker) ? `https://tw.stock.yahoo.com/quote/${ticker}` : `https://finance.yahoo.com/quote/${encodeURIComponent(findMacro(ticker)?.symbol ?? ticker)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={`在 Yahoo 股市查看 ${ticker}`}
                  style={{ display: "inline-flex", alignItems: "center", lineHeight: 0 }}
                >
                  <YahooIcon />
                </a>
                )}
              </span>
              {/* 總經項目：標題列最右邊放「疊圖比較」，帶入目前項目 */}
              {findMacro(ticker) && (
                <Link
                  href={`/macro/compare?a=${findMacro(ticker)!.key}&b=${findMacro(ticker)!.key === "twii" ? "twoii" : "twii"}`}
                  className="sd-cmp"
                  title={`把${findMacro(ticker)!.label}跟其他項目疊在同一張圖比較`}
                >
                  <Layers size={15} strokeWidth={2} />
                  疊圖比較
                </Link>
              )}
              <style dangerouslySetInnerHTML={{ __html: `
                .sd-cmp { margin-left:auto; display:inline-flex; align-items:center; gap:6px; font-size:13px; font-weight:600;
                  color:#1a56db; background:#eff6ff; border:1px solid #bfdbfe; border-radius:999px; padding:5px 12px;
                  text-decoration:none; white-space:nowrap; transition:background .15s, color .15s; }
                .sd-cmp:hover { background:#1a56db; color:#fff; border-color:#1a56db; }
              ` }} />
            </div>

            {(latest != null || quote?.price != null) && (
              <div style={{ display: "flex", alignItems: "baseline", gap: 12, margin: "10px 0 4px", flexWrap: "wrap" }}>
                <span
                  title={showLimit ? (showLimit === "up" ? "漲停" : "跌停") : undefined}
                  style={{
                    fontSize: 32,
                    fontWeight: "bold",
                    ...(showLimit ? limitBadgeStyle(showLimit) : null),
                  }}
                >
                  {(quote?.price ?? latest)!.toFixed(2)}
                </span>
                {quote?.change != null && quote?.changePercent != null && (
                  <span style={{
                    fontSize: 15,
                    fontWeight: "bold",
                    color: quote.change > 0 ? "#dc2626" : quote.change < 0 ? "#15803d" : "#6b7280",
                  }}>
                    {quote.change > 0 ? "▲" : quote.change < 0 ? "▼" : "—"} {quote.change > 0 ? "+" : ""}{quote.change.toFixed(2)}（{quote.changePercent > 0 ? "+" : ""}{quote.changePercent}%）今日
                  </span>
                )}
                {change != null && changePct != null && (
                  <span style={{ fontSize: 14, fontWeight: "bold", color: isUp ? "#dc2626" : "#15803d" }}>
                    {isUp ? "▲" : "▼"} {Math.abs(change).toFixed(2)} ({Math.abs(changePct).toFixed(1)}%) {rangeLabel}
                  </span>
                )}
              </div>
            )}

            {/* 手機寬度放不下一排時換行（倒數文字「54 秒後可重新抓取」會把按鈕擠出畫面） */}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 16 }}>
              <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "6px 12px" }}>
                <div style={{ display: "flex" }}>
                  {dateRanges.map((r, i) => (
                    <button
                      key={r.key}
                      onClick={() => setDateRange(r.key)}
                      style={{
                        padding: "4px 12px",
                        fontSize: 13,
                        border: "1px solid #d1d5db",
                        borderLeft: i === 0 ? "1px solid #d1d5db" : "none",
                        borderRadius: i === 0 ? "6px 0 0 6px" : i === dateRanges.length - 1 ? "0 6px 6px 0" : 0,
                        background: dateRange === r.key ? "#374151" : "#fff",
                        color: dateRange === r.key ? "#fff" : "#374151",
                        cursor: "pointer",
                        fontWeight: dateRange === r.key ? "bold" : "normal",
                      }}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
                <div style={{ fontSize: 12, color: "#9ca3af" }}>
                  {prices[0]?.date && prices[prices.length - 1]?.date &&
                    `${formatDateFull(prices[0].date)} – ${formatDateFull(prices[prices.length - 1].date)}`}
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginLeft: "auto" }}>
                <button
                  onClick={() => { setRefreshing(true); fetchData(true); setQuoteTick((t) => t + 1); }}
                  disabled={refreshing || cooldownLeft > 0}
                  title={cooldownLeft > 0 ? "一分鐘內只能重新抓取一次" : "重新抓取完整一年資料"}
                  style={{
                    padding: "5px 12px",
                    fontSize: 13,
                    border: "1px solid #d1d5db",
                    borderRadius: 6,
                    background: "#fff",
                    color: refreshing || cooldownLeft > 0 ? "#9ca3af" : "#374151",
                    cursor: refreshing || cooldownLeft > 0 ? "not-allowed" : "pointer",
                  }}
                >
                  {refreshing ? "重新抓取中..." : cooldownLeft > 0 ? `${cooldownLeft} 秒後可重新抓取` : "重新抓取"}
                </button>
                {hasMa && (
                  <button
                    onClick={() => setShowMa((v) => !v)}
                    title="週線 5 日、月線 20 日、年線 240 日均線（未還原權息的收盤價）"
                    style={{ ...toggleStyle(showMa), borderRadius: 6 }}
                  >
                    均線
                  </button>
                )}
                {hasOhlc && (
                  <div style={{ display: "flex" }}>
                    <button
                      onClick={() => setChartMode("candlestick")}
                      style={{ ...toggleStyle(chartMode === "candlestick"), borderRadius: "6px 0 0 6px" }}
                    >
                      K線
                    </button>
                    <button
                      onClick={() => setChartMode("line")}
                      style={{ ...toggleStyle(chartMode === "line"), borderRadius: "0 6px 6px 0", borderLeft: "none" }}
                    >
                      折線
                    </button>
                  </div>
                )}
              </div>
            </div>

            {readout && (
              <div style={{
                display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "2px 14px",
                fontSize: 13, color: "#374151", minHeight: 22, marginBottom: 2,
                fontVariantNumeric: "tabular-nums",
              }}>
                <span style={{ fontWeight: "bold", color: "#1e3a5f" }}>{formatDateFull(readout.date)}</span>
                {hasOhlc && (
                  <>
                    <span>開 <b>{readout.open.toFixed(2)}</b></span>
                    <span>高 <b style={{ color: "#dc2626" }}>{readout.high.toFixed(2)}</b></span>
                    <span>低 <b style={{ color: "#15803d" }}>{readout.low.toFixed(2)}</b></span>
                  </>
                )}
                <span>收 <b>{readout.close.toFixed(2)}</b></span>
                {readoutChange != null && readoutPct != null && (
                  <span style={{ fontWeight: "bold", color: readoutChange > 0 ? "#dc2626" : readoutChange < 0 ? "#15803d" : "#6b7280" }}>
                    {readoutChange > 0 ? "+" : ""}{readoutChange.toFixed(2)}（{readoutChange > 0 ? "+" : ""}{readoutPct.toFixed(2)}%）
                  </span>
                )}
                {readout.volume != null && readout.volume > 0 && (
                  <span>量 <b>{formatVolume(readout.volume)}</b> {volumeUnit}</span>
                )}
                {maOn && MA_LINES.map((m) => (
                  <span key={m.key} style={{ color: m.color }}>
                    {m.label} <b>{readout[m.key] != null ? readout[m.key]!.toFixed(2) : "-"}</b>
                  </span>
                ))}
              </div>
            )}

            <div ref={chartWrapRef} style={{ position: "relative" }}>
            {chartMode === "candlestick" && hasOhlc ? (
              <ResponsiveContainer width="100%" height={300}>
                <ComposedChart data={candleData} margin={{ top: 4, right: 8, bottom: 0, left: 8 }}
                  barGap={0} barCategoryGap="10%"
                  onMouseMove={handleChartMove} onMouseLeave={handleChartLeave}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                  <XAxis dataKey="date" hide />
                  <YAxis domain={[yMin, yMax]} allowDataOverflow tick={{ fontSize: 11, fill: "#9ca3af" }}
                    axisLine={false} tickLine={false} width={56}
                    tickFormatter={(v) => v.toLocaleString()} />
                  <Tooltip content={noTooltipCard} cursor={tooltipCursor} />
                  <Bar dataKey="bodyLow" stackId="candle" fill="transparent" stroke="none" isAnimationActive={false} />
                  <Bar dataKey="candleBody" stackId="candle" shape={<CandlestickShape />} isAnimationActive={false} />
                  {maOn && MA_LINES.map((m) => (
                    <Line key={m.key} dataKey={m.key} stroke={m.color} strokeWidth={1.2} dot={false} activeDot={false}
                      connectNulls={false} isAnimationActive={false} />
                  ))}
                  {pinGroups.map((pin) => (
                    <ReferenceLine key={`l-${pin.date}`} x={pin.date} stroke="#c7d2fe" strokeDasharray="3 3" />
                  ))}
                  {pinGroups.map((pin) => (
                    <ReferenceDot
                      key={`d-${pin.date}`}
                      x={pin.date}
                      y={yMax}
                      shape={<ArticlePinShape pin={pin} onHover={showPinPopup} onLeave={hidePinPopupSoon} onSelect={openArticle} />}
                    />
                  ))}
                </ComposedChart>
              </ResponsiveContainer>
            ) : (
              <ResponsiveContainer width="100%" height={300}>
                <ComposedChart data={prices} margin={{ top: 4, right: 8, bottom: 0, left: 8 }}
                  onMouseMove={handleChartMove} onMouseLeave={handleChartLeave}
                >
                  <defs>
                    <linearGradient id="grad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#1a56db" stopOpacity={0.15} />
                      <stop offset="95%" stopColor="#1a56db" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                  <XAxis dataKey="date" hide />
                  <YAxis domain={[yMin, yMax]} tick={{ fontSize: 11, fill: "#9ca3af" }}
                    axisLine={false} tickLine={false} width={56}
                    tickFormatter={(v) => v.toLocaleString()} />
                  <Tooltip content={noTooltipCard} cursor={tooltipCursor} />
                  <Area type="monotone" dataKey="close" stroke="#1a56db" strokeWidth={1.5}
                    fill="url(#grad)" dot={false} activeDot={{ r: 4 }} />
                  {maOn && MA_LINES.map((m) => (
                    <Line key={m.key} dataKey={m.key} stroke={m.color} strokeWidth={1.2} dot={false} activeDot={false}
                      connectNulls={false} isAnimationActive={false} />
                  ))}
                  {pinGroups.map((pin) => (
                    <ReferenceLine key={`l-${pin.date}`} x={pin.date} stroke="#c7d2fe" strokeDasharray="3 3" />
                  ))}
                  {pinGroups.map((pin) => (
                    <ReferenceDot
                      key={`d-${pin.date}`}
                      x={pin.date}
                      y={yMax}
                      shape={<ArticlePinShape pin={pin} onHover={showPinPopup} onLeave={hidePinPopupSoon} onSelect={openArticle} />}
                    />
                  ))}
                </ComposedChart>
              </ResponsiveContainer>
            )}

            {/* 圖釘 hover：顯示文章的標記段落 */}
            {hoverPin && (() => {
              const wrapW = hoverPin.wrapW;
              const popupW = Math.min(340, wrapW - 8);
              const left = Math.min(Math.max(hoverPin.x - popupW / 2, 4), wrapW - popupW - 4);
              return (
                <div
                  onMouseEnter={cancelPinPopupHide}
                  onMouseLeave={hidePinPopupSoon}
                  style={{
                    position: "absolute",
                    left,
                    top: hoverPin.y + 14,
                    width: popupW,
                    maxHeight: 320,
                    overflowY: "auto",
                    background: "#fff",
                    border: "1px solid #e5e7eb",
                    borderRadius: 8,
                    boxShadow: "0 6px 20px rgba(0,0,0,0.15)",
                    padding: "12px 14px",
                    zIndex: 50,
                    fontSize: 13,
                  }}
                >
                  {hoverPin.pin.articles.map((a, ai) => (
                    <div
                      key={a.id}
                      style={{
                        marginBottom: ai < hoverPin.pin.articles.length - 1 ? 10 : 0,
                        paddingBottom: ai < hoverPin.pin.articles.length - 1 ? 10 : 0,
                        borderBottom: ai < hoverPin.pin.articles.length - 1 ? "1px solid #f3f4f6" : "none",
                      }}
                    >
                      <div style={{ marginBottom: 4 }}>
                        <a href={`/articles/${a.id}`} style={{ color: "#1a56db", fontWeight: "bold", textDecoration: "none" }}>
                          {a.title}
                        </a>
                        <span style={{ marginLeft: 6, color: "#9ca3af", fontSize: 12 }}>{formatDateFull(a.date)}</span>
                      </div>
                      {a.paragraphs.slice(0, 3).map((p, pi) => (
                        <div key={pi} style={{ fontSize: 12.5, color: "#333", lineHeight: 1.6, marginTop: pi > 0 ? 6 : 0, whiteSpace: "pre-wrap" }}>
                          {p.is_summary && (
                            <span style={{ fontSize: 10, padding: "1px 5px", borderRadius: 4, background: "#fef3c7", color: "#92400e", marginRight: 5 }}>AI 摘要</span>
                          )}
                          {p.text}
                        </div>
                      ))}
                      {a.paragraphs.length > 3 && (
                        <div style={{ fontSize: 12, color: "#9ca3af", marginTop: 4 }}>
                          還有 {a.paragraphs.length - 3} 段，<a href={`/articles/${a.id}`} style={{ color: "#1a56db" }}>查看全文 →</a>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              );
            })()}
            </div>

            {/* Volume chart */}
            <ResponsiveContainer width="100%" height={100}>
              <BarChart data={volumeData} margin={{ top: 0, right: 8, bottom: 0, left: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" vertical={false} />
                <XAxis dataKey="date" ticks={pickTicks(prices)} tickFormatter={formatDateShort}
                  tick={{ fontSize: 11, fill: "#9ca3af" }} axisLine={false} tickLine={false} />
                <YAxis domain={[0, maxVolume * 1.1]} tick={{ fontSize: 10, fill: "#9ca3af" }}
                  axisLine={false} tickLine={false} width={56}
                  tickFormatter={formatVolumeTick} />
                <Tooltip
                  formatter={(value: unknown) => [`${formatVolume(value as number)}${volumeUnit}`, "成交量"]}
                  labelFormatter={(label) => formatDateFull(label as string)}
                  contentStyle={{ fontSize: 13, borderRadius: 6, border: "1px solid #e5e7eb" }}
                />
                <Bar dataKey="volume" isAnimationActive={false}>
                  {volumeData.map((entry, index) => (
                    <Cell key={index} fill={entry.isUp ? "rgba(220,38,38,0.5)" : "rgba(22,163,74,0.5)"} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12, color: "#9ca3af", marginTop: 8 }}>
              <span>
                {pinGroups.length > 0 && (
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                    <span style={{ width: 10, height: 10, borderRadius: "50%", background: "#1a56db", display: "inline-block" }} />
                    相關文章事件（滑過看標記段落、點擊開啟文章）
                  </span>
                )}
              </span>
              <span>共 {prices.length} 筆資料（{allPrices.length} 筆總計）</span>
            </div>

            {/* 長週期均線位階＋菱型／三角型分批參考價（3-3） */}
            {!findMacro(ticker) && allPrices.length > 0 && (
              <LongMaPanel
                ticker={ticker}
                price={allPrices[allPrices.length - 1].close}
                short10={allPrices.length >= 10 ? allPrices.slice(-10).reduce((a, p) => a + p.close, 0) / 10 : null}
                high1y={Math.max(...allPrices.slice(-250).map((p) => p.close))}
                currency={data.currency ?? "TWD"}
              />
            )}

            {annotationSection}
          </>
        )}
      </div>

      {/* 總經項目：走勢圖下方顯示相關的非常態訊號 */}
      {findMacro(ticker) && <MacroSignalPanel macroKey={findMacro(ticker)!.key} />}
    </div>
  );
}
