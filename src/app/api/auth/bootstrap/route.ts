import { NextRequest, NextResponse } from "next/server";
import { getSupabase } from "@/lib/supabase";
import { hashCode } from "@/lib/editor-auth";

// 建立第一個管理員：只在 user_accounts 裡還沒有任何 admin 時可用，建好之後一律拒絕。
// 管理員代碼不受一般註冊的代碼規則限制（例如沿用原本的 0800）
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const code = typeof body.code === "string" ? body.code.trim() : "";
  const name = typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 30) : "Admin";
  if (!code) return NextResponse.json({ ok: false, error: "請提供代碼" }, { status: 400 });

  const sb = getSupabase();
  const { count, error } = await sb.from("user_accounts").select("id", { count: "exact", head: true }).eq("role", "admin");
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  if ((count ?? 0) > 0) return NextResponse.json({ ok: false, error: "已經有管理員，此功能已停用" }, { status: 403 });

  // 先前版本為管理員存清單建的專用列（code_hash = "__owner__"）：轉成正式的管理員帳號，清單一併保留
  const now = new Date().toISOString();
  const fields = { name, code_hash: hashCode(code), status: "approved", role: "admin", approved_at: now };
  const { data: legacy } = await sb.from("user_accounts").select("id").eq("code_hash", "__owner__").maybeSingle();
  const { error: e2 } = legacy
    ? await sb.from("user_accounts").update(fields).eq("id", legacy.id)
    : await sb.from("user_accounts").insert(fields);
  if (e2) {
    const dup = e2.code === "23505";
    return NextResponse.json({ ok: false, error: dup ? "此代碼已被其他帳號使用" : e2.message }, { status: dup ? 409 : 500 });
  }
  return NextResponse.json({ ok: true });
}
