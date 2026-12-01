import { cookies } from "next/headers";
import { SESSION_COOKIE, getUserBySessionToken, type SessionUser } from "@/lib/editor-auth";

// 伺服器元件取得目前登入的使用者（未登入、帳號停用或 Supabase 連不上都回 null）
export async function currentUser(): Promise<SessionUser | null> {
  try {
    return await getUserBySessionToken((await cookies()).get(SESSION_COOKIE)?.value);
  } catch {
    return null;
  }
}
