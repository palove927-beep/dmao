import { NextRequest, NextResponse } from "next/server";
import { getSupabase } from "@/lib/supabase";
import { getSessionUser } from "@/lib/editor-auth";

// 帳號審核（僅管理員）
async function requireAdmin(req: NextRequest) {
  const u = await getSessionUser(req);
  return u?.role === "admin" ? null : NextResponse.json({ ok: false, error: "需要管理員權限" }, { status: 403 });
}

// 不能停用、降級或刪除自己，避免把最後一個管理員鎖在外面
async function isSelf(req: NextRequest, id: string) {
  return (await getSessionUser(req))?.id === id;
}

export async function GET(req: NextRequest) {
  const denied = await requireAdmin(req);
  if (denied) return denied;
  const { data, error } = await getSupabase()
    .from("user_accounts")
    .select("id, name, status, role, created_at, approved_at, last_login_at")
    .order("created_at", { ascending: false });
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, users: data });
}

// 核准／拒絕／停用，或設定編輯權限
export async function PATCH(req: NextRequest) {
  const denied = await requireAdmin(req);
  if (denied) return denied;
  const { id, status, role, name } = await req.json().catch(() => ({}));
  if (typeof id !== "string") return NextResponse.json({ ok: false, error: "缺少 id" }, { status: 400 });
  // 自己的帳號只能改名字，不能停用或改權限
  if ((status !== undefined || role !== undefined) && (await isSelf(req, id))) {
    return NextResponse.json({ ok: false, error: "不能變更自己的狀態或權限" }, { status: 400 });
  }
  const patch: Record<string, unknown> = {};
  if (name !== undefined) {
    const n = typeof name === "string" ? name.trim() : "";
    if (!n || n.length > 30) return NextResponse.json({ ok: false, error: "名字需為 1～30 字" }, { status: 400 });
    patch.name = n;
  }
  if (status !== undefined) {
    if (!["pending", "approved", "rejected"].includes(status)) {
      return NextResponse.json({ ok: false, error: "status 不正確" }, { status: 400 });
    }
    patch.status = status;
    if (status === "approved") patch.approved_at = new Date().toISOString();
  }
  if (role !== undefined) {
    if (!["member", "advanced", "editor", "admin"].includes(role)) return NextResponse.json({ ok: false, error: "role 不正確" }, { status: 400 });
    patch.role = role;
  }
  const { error } = await getSupabase().from("user_accounts").update(patch).eq("id", id);
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const denied = await requireAdmin(req);
  if (denied) return denied;
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ ok: false, error: "缺少 id" }, { status: 400 });
  if (await isSelf(req, id)) return NextResponse.json({ ok: false, error: "不能刪除自己" }, { status: 400 });
  const { error } = await getSupabase().from("user_accounts").delete().eq("id", id);
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
