"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { House, ChevronDown, Plus, User } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { ROLE_LABEL, hasRole, logout, useUser } from "@/lib/auth";
import AccountPanel from "@/components/AccountPanel";
import { MACRO_INSTRUMENTS } from "@/lib/macro";

// 全站共用的頁首：左邊首頁、中間標題、右邊導覽列與各頁自己的按鈕。
//
// 導覽列依「跟文章資料的關係」由近到遠分段，中間用分隔線隔開，顏色也一段比
// 一段淡，讓人一眼看出哪些頁是同一份資料：
//   1 直接相關：即時報價、文章列表、貼上文章
//   2 次要相關：追蹤清單、股價比價
// 資料來源完全不同的頁（族群熱度圖來自水溫表）不放進導覽列，收在最右邊的
// 下拉選單裡，選單項目旁標出來源。進到那些頁後只顯示頁名、來源與回報價的連結。
type Tier = 1 | 2;
// icon 有值的項目只顯示圖示，label 退成 tooltip 與無障礙名稱
type NavItem = {
  href: string; label: string; tier: Tier;
  editorOnly?: boolean; icon?: LucideIcon;
};

const MAIN_NAV: NavItem[] = [
  { href: "/stock", label: "即時報價", tier: 1 },
  { href: "/articles", label: "文章列表", tier: 1 },
  { href: "/stock/dmao", label: "貼上文章", tier: 1, editorOnly: true, icon: Plus },
  { href: "/track", label: "追蹤清單", tier: 2 },
  { href: "/stock/compare", label: "群組比較", tier: 2 },
];

// 另一份資料的頁面。標題帶的年月是水溫表本身的版次，換表時跟著改。
const OTHER_PAGES: { href: string; label: string; source?: string; minRole?: "advanced" }[] = [
  { href: "/sectors", label: "26/08 族群熱度圖", source: "水溫表" },
  { href: "/pcb", label: "PCB 產業鏈", source: "產業鏈" },
  { href: "/atypical", label: "非常態投資筆記", source: "課程筆記", minRole: "advanced" },
  { href: "/macro", label: "總經儀表板" }, // 資料來源寫在頁面底部說明
];

// 其他資料頁的第二層名稱：/macro/compare、/macro/sox…
const SUB_PAGE_LABELS: Record<string, string> = { "/macro/compare": "疊圖比較" };

function breadcrumbs(pathname: string, other: { href: string; label: string }) {
  const out = [{ href: other.href, label: other.label }];
  if (pathname !== other.href && pathname.startsWith(`${other.href}/`)) {
    const seg = pathname.slice(other.href.length + 1).split("/")[0];
    const label =
      SUB_PAGE_LABELS[`${other.href}/${seg}`] ??
      (other.href === "/macro" ? MACRO_INSTRUMENTS.find((m) => m.key === seg.toLowerCase())?.label : undefined) ??
      decodeURIComponent(seg);
    out.push({ href: `${other.href}/${seg}`, label });
  }
  return out;
}

// 第一段用主色，第二段刻意調淡，視覺上就分得出親疏
const TIER_COLOR: Record<Tier, string> = { 1: "#1a56db", 2: "#64748b" };

// /stock/dmao 同時符合 /stock 與 /stock/dmao，取最長的才是真正所在的頁
function activeHref(pathname: string): string {
  return (
    MAIN_NAV.map((i) => i.href)
      .filter((h) => pathname === h || pathname.startsWith(`${h}/`))
      .sort((a, b) => b.length - a.length)[0] ?? ""
  );
}

const pillStyle = (tier: Tier, isActive: boolean) => ({
  padding: "6px 16px", fontSize: 13, borderRadius: 6,
  border: `1px solid ${TIER_COLOR[tier]}`,
  background: isActive ? TIER_COLOR[tier] : "#fff",
  color: isActive ? "#fff" : TIER_COLOR[tier],
  fontWeight: isActive ? ("bold" as const) : ("normal" as const),
  textDecoration: "none", display: "inline-block", whiteSpace: "nowrap" as const,
});

