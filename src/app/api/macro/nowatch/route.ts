import { NextRequest, NextResponse } from "next/server";
import { canEdit, requireEditor, requireUser } from "@/lib/editor-auth";
import { NO_WATCH_KEY, deleteFlag, loadFlag, setFlag } from "@/lib/macro-store";
import { noWatchStats } from "@/lib/macro-regime";

// 市場氛圍儀表板 ④「連續無觀察類股」的手動標記（2-3T、3-1L）。
// 每個交易日記一筆：當天有沒有觀察類股（帶量突破、創短期新高的族群或個股）。
// 讀取：登入即可；標記、刪除：編輯以上
export const dynamic = "force-dynamic";

const isDate = (v: unknown): v is string =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const todayTw = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);

async function state(editable: boolean) {
  // 一個月最多約 23 個交易日，抓 80 筆足夠算連續天數與當月次數
  const records = (await loadFlag(NO_WATCH_KEY, 80)).map((r) => ({ date: r.date, none: r.on }));
  return { ok: true, ...noWatchStats(records, todayTw()), records: records.slice(0, 10), canEdit: editable };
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

// body：{ date, none }：none = true 當天沒有觀察類股、false 有；{ date, remove: true }：刪掉那天的紀錄
export async function POST(req: NextRequest) {
  const denied = await requireEditor(req);
  if (denied) return denied;
  const body = await req.json().catch(() => null);
  if (!body || !isDate(body.date)) return NextResponse.json({ ok: false, error: "日期格式錯誤" }, { status: 400 });
  if (body.date > todayTw()) return NextResponse.json({ ok: false, error: "不能記未來的日期" }, { status: 400 });
  const wd = new Date(`${body.date}T00:00:00Z`).getUTCDay();
  if (body.remove !== true && (wd === 0 || wd === 6)) return NextResponse.json({ ok: false, error: "週末不是交易日" }, { status: 400 });
  try {
    if (body.remove === true) await deleteFlag(NO_WATCH_KEY, body.date);
    else if (typeof body.none === "boolean") await setFlag(NO_WATCH_KEY, body.date, body.none);
    else return NextResponse.json({ ok: false, error: "缺少 none" }, { status: 400 });
    return NextResponse.json(await state(true));
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
