import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 群組比較頁的舊網址（/compare、/groups）自動轉到 /stock/compare
  async redirects() {
    return [
      { source: "/compare", destination: "/stock/compare", permanent: true },
      { source: "/groups", destination: "/stock/compare", permanent: true },
    ];
  },
  experimental: {
    serverActions: {
      bodySizeLimit: "10mb",
    },
  },
};

export default nextConfig;
