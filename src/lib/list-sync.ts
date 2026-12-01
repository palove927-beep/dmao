"use client";

import { useEffect, useState } from "react";
import { subscribeStorage, writeStored } from "@/lib/client-store";
import type { AuthUser } from "@/lib/auth";

// 個人清單（追蹤清單、群組比較）與 Supabase 的同步。
// 頁面本身照舊讀寫 localStorage（不必改動既有邏輯）；這裡負責：
//   1. 登入後先向伺服器取資料：伺服器有資料 → 覆蓋本機；伺服器沒有、本機有 → 上傳（第一次登入的匯入）
//   2. 之後本機每次變動，延遲 1.5 秒上傳（連續修改只送最後一次）
export type SyncState = "idle" | "loading" | "saving" | "saved" | "error";

export function useListSync(kind: "track" | "compare", storageKey: string, user: AuthUser | null): SyncState {
  const [state, setState] = useState<SyncState>("idle");

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    let ready = false; // 第一次載入完成前不上傳，避免把預設群組蓋到伺服器上
    let lastSent: string | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const read = () => {
      try {
        return localStorage.getItem(storageKey);
      } catch {
        return null;
      }
    };

    const push = async (raw: string) => {
      setState("saving");
      try {
        const res = await fetch("/api/lists", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind, data: JSON.parse(raw) }),
        });
        if (!cancelled) setState(res.ok ? "saved" : "error");
        if (res.ok) lastSent = raw;
      } catch {
        if (!cancelled) setState("error");
      }
    };

    const onChange = () => {
      if (!ready) return;
      const raw = read();
      if (raw == null || raw === lastSent) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void push(raw), 1500);
    };

    (async () => {
      setState("loading");
      try {
        const json = await (await fetch(`/api/lists?kind=${kind}`)).json();
        if (cancelled) return;
        if (!json.ok) { setState("error"); return; }
        if (Array.isArray(json.data)) {
          const raw = JSON.stringify(json.data);
          lastSent = raw;
          if (read() !== raw) writeStored(storageKey, raw);
          setState("saved");
        } else {
          const local = read();
          ready = true;
          if (local) await push(local); // 第一次登入：把這台電腦上的清單匯入帳號
          else setState("idle");
        }
        ready = true;
      } catch {
        if (!cancelled) setState("error");
      }
    })();

    const unsub = subscribeStorage(onChange);
    // 有些寫入沒有發出同頁事件，另外每 3 秒檢查一次
    const poll = setInterval(onChange, 3000);
    return () => {
      cancelled = true;
      unsub();
      clearInterval(poll);
      if (timer) clearTimeout(timer);
    };
  }, [kind, storageKey, user]);

  return state;
}
