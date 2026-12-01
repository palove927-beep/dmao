import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSupabase } from "@/lib/supabase";

// 伺服器端的帳號與權限驗證。
//
// 帳號：註冊時填名字＋自訂代碼（存 HMAC，不存明碼），狀態 pending；管理員核准後才能登入。
// 登入：輸入代碼 → 發 httpOnly cookie（簽章的 session）。
// 管理員：輸入環境變數 EDITOR_CODE（原本的編輯代碼）即以管理員身分登入，負責審核帳號；
//   這樣不需要先在資料庫建帳號，也不會把擁有者鎖在外面。
// 編輯權限（新增／刪除文章與標記）：管理員，或被設為 editor 的帳號。

export const SESSION_COOKIE = "dmao_session";
export const SESSION_MAX_AGE = 60 * 60 * 24 * 365; // 一年
const OWNER_ID = "owner";

export type Role = "member" | "editor" | "admin";
export type SessionUser = { id: string; name: string; role: Role };

// 管理員代碼：請在 Vercel 設定 EDITOR_CODE。未設定時暫時沿用舊代碼。
function ownerCode(): string {
  const code = process.env.EDITOR_CODE;
  if (code) return code;
  console.warn("[auth] 未設定 EDITOR_CODE，暫用舊的預設代碼，請盡快設定");
  return "0800";
}

// 簽章金鑰：優先用 EDITOR_SECRET，未設定就借用同樣只存在伺服器端的 service role key
function signingKey(): string {
  const key = process.env.EDITOR_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("Missing EDITOR_SECRET or SUPABASE_SERVICE_ROLE_KEY");
  return key;
}

const hmac = (data: string) => crypto.createHmac("sha256", signingKey()).update(data).digest("hex");

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

export function isOwnerCode(code: unknown): boolean {
  return typeof code === "string" && safeEqual(code, ownerCode());
}

// 代碼只存 HMAC：同一個代碼永遠得到同一個值，可用來查詢；資料庫外洩也看不到明碼
export function hashCode(code: string): string {
  return hmac(`dmao-user:${code}`);
}

// session：`<userId>.<到期秒數>.<簽章>`；換了簽章金鑰或 EDITOR_CODE，管理員的 session 失效
export function issueSession(userId: string): string {
  const exp = Math.floor(Date.now() / 1000) + SESSION_MAX_AGE;
  const extra = userId === OWNER_ID ? `:${ownerCode()}` : "";
  return `${userId}.${exp}.${hmac(`session:${userId}.${exp}${extra}`)}`;
}

function verifySession(token: string | undefined): string | null {
  if (!token) return null;
  const [userId, expStr, sig] = token.split(".");
  if (!userId || !expStr || !sig) return null;
  if (Number(expStr) < Date.now() / 1000) return null;
  const extra = userId === OWNER_ID ? `:${ownerCode()}` : "";
  return safeEqual(sig, hmac(`session:${userId}.${expStr}${extra}`)) ? userId : null;
}

export const ownerSessionUser = (): SessionUser => ({ id: OWNER_ID, name: "管理員", role: "admin" });

// 目前登入的使用者；帳號被停用（不是 approved）就視為未登入
export async function getSessionUser(req: NextRequest): Promise<SessionUser | null> {
  const id = verifySession(req.cookies.get(SESSION_COOKIE)?.value);
  if (!id) return null;
  if (id === OWNER_ID) return ownerSessionUser();
  const { data } = await getSupabase()
    .from("user_accounts")
    .select("id, name, role, status")
    .eq("id", id)
    .maybeSingle();
  if (!data || data.status !== "approved") return null;
  return { id: data.id, name: data.name, role: data.role === "editor" ? "editor" : "member" };
}

export const canEdit = (u: SessionUser | null) => !!u && (u.role === "editor" || u.role === "admin");

// 寫入類 API（文章、標記、上傳）開頭呼叫：沒有編輯權限回 401，有的話回 null
export async function requireEditor(req: NextRequest): Promise<NextResponse | null> {
  if (canEdit(await getSessionUser(req))) return null;
  return NextResponse.json({ ok: false, error: "需要編輯權限，請用有編輯權限的帳號登入" }, { status: 401 });
}

// 個人資料 API 開頭呼叫：未登入回 401
export async function requireUser(req: NextRequest): Promise<SessionUser | NextResponse> {
  const u = await getSessionUser(req);
  return u ?? NextResponse.json({ ok: false, error: "請先登入" }, { status: 401 });
}

export function setSessionCookie(res: NextResponse, userId: string) {
  res.cookies.set(SESSION_COOKIE, issueSession(userId), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
}
