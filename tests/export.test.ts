import { describe, expect, it } from "vitest";
import { getTableConfig } from "drizzle-orm/pg-core";
import { exportCell, tableToCsv } from "@/lib/export/csv";
import { EXCLUDED_COLUMNS, EXCLUDED_TABLES, listExportTables, schemaTables } from "@/lib/export/tables";
import { parseCsv } from "@/lib/csv";

describe("export: 値の変換", () => {
  it("null は空、Date は ISO、boolean は true/false、数値はそのまま", () => {
    expect(exportCell(null)).toBe("");
    expect(exportCell(undefined)).toBe("");
    expect(exportCell(new Date("2026-12-09T03:04:05.000Z"))).toBe("2026-12-09T03:04:05.000Z");
    expect(exportCell(true)).toBe("true");
    expect(exportCell(false)).toBe("false");
    expect(exportCell(12)).toBe(12);
    expect(exportCell("1234567890.50")).toBe("1234567890.50");
    expect(exportCell(10n)).toBe("10");
  });
  it("json / 配列は JSON 文字列、CSV ではクォートされて戻せる", () => {
    expect(exportCell({ a: [1, 2] })).toBe('{"a":[1,2]}');
    const csv = tableToCsv(["id", "data"], [{ id: 1, data: { a: "x,y" } }]);
    expect(parseCsv(csv)).toEqual([["id", "data"], ["1", '{"a":"x,y"}']]);
  });
  it("= で始まる文字列は数式にならないよう ' が付く", () => {
    const csv = tableToCsv(["v"], [{ v: "=SUM(A1)" }]);
    expect(parseCsv(csv)[1][0]).toBe("'=SUM(A1)");
  });
});

describe("export: 対象の表と列", () => {
  const allTables = schemaTables();
  it("スキーマの全表が書き出されるか、除外リストに入っている", () => {
    const exported = new Set(listExportTables().map((t) => t.name));
    for (const t of allTables) {
      const name = getTableConfig(t).name;
      expect(exported.has(name) || EXCLUDED_TABLES.includes(name), name).toBe(true);
    }
    expect(allTables.length).toBeGreaterThan(10);
  });
  it("除外列は列リストに出ない", () => {
    const tables = listExportTables();
    for (const [t, cols] of Object.entries(EXCLUDED_COLUMNS)) {
      const found = tables.find((x) => x.name === t)!;
      expect(found.columns.length).toBeGreaterThan(0);
      for (const c of cols) expect(found.columns).not.toContain(c);
    }
    expect(tables.find((t) => t.name === "sessions")).toBeUndefined();
  });
  it("パスワード・トークン・秘密らしい名前の列はどの表にも出ない", () => {
    for (const t of listExportTables()) {
      for (const c of t.columns) expect(c, `${t.name}.${c}`).not.toMatch(/password|token|secret|hash/i);
    }
  });
  it("除外名がスキーマに無ければ例外（fail-closed）", () => {
    expect(() => listExportTables(undefined, ["no_such_table"])).toThrow();
    expect(() => listExportTables(undefined, EXCLUDED_TABLES, { members: ["no_such_col"] })).toThrow();
    expect(() => listExportTables(undefined, EXCLUDED_TABLES, { no_such_table: ["x"] })).toThrow();
  });
});
