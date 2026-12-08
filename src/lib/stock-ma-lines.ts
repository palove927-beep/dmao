// 週線／月線／年線的名稱與顏色（瀏覽器與伺服器共用；計算與寫入在 stock-ma.ts）
export const MA_LINES = [
  { key: "ma5", days: 5, label: "週線", color: "#f59e0b" },
  { key: "ma20", days: 20, label: "月線", color: "#8b5cf6" },
  { key: "ma240", days: 240, label: "年線", color: "#0ea5e9" },
] as const;
export type MaKey = (typeof MA_LINES)[number]["key"];
