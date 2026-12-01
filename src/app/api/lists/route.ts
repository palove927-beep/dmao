import { NextRequest, NextResponse } from "next/server";
import { getSupabase } from "@/lib/supabase";
import { requireUser } from "@/lib/editor-auth";

// 個人清單：追蹤清單（track）、群組比較（compare），整份群組存成 JSON
const KINDS = new Set(["track", "compare"]);
const MAX_BYTES = 200_000;

export async function GET(req: NextRequest) {
  const u = await requireUser(req);
  if (u instanceof NextResponse) return u;
  const kind = req.nextUrl.searchParams.get("kind") ?? "";
  if (!KINDS.has(kind)) return NextResponse.json({ ok: false, error: "kind 不正確" }, { status: 400 });
  const { data, error } = await getSupabase()
    .from("user_lists")
    .select("data, updated_at")
    .eq("user_id", u.id)
    .eq("kind", kind)
    .maybeSingle();
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, data: data?.data ?? null, updatedAt: data?.updated_at ?? null });
}

export async function PUT(req: NextRequest) {
  const u = await requireUser(req);
  if (u instanceof NextResponse) return u;
  const { kind, data } = await req.json().catch(() => ({}));
  if (!KINDS.has(kind)) return NextResponse.json({ ok: false, error: "kind 不正確" }, { status: 400 });
  if (!Array.isArray(data)) return NextResponse.json({ ok: false, error: "data 需為群組陣列" }, { status: 400 });
  if (JSON.stringify(data).length > MAX_BYTES) return NextResponse.json({ ok: false, error: "資料過大" }, { status: 413 });
  const { error } = await getSupabase()
    .from("user_lists")
    .upsert({ user_id: u.id, kind, data, updated_at: new Date().toISOString() }, { onConflict: "user_id,kind" });
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
