"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import PageHeader from "@/components/PageHeader";
import AccountPanel from "@/components/AccountPanel";
import { useUser } from "@/lib/auth";

// 需要登入的頁面在伺服器端判斷未登入時改顯示這個；登入後 router.refresh() 讓伺服器重新產生頁面
export default function LoginRequired({ title }: { title: string }) {
  const user = useUser();
  const router = useRouter();
  useEffect(() => {
    if (user) router.refresh();
  }, [user, router]);
  return (
    <div style={{ maxWidth: 1000, margin: "0 auto", padding: "20px 16px", fontFamily: "sans-serif", minHeight: "100vh", background: "#fff", color: "#222" }}>
      <PageHeader />
      <AccountPanel title={`${title}需要登入`} note="請用你的代碼登入；還沒有帳號可以切到「新增帳號」申請，管理員核准後即可登入。" />
    </div>
  );
}
