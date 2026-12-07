import { NextRequest, NextResponse } from "next/server";
import { canEdit, requireEditor, requireUser } from "@/lib/editor-auth";
import { NSF_KEY, deleteFlag, loadFlag, setFlag } from "@/lib/macro-store";

// 市場氛圍儀表板 ⑤「國安基金進場」的手動開關。
// 讀取：登入即可；切換、刪除紀錄：編輯以上
export const dynamic = "force-dynamic";

const isDate = (v: unknown): v is string =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

async function state(editable: boolean) {
  const records = (await loadFlag(NSF_KEY)).map((r) => ({ date: r.date, active: r.on }));
  const latest = records[0];
  return {
    ok: true,
    active: !!latest?.active,
    since: latest?.active ? latest.date : null,
    records: records.slice(0, 10),
    canEdit: editable,
  };
}

export async function GET(req: NextRequest) {
  const u = await requireUser(req);
  if (u instanceof NextResponse) return u;
  try {
    return NextResponse.json(await state(canEdit(u)), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

// body：{ date, active }：記一筆進場（true）或結束（false）；{ date, remove: true }：刪掉那天的紀錄
export async function POST(req: NextRequest) {
  const denied = await requireEditor(req);
  if (denied) return denied;
  const body = await req.json().catch(() => null);
  if (!body || !isDate(body.date)) return NextResponse.json({ ok: false, error: "日期格式錯誤" }, { status: 400 });
  // 台灣時間的今天以後不能記
  const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  if (body.date > today) return NextResponse.json({ ok: false, error: "不能記未來的日期" }, { status: 400 });
  try {
    if (body.remove === true) await deleteFlag(NSF_KEY, body.date);
    else if (typeof body.active === "boolean") await setFlag(NSF_KEY, body.date, body.active);
    else return NextResponse.json({ ok: false, error: "缺少 active" }, { status: 400 });
    return NextResponse.json(await state(true));
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
