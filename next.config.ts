import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 原本的群組比較頁 /compare 改名為 /groups，舊網址與書籤自動轉過去
  async redirects() {
    return [{ source: "/compare", destination: "/groups", permanent: true }];
  },
  experimental: {
    serverActions: {
      bodySizeLimit: "10mb",
    },
  },
};

export default nextConfig;