// 回主要頁面的連結：刻意不用藥丸樣式，一眼看得出不是同一組
const crossLinkStyle = {
  padding: "6px 12px", fontSize: 13, border: "1px solid #d1d5db", borderRadius: 6,
  background: "#fff", color: "#6b7280", textDecoration: "none",
  display: "inline-block", whiteSpace: "nowrap" as const,
};

const sourceTagStyle = {
  fontSize: 11, color: "#6b7280", background: "#f3f4f6",
  border: "1px solid #e5e7eb", borderRadius: 4, padding: "2px 7px",
  whiteSpace: "nowrap" as const,
};

function Divider() {
  return <span aria-hidden style={{ width: 1, height: 20, background: "#e5e7eb", margin: "0 2px" }} />;
}

// 其他資料來源的頁面選單
function OtherPagesMenu({ currentHref, user }: { currentHref: string; user: ReturnType<typeof useUser> }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} style={{ position: "relative", display: "inline-flex" }}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="其他資料"
        title="其他資料"
        style={{
          ...crossLinkStyle,
          padding: "6px 8px", cursor: "pointer",
          display: "inline-flex", alignItems: "center",
        }}
      >
        <ChevronDown size={16} strokeWidth={2} />
      </button>

      {open && (
        <div
          role="menu"
          style={{
            position: "absolute", top: "calc(100% + 6px)", right: 0, zIndex: 40,
            background: "#fff", border: "1px solid #e5e7eb", borderRadius: 8,
            boxShadow: "0 8px 24px rgba(0,0,0,.12)", padding: 4, minWidth: 200,
          }}
        >
          {OTHER_PAGES.filter((p) => !("minRole" in p) || !p.minRole || hasRole(user, p.minRole)).map((p) => (
            <Link
              key={p.href}
              role="menuitem"
              href={p.href}
              onClick={() => setOpen(false)}
              aria-current={p.href === currentHref ? "page" : undefined}
              style={{
                display: "flex", alignItems: "center", gap: 8,
                padding: "8px 10px", borderRadius: 6, fontSize: 13,
                textDecoration: "none", whiteSpace: "nowrap",
                color: p.href === currentHref ? "#1a56db" : "#374151",
                fontWeight: p.href === currentHref ? "bold" : "normal",
                background: p.href === currentHref ? "#eff6ff" : "transparent",
              }}
            >
              <span style={{ flex: 1 }}>{p.label}</span>
              {p.source && <span style={sourceTagStyle}>{p.source}</span>}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export default function PageHeader({
  subtitle,
  actions,
}: {
  // 頁面標題不放在頁首——導覽列本身已經標出所在頁面，再放一次大標只是佔寬度。
  // （其他來源的頁沒有導覽列可標，所以那邊會補上頁名。）
  // subtitle 用來擺更新時間、日期區間這類跟著資料變動的小字。
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  const pathname = usePathname() ?? "";
  const user = useUser();
  const editor = hasRole(user, "editor");
  const other = OTHER_PAGES.find(
    (p) => pathname === p.href || pathname.startsWith(`${p.href}/`)
  );
  const active = activeHref(pathname);
  const crumbs = other ? breadcrumbs(pathname, other) : [];

  const visible = MAIN_NAV.filter((item) => !item.editorOnly || editor);
  const renderPill = (item: NavItem) => {
    const isActive = item.href === active;
    const Icon = item.icon;
    return (
      <Link
        key={item.href}
        href={item.href}
        aria-current={isActive ? "page" : undefined}
        aria-label={Icon ? item.label : undefined}
        title={Icon ? item.label : undefined}
        style={Icon
          ? { ...pillStyle(item.tier, isActive), padding: "6px 10px", display: "inline-flex", alignItems: "center" }
          : pillStyle(item.tier, isActive)}
      >
        {Icon ? <Icon size={16} strokeWidth={2} /> : item.label}
      </Link>
    );
  };

  return (
    <div style={{
      display: "flex", alignItems: "center", justifyContent: "space-between",
      gap: 10, flexWrap: "wrap", margin: "16px 0 20px",
    }}>
      <nav aria-label="麵包屑" style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", minWidth: 0 }}>
        <Link
          href="/"
          title="首頁"
          style={{ color: "#1a56db", textDecoration: "none", display: "flex", alignItems: "center" }}
        >
          <House size={20} strokeWidth={1.75} />
        </Link>
        {/* 其他資料的頁面用麵包屑：首頁 › 總經儀表板 › 疊圖比較；最後一層是目前頁面，前面各層可點 */}
        {crumbs.map((c, i) => (
          <span key={c.href} style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <span style={{ color: "#9ca3af" }}>›</span>
            {i < crumbs.length - 1 ? (
              <Link href={c.href} style={{ fontSize: 15, color: "#1a56db", textDecoration: "none" }}>{c.label}</Link>
            ) : (
              <span style={{ fontSize: 15, fontWeight: "bold", color: "#222" }} aria-current="page">{c.label}</span>
            )}
          </span>
        ))}
        {other?.source && <span style={sourceTagStyle}>{other.source}</span>}
      </nav>

      <div style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        {subtitle !== undefined && subtitle !== null && subtitle !== "" && (
          <span style={{ fontSize: 13, color: "#999" }}>{subtitle}</span>
        )}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        {other ? null : (
          <>
            {visible.filter((i) => i.tier === 1).map(renderPill)}
            {/* 未登入只顯示即時報價與文章列表；追蹤清單、群組比較與其他資料頁要登入後才出現 */}
            {user && (
              <>
                <Divider />
                {visible.filter((i) => i.tier === 2).map(renderPill)}
                <Divider />
                <OtherPagesMenu currentHref={active} user={user} />
              </>
            )}
          </>
        )}
        {actions}
        <AccountBadge user={user} />
      </div>
    </div>
  );
}

// 右上角帳號圖示：未登入灰色，登入後綠色。點開是小視窗：
// 未登入 → 登入／新增帳號表單；已登入 → 名字、帳號審核（管理員）、登出
function AccountBadge({ user }: { user: ReturnType<typeof useUser> }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const roleLabel = user ? ROLE_LABEL[user.role] ?? "一般" : "";
  return (
    <div ref={ref} style={{ position: "relative" }}>
      <button
        onClick={() => setOpen((v) => !v)}
        title={user ? `${user.name}（${roleLabel}）` : "帳號"}
        aria-label="帳號"
        style={{ background: "none", border: "none", cursor: "pointer", padding: "2px 6px", display: "flex", alignItems: "center",
          color: user ? "#16a34a" : "#999" }}
      >
        <User size={20} strokeWidth={1.75} />
      </button>
      {open && (
        <div style={{ position: "absolute", right: 0, top: "calc(100% + 8px)", zIndex: 1000, background: "#fff",
          border: "1px solid #e5e7eb", borderRadius: 12, boxShadow: "0 12px 32px rgba(15,23,42,.18)", padding: 16 }}>
          {user ? (
            <div style={{ minWidth: 180, fontSize: 14, color: "#374151", display: "flex", flexDirection: "column", gap: 10 }}>
              <div><b>{user.name}</b><span style={{ marginLeft: 6, fontSize: 12, color: "#6b7280" }}>{roleLabel}</span></div>
              {user.role === "admin" && (
                <Link href="/admin/users" onClick={() => setOpen(false)} style={{ color: "#1a56db", textDecoration: "none" }}>帳號審核</Link>
              )}
              <button
                onClick={() => { logout(); setOpen(false); }}
                style={{ alignSelf: "flex-start", fontSize: 14, color: "#991b1b", background: "none", border: "none", cursor: "pointer", padding: 0 }}
              >
                登出
              </button>
            </div>
          ) : (
            <AccountPanel compact />
          )}
        </div>
      )}
    </div>
  );
}
