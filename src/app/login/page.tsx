"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import PageHeader from "@/components/PageHeader";
import AccountPanel from "@/components/AccountPanel";
import { useUser } from "@/lib/auth";

// 登入／新增帳號；登入後回到上一頁（沒有上一頁就回首頁）
export default function LoginPage() {
  const user = useUser();
  const router = useRouter();
  useEffect(() => {
    if (user) {
      if (window.history.length > 1) router.back();
      else router.replace("/");
    }
  }, [user, router]);
  return (
    <div style={{ maxWidth: 1000, margin: "0 auto", padding: "20px 16px", fontFamily: "sans-serif", minHeight: "100vh" }}>
      <PageHeader />
      <AccountPanel title="登入" note="輸入你的代碼登入。還沒有帳號？切到「新增帳號」，填名字和自訂代碼送出申請，管理員核准後即可登入。" />
    </div>
  );
}
