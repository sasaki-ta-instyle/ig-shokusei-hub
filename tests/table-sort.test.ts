import { describe, expect, it } from "vitest";
import { ADMIN_SORT_COLUMNS, compareValues, DEFAULT_SORTS, isAdminColumn, isAdminTable, nextAdminSort, nextSort, parseSort, sortRows } from "@/lib/table-sort";

const rows = [
  { id: 1, name: "PR", rate: 5000 },
  { id: 2, name: "クリエイティブ", rate: null as number | null },
  { id: 3, name: "EC・FC", rate: 4000 },
  { id: 4, name: "人事", rate: 5000 },
];
const getters = { name: (r: (typeof rows)[number]) => r.name, rate: (r: (typeof rows)[number]) => r.rate };

describe("表の並び替え", () => {
  it("同じ列を押すと昇順 ⇄ 降順、別の列は昇順から", () => {
    expect(nextSort({ column: "name", dir: "asc" }, "name")).toEqual({ column: "name", dir: "desc" });
    expect(nextSort({ column: "name", dir: "desc" }, "name")).toEqual({ column: "name", dir: "asc" });
    expect(nextSort({ column: "name", dir: "desc" }, "rate")).toEqual({ column: "rate", dir: "asc" });
  });
  it("数は数として、空は向きに関係なく最後、同じ値は元の順", () => {
    expect(sortRows(rows, getters, { column: "rate", dir: "asc" }).map((r) => r.id)).toEqual([3, 1, 4, 2]);
    expect(sortRows(rows, getters, { column: "rate", dir: "desc" }).map((r) => r.id)).toEqual([1, 4, 3, 2]);
  });
  it("文字は日本語順・数字混じりは数として", () => {
    expect(compareValues("2026H10", "2026H2", "asc")).toBeGreaterThan(0);
    expect(sortRows(rows, getters, { column: "name", dir: "asc" }).map((r) => r.name)[0]).toBe("EC・FC");
  });
  it("知らない列は並べ替えない（元の順）", () => {
    expect(sortRows(rows, getters, { column: "__proto__", dir: "asc" }).map((r) => r.id)).toEqual([1, 2, 3, 4]);
  });
  it("保存値が壊れていれば既定に戻す。表と列は一覧にあるものだけ", () => {
    expect(parseSort("shokusei", { columnKey: "evil", dir: "asc" })).toEqual(DEFAULT_SORTS.shokusei);
    expect(parseSort("shokusei", { columnKey: "name", dir: "sideways" })).toEqual(DEFAULT_SORTS.shokusei);
    expect(parseSort("shokusei", { columnKey: "name", dir: "desc" })).toEqual({ column: "name", dir: "desc" });
    expect(isAdminTable("constructor")).toBe(false);
    expect(isAdminColumn("members", "toString")).toBe(false);
    for (const t of Object.keys(ADMIN_SORT_COLUMNS)) {
      expect(isAdminTable(t)).toBe(true);
      // 既定の列は必ずその表の列一覧にある
      expect((ADMIN_SORT_COLUMNS as Record<string, readonly string[]>)[t]).toContain((DEFAULT_SORTS as Record<string, { column: string }>)[t].column);
    }
  });
});

describe("職制 DB の並び（人ごと）", () => {
  it("キーは表とメンバーごと。壊れた保存値は既定に戻す", async () => {
    const { parseUserSort, userSortKey, isUserSortTable, isUserSortColumn, USER_DEFAULT_SORTS } = await import("@/lib/table-sort");
    expect(userSortKey("dbProjects", 12)).toBe("dbProjects@12");
    expect(parseUserSort("dbProjects", { columnKey: "endDate", dir: "desc" })).toEqual({ column: "endDate", dir: "desc" });
    expect(parseUserSort("dbProjects", { columnKey: "__proto__", dir: "asc" })).toEqual(USER_DEFAULT_SORTS.dbProjects);
    expect(isUserSortTable("shokusei")).toBe(false); // 管理画面の表は人ごとの保存に使えない
    expect(isUserSortColumn("dbOrders", "dueDate")).toBe(true);
  });
});

describe("nextAdminSort（表面の並びとそろえる表の「並び順」）", () => {
  it("職制・会社・メンバーの並び順は何度押しても昇順のまま（降順にすると表面と食い違うため）", () => {
    for (const table of ["shokusei", "companies", "members"] as const) {
      expect(nextAdminSort(table, { column: "sortOrder", dir: "asc" }, "sortOrder")).toEqual({ column: "sortOrder", dir: "asc" });
    }
  });
  it("並び順以外の列は昇順 → 降順に切り替わる", () => {
    expect(nextAdminSort("shokusei", { column: "name", dir: "asc" }, "name")).toEqual({ column: "name", dir: "desc" });
  });
  it("表面とそろえない表は今までどおり反転する", () => {
    expect(nextAdminSort("periods", { column: "code", dir: "asc" }, "code")).toEqual({ column: "code", dir: "desc" });
  });
  it("DB に並び順の降順が残っていても昇順として読む", () => {
    expect(parseSort("companies", { columnKey: "sortOrder", dir: "desc" })).toEqual({ column: "sortOrder", dir: "asc" });
  });
});
