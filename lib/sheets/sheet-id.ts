/**
 * スプレッドシートの ID（会社マスタの「タスク表のスプレッドシート ID」）。URL を貼られても ID だけを抜き出して持つ。
 * ID の形でないものは null（保存しない・Google に投げない）。
 */
const ID = /^[A-Za-z0-9_-]{20,100}$/;
const IN_URL = /\/spreadsheets\/d\/([A-Za-z0-9_-]{20,100})(?:[/?#]|$)/;

export function parseSpreadsheetId(input: string): string | null {
  const s = input.trim();
  if (ID.test(s)) return s;
  const m = IN_URL.exec(s);
  return m ? m[1] : null;
}

export function isSpreadsheetId(v: unknown): v is string {
  return typeof v === "string" && ID.test(v);
}

/** スプレッドシートを開く URL（画面の「スプレッドシートで開く」）。 */
export function spreadsheetUrl(id: string): string {
  return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit`;
}
