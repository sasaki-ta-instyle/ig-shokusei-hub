/**
 * 入退社の CSV（純関数）。書き出しは職制ハブの lib/csv.ts（UTF-8 BOM・数式の頭に ' を付ける）を使う。
 * 読むときは UTF-8 / Shift_JIS のどちらでもよく（Excel の既定の保存に合わせる）、書き出しで付けた頭の ' は外して元の値に戻す。
 */
import { parseCsv } from "@/lib/csv";
import { CsvFormatError } from "./types";

export { csvResponse, toCsv, type CsvCell } from "@/lib/csv";

/** バイト列 → 文字列。UTF-8 として読めなければ Shift_JIS。 */
export function decodeCsv(buf: ArrayBuffer | Uint8Array): string {
  const utf8 = new TextDecoder("utf-8").decode(buf);
  if (!utf8.includes("\uFFFD")) return utf8.replace(/^\uFEFF/, "");
  return new TextDecoder("shift_jis").decode(buf);
}

/** lib/csv.ts の書き出しが付けた ' を外す（= + - @ などで始まる値を、取り込みで元の値に戻す）。 */
export function unescapeCell(v: string): string {
  return /^'[=+\-@\t\r]/.test(v) ? v.slice(1) : v;
}

/** 取り込み用：バイト列を行ごとのセルに。 */
export function readCsv(buf: ArrayBuffer | Uint8Array): string[][] {
  let rows: string[][];
  try {
    rows = parseCsv(decodeCsv(buf));
  } catch {
    throw new CsvFormatError("CSV の形が正しくありません（閉じていない \" があります）");
  }
  return rows.map((r) => r.map(unescapeCell));
}

/** 見出しの比べ方（空白・全角空白を無視）。 */
export const normHeader = (s: string) => s.replace(/[\s\u3000]/g, "");
