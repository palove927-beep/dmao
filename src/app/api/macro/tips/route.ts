import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/editor-auth";
import { MACRO_TIPS, SIGNAL_TIP } from "@/lib/macro-tips";

// 總經儀表板「?」說明（課程原文），需登入
export async function GET(req: NextRequest) {
  const u = await requireUser(req);
  if (u instanceof NextResponse) return u;
  return NextResponse.json({ ok: true, tips: MACRO_TIPS, signal: SIGNAL_TIP }, { headers: { "Cache-Control": "private, max-age=3600" } });
}
