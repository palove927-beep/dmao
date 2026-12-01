import { useEffect, useSyncExternalStore } from "react";

// 前端的登入狀態，只用來決定畫面（顯示哪些按鈕、要不要先登入）；
// 真正的權限在伺服器端 httpOnly cookie（見 src/lib/editor-auth.ts）。
// v1：帳號制（名字＋代碼，管理員審核）。舊版只記「是否為編輯者」的 dmao_editor_v2 不再使用。
const STORAGE_KEY = "dmao_user_v1";

export type Role = "member" | "advanced" | "editor" | "admin";

const ROLE_RANK: Record<Role, number> = { member: 0, advanced: 1, editor: 2, admin: 3 };
export const hasRole = (u: AuthUser | null, min: Role) => !!u && (ROLE_RANK[u.role] ?? 0) >= ROLE_RANK[min];
export const ROLE_LABEL: Record<Role, string> = { member: "一般", advanced: "進階", editor: "編輯者", admin: "管理員" };
export type AuthUser = { id: string; name: string; role: Role };

const AUTH_EVENT = "dmao_auth_change";
const notify = () => window.dispatchEvent(new Event(AUTH_EVENT));

function readRaw(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

// useSyncExternalStore 的 snapshot 要穩定：原始字串沒變就回同一個物件
let cacheRaw: string | null = null;
let cacheUser: AuthUser | null = null;
function snapshot(): AuthUser | null {
  const raw = readRaw();
  if (raw !== cacheRaw) {
    cacheRaw = raw;
    try {
      cacheUser = raw ? (JSON.parse(raw) as AuthUser) : null;
    } catch {
      cacheUser = null;
    }
  }
  return cacheUser;
}

function setUser(user: AuthUser | null) {
  try {
    if (user) localStorage.setItem(STORAGE_KEY, JSON.stringify(user));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // 無痕模式等情況寫不進去：畫面以伺服器回應為準
  }
  notify();
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(AUTH_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(AUTH_EVENT, onChange);
  };
}

const canEdit = (u: AuthUser | null) => hasRole(u, "editor");

export function isEditor(): boolean {
  return canEdit(snapshot());
}

// cookie 可能過期或帳號被停用：以伺服器為準同步一次
let synced = false;
async function syncWithServer(): Promise<void> {
  if (synced) return;
  synced = true;
  try {
    const json = await (await fetch("/api/auth")).json();
    const server: AuthUser | null = json.user ?? null;
    const local = snapshot();
    if (JSON.stringify(server) !== JSON.stringify(local)) setUser(server);
  } catch {
    // 離線時沿用本地狀態
  }
}

export function useUser(): AuthUser | null {
  useEffect(() => {
    void syncWithServer();
  }, []);
  return useSyncExternalStore(subscribe, snapshot, () => null);
}

export function useIsEditor(): boolean {
  return canEdit(useUser());
}

export type LoginResult = { ok: true; user: AuthUser } | { ok: false; error: string; status?: string };

export async function login(code: string): Promise<LoginResult> {
  try {
    const res = await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    const json = await res.json();
    if (!json.ok) return { ok: false, error: json.error ?? "登入失敗", status: json.status };
    setUser(json.user);
    return { ok: true, user: json.user };
  } catch {
    return { ok: false, error: "網路錯誤，請稍後再試" };
  }
}

export async function register(name: string, code: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, code }),
    });
    const json = await res.json();
    return json.ok ? { ok: true } : { ok: false, error: json.error ?? "註冊失敗" };
  } catch {
    return { ok: false, error: "網路錯誤，請稍後再試" };
  }
}

// 登出時一併清掉本機的個人清單，換別人登入同一台電腦時才不會看到（或匯入）上一個人的資料
export const PERSONAL_STORAGE_KEYS = ["dmao_track_groups_v2", "dmao_compare_groups_v1"];

export function logout(): void {
  for (const k of PERSONAL_STORAGE_KEYS) {
    try {
      localStorage.removeItem(k);
    } catch {
      // ignore
    }
  }
  setUser(null);
  fetch("/api/auth", { method: "DELETE" }).catch(() => {});
}

// 舊介面：/stock 頁的編輯登入按鈕仍呼叫這兩個
export async function loginEditor(code: string): Promise<boolean> {
  const r = await login(code);
  return r.ok;
}
export const logoutEditor = logout;
