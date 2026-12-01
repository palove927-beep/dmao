import { NextRequest, NextResponse } from "next/server";
import { getSupabase } from "@/lib/supabase";
import { hashCode, isOwnerCode } from "@/lib/editor-auth";
import { CODE_RULE, validCode } from "@/lib/code-rule";

// 註冊：名字＋自訂代碼，建立「待審核」帳號，管理員核准後才能登入
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const code = typeof body.code === "string" ? body.code.trim() : "";

  if (!name || name.length > 30) {
    return NextResponse.json({ ok: false, error: "請填寫名字（30 字以內）" }, { status: 400 });
  }
  if (!validCode(code)) {
    return NextResponse.json({ ok: false, error: CODE_RULE }, { status: 400 });
  }
  // 代碼就是登入憑證，必須唯一；重複時不透露是誰在用
  if (isOwnerCode(code)) {
    return NextResponse.json({ ok: false, error: "此代碼無法使用，請換一個" }, { status: 409 });
  }

  const { error } = await getSupabase().from("user_accounts").insert({ name, code_hash: hashCode(code) });
  if (error) {
    const dup = error.code === "23505";
    return NextResponse.json(
      { ok: false, error: dup ? "此代碼無法使用，請換一個" : "註冊失敗，請稍後再試" },
      { status: dup ? 409 : 500 },
    );
  }
  return NextResponse.json({ ok: true, status: "pending" });
}
