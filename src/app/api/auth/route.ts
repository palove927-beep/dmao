import { NextRequest, NextResponse } from "next/server";
import { getSupabase } from "@/lib/supabase";
import {
  SESSION_COOKIE, canEdit, getSessionUser, hashCode, isOwnerCode, ownerSessionUser, setSessionCookie,
} from "@/lib/editor-auth";

// 目前登入的帳號（前端用來同步登入狀態）
export async function GET(req: NextRequest) {
  const user = await getSessionUser(req).catch(() => null);
  return NextResponse.json({ ok: true, user, editor: canEdit(user) });
}

const slow = () => new Promise((r) => setTimeout(r, 1000)); // 拖慢暴力猜碼

// 登入：輸入代碼。管理員代碼（EDITOR_CODE）或已核准帳號的代碼才發 cookie
export async function POST(req: NextRequest) {
  const { code } = await req.json().catch(() => ({ code: null }));
  if (typeof code !== "string" || !code.trim()) {
    return NextResponse.json({ ok: false, error: "請輸入代碼" }, { status: 400 });
  }

  if (isOwnerCode(code)) {
    const user = ownerSessionUser();
    const res = NextResponse.json({ ok: true, user, editor: true });
    setSessionCookie(res, user.id);
    return res;
  }

  const { data } = await getSupabase()
    .from("user_accounts")
    .select("id, name, role, status")
    .eq("code_hash", hashCode(code))
    .maybeSingle();

  if (!data) {
    await slow();
    return NextResponse.json({ ok: false, error: "代碼錯誤" }, { status: 401 });
  }
  if (data.status === "pending") {
    return NextResponse.json({ ok: false, status: "pending", error: "帳號審核中，核准後即可登入" }, { status: 403 });
  }
  if (data.status !== "approved") {
    return NextResponse.json({ ok: false, status: data.status, error: "此帳號未通過審核" }, { status: 403 });
  }

  await getSupabase().from("user_accounts").update({ last_login_at: new Date().toISOString() }).eq("id", data.id);
  const user = { id: data.id, name: data.name, role: data.role === "editor" ? "editor" : "member" } as const;
  const res = NextResponse.json({ ok: true, user, editor: canEdit(user) });
  setSessionCookie(res, data.id);
  return res;
}

// 登出
export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(SESSION_COOKIE);
  res.cookies.delete("dmao_editor_token"); // 舊版編輯者 cookie
  return res;
}
