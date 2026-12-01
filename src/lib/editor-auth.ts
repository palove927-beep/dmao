import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSupabase } from "@/lib/supabase";

// 伺服器端的帳號與權限驗證。所有帳號（包含管理員）都存在 Supabase 的 user_accounts。
//
// 帳號：註冊時填名字＋自訂代碼（code 欄直接存代碼），狀態 pending；管理員核准後才能登入。
// 登入：輸入代碼 → 查 user_accounts → 已核准就發 httpOnly cookie（簽章的 session）。
// 權限：role = member 一般／editor 可編輯文章與標記／admin 另可審核帳號。
// 第一個管理員：資料庫裡還沒有 admin 時，用 /api/auth/bootstrap 建立（建好後該 API 失效）。

export const SESSION_COOKIE = "dmao_session";
export const SESSION_MAX_AGE = 60 * 60 * 24 * 365; // 一年

export type Role = "member" | "advanced" | "editor" | "admin";

// 權限由低到高：一般 → 進階（可看投資癮課程內容）→ 編輯者（另可編輯文章與標記）→ 管理員（另可審核帳號）
const ROLE_RANK: Record<Role, number> = { member: 0, advanced: 1, editor: 2, admin: 3 };
export const hasRole = (u: { role: Role } | null, min: Role) => !!u && ROLE_RANK[u.role] >= ROLE_RANK[min];
export type SessionUser = { id: string; name: string; role: Role };

// 簽章金鑰（session cookie 用）：優先用 EDITOR_SECRET，未設定就借用同樣只存在伺服器端的 service role key。
// 更換後所有人需要重新登入一次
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

export const toRole = (r: unknown): Role =>
  r === "admin" || r === "editor" || r === "advanced" ? r : "member";

// session：`<userId>.<到期秒數>.<簽章>`
export function issueSession(userId: string): string {
  const exp = Math.floor(Date.now() / 1000) + SESSION_MAX_AGE;
  return `${userId}.${exp}.${hmac(`session:${userId}.${exp}`)}`;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function verifySession(token: string | undefined): string | null {
  if (!token) return null;
  const [userId, expStr, sig] = token.split(".");
  if (!userId || !expStr || !sig || !UUID_RE.test(userId)) return null;
  if (Number(expStr) < Date.now() / 1000) return null;
  return safeEqual(sig, hmac(`session:${userId}.${expStr}`)) ? userId : null;
}

// 目前登入的使用者；帳號被停用（不是 approved）就視為未登入
export async function getSessionUser(req: NextRequest): Promise<SessionUser | null> {
  return getUserBySessionToken(req.cookies.get(SESSION_COOKIE)?.value);
}

// 伺服器元件（layout、page）用：直接拿 cookie 值查使用者
export async function getUserBySessionToken(token: string | undefined): Promise<SessionUser | null> {
  const id = verifySession(token);
  if (!id) return null;
  const { data } = await getSupabase()
    .from("user_accounts")
    .select("id, name, role, status")
    .eq("id", id)
    .maybeSingle();
  if (!data || data.status !== "approved") return null;
  return { id: data.id, name: data.name, role: toRole(data.role) };
}

export const canEdit = (u: SessionUser | null) => hasRole(u, "editor");
// 投資癮（WEALTHOLIC）課程內容：進階以上
export const canSeeCourse = (u: SessionUser | null) => hasRole(u, "advanced");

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
