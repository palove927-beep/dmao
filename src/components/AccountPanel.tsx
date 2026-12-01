"use client";

import { useState } from "react";
import { login, register } from "@/lib/auth";
import { CODE_RULE, validCode } from "@/lib/code-rule";

// 登入／註冊表單。登入只要代碼；註冊填名字＋自訂代碼，送出後等管理員核准
export default function AccountPanel({ title, note, compact }: { title?: string; note?: string; compact?: boolean }) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<{ kind: "error" | "info"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setMsg(null);
    if (mode === "login") {
      const r = await login(code);
      if (!r.ok) setMsg({ kind: r.status === "pending" ? "info" : "error", text: r.error });
    } else {
      if (!validCode(code)) {
        setMsg({ kind: "error", text: CODE_RULE });
        setBusy(false);
        return;
      }
      const r = await register(name, code);
      if (r.ok) {
        setMsg({ kind: "info", text: "已送出申請，管理員核准後，輸入同一組代碼即可登入。" });
        setMode("login");
      } else {
        setMsg({ kind: "error", text: r.error ?? "註冊失敗" });
      }
    }
    setBusy(false);
  };

  const input: React.CSSProperties = {
    width: "100%", boxSizing: "border-box", padding: "9px 12px", fontSize: 15,
    border: "1px solid #d1d5db", borderRadius: 8, marginTop: 4,
  };

  return (
    <div style={compact
      ? { width: 300 }
      : { maxWidth: 380, margin: "40px auto", border: "1px solid #e5e7eb", borderRadius: 14, padding: 24, boxShadow: "0 4px 16px rgba(15,23,42,.06)" }}>
      {title && <h2 style={{ margin: "0 0 6px", fontSize: 18, color: "#1e3a5f" }}>{title}</h2>}
      {note && <p style={{ margin: "0 0 14px", fontSize: 13, color: "#6b7280" }}>{note}</p>}

      <div style={{ display: "flex", marginBottom: 16, border: "1px solid #d1d5db", borderRadius: 8, overflow: "hidden" }}>
        {(["login", "register"] as const).map((m) => (
          <button
            key={m}
            onClick={() => { setMode(m); setMsg(null); }}
            style={{
              flex: 1, padding: "8px 0", fontSize: 14, border: "none", cursor: "pointer",
              background: mode === m ? "#1a56db" : "#fff", color: mode === m ? "#fff" : "#374151", fontWeight: 600,
            }}
          >
            {m === "login" ? "登入" : "新增帳號"}
          </button>
        ))}
      </div>

      <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        {mode === "register" && (
          <label style={{ display: "block", fontSize: 13, color: "#374151", marginBottom: 12 }}>
            名字
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={30} style={input} autoComplete="name" />
          </label>
        )}
        <label style={{ display: "block", fontSize: 13, color: "#374151", marginBottom: 6 }}>
          {mode === "register" ? "自訂代碼（6～10 字元，含英文與數字，之後用它登入）" : "代碼"}
          <input
            type="password"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            maxLength={mode === "register" ? 10 : 32}
            style={input}
            autoComplete={mode === "register" ? "new-password" : "current-password"}
          />
        </label>
        {msg && (
          <div style={{ fontSize: 13, margin: "10px 0", padding: "8px 10px", borderRadius: 8,
            background: msg.kind === "error" ? "#fee2e2" : "#eff6ff", color: msg.kind === "error" ? "#991b1b" : "#1e3a5f" }}>
            {msg.text}
          </div>
        )}
        <button
          type="submit"
          disabled={busy || !code.trim() || (mode === "register" && !name.trim())}
          style={{ width: "100%", marginTop: 10, padding: "10px 0", fontSize: 15, fontWeight: 700, border: "none", borderRadius: 8,
            background: "#1a56db", color: "#fff", cursor: busy ? "not-allowed" : "pointer", opacity: busy ? 0.6 : 1 }}
        >
          {busy ? "處理中…" : mode === "login" ? "登入" : "送出申請"}
        </button>
      </form>
    </div>
  );
}
