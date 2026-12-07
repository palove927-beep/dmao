import type { SigItem } from "@/lib/macro-regime";

// 分批訊號的現況：✓ 已到位、・ 未到、？ 讀取不到
export default function SignalChecks({ items, title }: { items: SigItem[]; title?: string }) {
  const hit = items.filter((x) => x.hit).length;
  const known = items.filter((x) => x.hit !== null).length;
  return (
    <div className="sc">
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      {title && <div className="sc-title">{title}<span className="sc-count">{hit} / {known || items.length} 到位</span></div>}
      <div className="sc-list">
        {items.map((x) => (
          <span key={x.label} className={`sc-item ${x.hit === null ? "na" : x.hit ? "on" : "off"}`} title={x.value}>
            <b>{x.hit === null ? "?" : x.hit ? "✓" : "・"}</b>{x.label}<em>{x.value}</em>
          </span>
        ))}
      </div>
    </div>
  );
}

const CSS = `
.sc { margin-top:6px; }
.sc-title { font-size:12px; font-weight:700; color:#374151; display:flex; gap:8px; align-items:baseline; margin-bottom:4px; }
.sc-count { font-weight:600; color:#6b7280; }
.sc-list { display:flex; flex-wrap:wrap; gap:4px 6px; }
.sc-item { display:inline-flex; gap:4px; align-items:baseline; font-size:12px; line-height:1.5; border-radius:999px; padding:1px 9px; border:1px solid #e5e7eb; background:#f9fafb; color:#6b7280; }
.sc-item b { font-weight:800; }
.sc-item em { font-style:normal; color:#9ca3af; font-variant-numeric:tabular-nums; }
.sc-item.on { background:#ecfdf5; border-color:#86efac; color:#166534; }
.sc-item.on em { color:#15803d; }
.sc-item.na { border-style:dashed; }
`;
