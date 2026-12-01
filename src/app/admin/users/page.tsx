"use client";

import { useCallback, useEffect, useState } from "react";
import PageHeader from "@/components/PageHeader";
import AccountPanel from "@/components/AccountPanel";
import { useUser } from "@/lib/auth";

// 帳號審核（僅管理員）：核准／拒絕申請、設定編輯權限、刪除帳號
type Row = {
  id: string; name: string; status: "pending" | "approved" | "rejected"; role: "member" | "advanced" | "editor" | "admin";
  created_at: string; approved_at: string | null; last_login_at: string | null;
};

const STATUS_LABEL = { pending: "待審核", approved: "已核准", rejected: "已拒絕" } as const;
const STATUS_COLOR = { pending: "#92400e", approved: "#166534", rejected: "#991b1b" } as const;
const STATUS_BG = { pending: "#fef3c7", approved: "#dcfce7", rejected: "#fee2e2" } as const;
const fmt = (d: string | null) => (d ? new Date(d).toLocaleString("zh-TW", { dateStyle: "short", timeStyle: "short" }) : "-");

export default function AdminUsersPage() {
  const user = useUser();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const json = await (await fetch("/api/admin/users")).json();
      if (json.ok) { setRows(json.users); setError(null); } else setError(json.error);
    } catch {
      setError("讀取失敗");
    }
  }, []);

  useEffect(() => {
    if (user?.role !== "admin") return;
    const run = async () => { await load(); };
    run();
  }, [user, load]);

  const patch = async (id: string, body: Record<string, string>) => {
    await fetch("/api/admin/users", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, ...body }) });
    await load();
  };
  const remove = async (r: Row) => {
    if (!confirm(`確定刪除「${r.name}」？該帳號的追蹤清單與比較群組也會一起刪除。`)) return;
    await fetch(`/api/admin/users?id=${r.id}`, { method: "DELETE" });
    await load();
  };

  const wrap = (children: React.ReactNode) => (
    <div style={{ maxWidth: 1000, margin: "0 auto", padding: "20px 16px", fontFamily: "sans-serif", minHeight: "100vh", background: "#fff", color: "#1f2937" }}>
      <PageHeader />
      {children}
    </div>
  );

  if (!user) return wrap(<AccountPanel title="帳號審核" note="請用管理員帳號的代碼登入。" />);
  if (user.role !== "admin") return wrap(<p style={{ color: "#6b7280" }}>只有管理員可以審核帳號。</p>);

  const btn = (bg: string, color = "#fff"): React.CSSProperties => ({
    fontSize: 12, padding: "3px 10px", borderRadius: 6, border: "none", background: bg, color, cursor: "pointer", fontWeight: 600,
  });
  const pending = rows?.filter((r) => r.status === "pending").length ?? 0;

  return wrap(
    <>
      <h1 style={{ fontSize: 22, color: "#1e3a5f", margin: "8px 0 4px" }}>帳號審核</h1>
      <p style={{ fontSize: 13, color: "#6b7280", margin: "0 0 14px" }}>
        {rows ? `共 ${rows.length} 個帳號，${pending} 個待審核。` : "載入中…"}
        核准後，對方輸入自己的代碼即可登入。權限由低到高：一般；進階可看投資癮課程內容；編輯者另可貼上文章、編輯標記；管理員另可審核帳號。
      </p>
      {error && <p style={{ color: "#991b1b" }}>{error}</p>}
      <div style={{ overflowX: "auto", border: "1px solid #e5e7eb", borderRadius: 10 }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14, minWidth: 720 }}>
          <thead>
            <tr style={{ background: "#f1f5f9", color: "#1e3a5f", textAlign: "left" }}>
              {["名字", "狀態", "權限", "申請時間", "最後登入", "操作"].map((h) => <th key={h} style={{ padding: "8px 12px", fontSize: 13 }}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows?.map((r) => (
              <tr key={r.id} style={{ borderTop: "1px solid #f1f5f9" }}>
                <td style={{ padding: "8px 12px", fontWeight: 600 }}>
                  <button
                    title="點一下改名字"
                    onClick={() => {
                      const n = prompt("新的名字（1～30 字）", r.name);
                      if (n && n.trim() && n.trim() !== r.name) void patch(r.id, { name: n.trim() });
                    }}
                    style={{ font: "inherit", fontWeight: 600, background: "none", border: "none", padding: 0, cursor: "pointer", color: "#111827" }}
                  >
                    {r.name} <span style={{ fontSize: 11, color: "#9ca3af" }}>✎</span>
                  </button>
                </td>
                <td style={{ padding: "8px 12px" }}>
                  <span style={{ fontSize: 12, fontWeight: 700, borderRadius: 999, padding: "1px 9px", background: STATUS_BG[r.status], color: STATUS_COLOR[r.status] }}>
                    {STATUS_LABEL[r.status]}
                  </span>
                </td>
                <td style={{ padding: "8px 12px" }}>
                  <select
                    value={r.role}
                    disabled={r.id === user.id}
                    title={r.id === user.id ? "不能變更自己的權限" : undefined}
                    onChange={(e) => patch(r.id, { role: e.target.value })}
                    style={{ fontSize: 13, padding: "2px 6px", borderRadius: 6, border: "1px solid #d1d5db" }}
                  >
                    <option value="member">一般</option>
                    <option value="advanced">進階</option>
                    <option value="editor">編輯者</option>
                    <option value="admin">管理員</option>
                  </select>
                </td>
                <td style={{ padding: "8px 12px", fontSize: 13, color: "#6b7280" }}>{fmt(r.created_at)}</td>
                <td style={{ padding: "8px 12px", fontSize: 13, color: "#6b7280" }}>{fmt(r.last_login_at)}</td>
                <td style={{ padding: "8px 12px", display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {r.status !== "approved" && <button style={btn("#16a34a")} onClick={() => patch(r.id, { status: "approved" })}>核准</button>}
                  {r.status === "pending" && <button style={btn("#dc2626")} onClick={() => patch(r.id, { status: "rejected" })}>拒絕</button>}
                  {r.status === "approved" && r.id !== user.id && <button style={btn("#f3f4f6", "#374151")} onClick={() => patch(r.id, { status: "rejected" })}>停用</button>}
                  {r.id !== user.id && <button style={btn("#fff", "#991b1b")} onClick={() => remove(r)}>刪除</button>}
                </td>
              </tr>
            ))}
            {rows && rows.length === 0 && (
              <tr><td colSpan={6} style={{ padding: 16, color: "#6b7280" }}>目前沒有帳號申請。</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </>,
  );
}
