import { NextResponse } from "next/server";
import { computeTop100, top100History } from "@/lib/top100";

// 市場氛圍儀表板 ②：權值 100 大落入長均之下的比例。
// 要抓 100 檔月 K，跟主資料分開載入；CDN 快取一小時
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const data = await computeTop100();
    const history = await top100History();
    return NextResponse.json({ ok: true, ...data, history }, { headers: { "Cache-Control": "s-maxage=3600, stale-while-revalidate=21600" } });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
