import { currentUser } from "@/lib/session-server";
import LoginRequired from "@/components/LoginRequired";

// 需要登入才能看（伺服器端判斷：未登入時不送出頁面內容）
export default async function Layout({ children }: { children: React.ReactNode }) {
  if (!(await currentUser())) return <LoginRequired title="PCB 產業鏈" />;
  return children;
}
