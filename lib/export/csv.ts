/** 書き出し用の値変換と CSV 化（純関数）。数式実行の防止などは lib/csv の toCsv が受け持つ。 */
import { toCsv, type CsvCell } from "@/lib/csv";

export function exportCell(v: unknown): CsvCell {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") return v;
  if (typeof v === "bigint") return v.toString();
  if (typeof v === "string") return v;
  return JSON.stringify(v);
}

export function tableToCsv(columns: readonly string[], rows: readonly Record<string, unknown>[]): string {
  return toCsv([columns, ...rows.map((r) => columns.map((c) => exportCell(r[c])))]);
}
