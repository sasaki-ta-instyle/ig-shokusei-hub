/**
 * CSV（Excel で開いて文字化けしないよう UTF-8 BOM 付き、改行 CRLF）。純関数。
 * 文字列のセルが = + - @ で始まるときは先頭に ' を付ける（表計算での数式実行を防ぐ）。数値はそのまま。
 */
export type CsvCell = string | number | null | undefined;

const BOM = "﻿";

function cell(v: CsvCell): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error(`csv: invalid number ${v}`);
    return String(v);
  }
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: readonly (readonly CsvCell[])[]): string {
  return BOM + rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

/** CSV のレスポンス。filename は日本語可（RFC 5987）。 */
export function csvResponse(rows: readonly (readonly CsvCell[])[], filename: string): Response {
  const ascii = filename.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "");
  return new Response(toCsv(rows), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "cache-control": "no-store",
    },
  });
}

/**
 * CSV を行ごとのセル配列に（RFC 4180：" で囲んだセルの中の , 改行 "" を扱う）。先頭の BOM は落とす。
 * 改行は CRLF / LF のどちらでも。最後の空行は返さない。閉じていない " は例外。
 */
export function parseCsv(text: string): string[][] {
  const src = text.startsWith(BOM) ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let quoted = false;
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cur += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        continue;
      }
      cur += c;
      i++;
      continue;
    }
    if (c === '"' && cur === "") {
      quoted = true;
      i++;
    } else if (c === ",") {
      row.push(cur);
      cur = "";
      i++;
    } else if (c === "\r" || c === "\n") {
      row.push(cur);
      rows.push(row);
      row = [];
      cur = "";
      i += c === "\r" && src[i + 1] === "\n" ? 2 : 1;
    } else {
      cur += c;
      i++;
    }
  }
  if (quoted) throw new Error("csv: unterminated quote");
  if (cur !== "" || row.length > 0) {
    row.push(cur);
    rows.push(row);
  }
  return rows;
}
