// 自訂代碼規則（註冊時檢查，前後端共用）：6～10 個字元，至少一個英文字母與一個數字
export const CODE_RULE = "代碼需為 6～10 個字元，且至少包含一個英文字母和一個數字";

export function validCode(code: string): boolean {
  return code.length >= 6 && code.length <= 10 && /[A-Za-z]/.test(code) && /\d/.test(code);
}
