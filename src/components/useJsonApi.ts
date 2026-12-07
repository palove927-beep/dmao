"use client";

import { useEffect, useState } from "react";
import {
  marketLights, marketSnap, type ChipDay, type MarketSnap, type NoWatchRecord, type NoWatchStats, type NsfState, type Regime, type Top100,
} from "@/lib/macro-regime";
import type { MacroQuote } from "@/lib/macro";

// 讀取（GET）與送出（POST）JSON；url 為 null 時不讀取
export function useJsonApi<T>(url: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    (async () => {
      try {
        const j = await (await fetch(url, { cache: "no-store" })).json();
        if (cancelled) return;
        if (j.ok) { setData(j); setError(null); } else setError(j.error ?? "讀取失敗");
      } catch {
        if (!cancelled) setError("讀取失敗");
      }
    })();
    return () => { cancelled = true; };
  }, [url]);

  const save = async (body: Record<string, unknown>) => {
    if (!url) return;
    setBusy(true);
    try {
      const j = await (await fetch(url, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      })).json();
      if (j.ok) { setData(j); setError(null); } else setError(j.error ?? "儲存失敗");
    } catch {
      setError("儲存失敗");
    } finally {
      setBusy(false);
    }
  };
  return { data, error, busy, save };
}

export type NsfResp = NsfState & { records: { date: string; active: boolean }[]; canEdit: boolean };
export type NoWatchResp = NoWatchStats & { records: NoWatchRecord[]; canEdit: boolean };
type MacroResp = { data: Record<string, MacroQuote>; regime: Regime | null; chips: ChipDay[] };

// 個股頁用：市場氛圍儀表板的現況（3-3H、3-3P 分批訊號）與權值 100 大排名（3-2G 市值分層）
export function useMarketSnapshot(enabled: boolean): { snap: MarketSnap | null; top: Top100 | null; topError: string | null } {
  const macro = useJsonApi<MacroResp>(enabled ? "/api/macro" : null);
  const nsf = useJsonApi<NsfResp>(enabled ? "/api/macro/nsf" : null);
  const nw = useJsonApi<NoWatchResp>(enabled ? "/api/macro/nowatch" : null);
  const top = useJsonApi<Top100>(enabled ? "/api/macro/top100" : null);
  if (!macro.data) return { snap: null, top: top.data, topError: top.error };
  const { data: q, regime, chips } = macro.data;
  const lights = marketLights(regime, q, nsf.data, chips, nw.data, top.data);
  return { snap: marketSnap(regime, q, chips, nsf.data, nw.data, lights), top: top.data, topError: top.error };
}
