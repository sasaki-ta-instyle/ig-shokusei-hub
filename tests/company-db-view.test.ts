/**
 * 会社DB の並べ替え・ガントの行・人のページの「会社のプロジェクト」（lib/sheets/sort.ts・gantt.ts・member-projects.ts）。
 */
import { describe, expect, it } from "vitest";
import { USER_DEFAULT_SORTS, isUserSortColumn, sortRows, USER_SORT_COLUMNS } from "@/lib/table-sort";
import { companyProjectSortGetters, companyTaskSortGetters, groupedInOrder, priorityRank } from "@/lib/sheets/sort";
import {
  COMPANY_GANTT_SORT_OPTIONS,
  NO_PJ_LABEL,
  UNDATED_LABEL,
  buildCompanyGanttRows,
  companyGanttSortGetters,
  sheetProjectRanges,
  sheetTaskSpan,
  type CompanyGanttProject,
  type CompanyGanttTask,
} from "@/lib/sheets/gantt";
import { memberCompanyProjectHref, memberCompanyProjects } from "@/lib/sheets/member-projects";
import { countByProject } from "@/lib/sheets/view";

const TODAY = "2026-12-24";
const label = (id: number | null, raw: string | null) => (id === 1 ? "佐々木" : id === 2 ? "山田" : raw);

describe("会社DB の並べ替えのキー", () => {
  it("表・ガントの列はすべて人ごとの並びとして保存でき、値の出し方がある", () => {
    const pg = companyProjectSortGetters(new Map(), label);
    for (const c of USER_SORT_COLUMNS.companyProjects) expect(Object.hasOwn(pg, c)).toBe(true);
    const tg = companyTaskSortGetters(label);
    for (const c of USER_SORT_COLUMNS.companyTasks) expect(Object.hasOwn(tg, c)).toBe(true);
    const gg = companyGanttSortGetters(new Map());
    for (const o of COMPANY_GANTT_SORT_OPTIONS) {
      expect(isUserSortColumn("companyGantt", o.column)).toBe(true);
      expect(Object.hasOwn(gg, o.column)).toBe(true);
    }
    expect(USER_DEFAULT_SORTS.companyProjects).toEqual({ column: "sortOrder", dir: "asc" });
    expect(USER_DEFAULT_SORTS.companyTasks).toEqual({ column: "sortOrder", dir: "asc" });
    expect(USER_DEFAULT_SORTS.companyGantt).toEqual({ column: "sortOrder", dir: "asc" });
  });
});

type T = {
  id: number;
  taskNo: string;
  pjId: string | null;
  title: string;
  assigneeMemberId: number | null;
  assigneeName: string | null;
  priority: string | null;
  startDate: string | null;
  dueDate: string | null;
  status: string | null;
};
const task = (id: number, x: Partial<T>): T => ({
  id,
  taskNo: `T${String(id).padStart(3, "0")}`,
  pjId: "PJ001",
  title: `タスク${id}`,
  assigneeMemberId: null,
  assigneeName: null,
  priority: null,
  startDate: null,
  dueDate: null,
  status: "未着手",
  ...x,
});

describe("会社DB のタスクの並べ替え", () => {
  const getters = companyTaskSortGetters<T>(label);
  it("優先度は 高 → 中 → 低 の順、知らない文字はその後ろ、空は最後（降順でも最後）", () => {
    const rows = [task(1, { priority: "低" }), task(2, { priority: null }), task(3, { priority: "高" }), task(4, { priority: "至急" }), task(5, { priority: "中" })];
    expect(sortRows(rows, getters, { column: "priority", dir: "asc" }).map((t) => t.id)).toEqual([3, 5, 1, 4, 2]);
    expect(sortRows(rows, getters, { column: "priority", dir: "desc" }).map((t) => t.id)).toEqual([4, 1, 5, 3, 2]);
    expect(priorityRank("")).toBeNull();
  });
  it("期日の空は向きに関係なく最後", () => {
    const rows = [task(1, { dueDate: null }), task(2, { dueDate: "2026-12-30" }), task(3, { dueDate: "2026-12-01" })];
    expect(sortRows(rows, getters, { column: "dueDate", dir: "asc" }).map((t) => t.id)).toEqual([3, 2, 1]);
    expect(sortRows(rows, getters, { column: "dueDate", dir: "desc" }).map((t) => t.id)).toEqual([2, 3, 1]);
  });
  it("担当はメンバーに一致した人は名前、一致しない人はシートの文字で並べる", () => {
    const rows = [task(1, { assigneeMemberId: 2 }), task(2, { assigneeName: "外部 太郎" }), task(3, { assigneeMemberId: 1 })];
    expect(sortRows(rows, getters, { column: "assignee", dir: "asc" }).map((t) => getters.assignee(t))).toEqual(
      [...rows.map((t) => getters.assignee(t))].sort((a, b) => new Intl.Collator("ja").compare(String(a), String(b))),
    );
  });
  it("既定（sortOrder）はスプレッドシートの順のまま", () => {
    const rows = [task(3, {}), task(1, {}), task(2, {})];
    expect(sortRows(rows, getters, { column: "sortOrder", dir: "asc" }).map((t) => t.id)).toEqual([3, 1, 2]);
  });
});

describe("会社DB のプロジェクトの並べ替え（大分類の中で）", () => {
  const projects = [
    { id: 1, pjId: "PJ001", division: "全体", name: "B", ownerMemberId: null, ownerName: null, shokuseiLabel: null, status: null },
    { id: 2, pjId: "PJ002", division: "①新規", name: "A", ownerMemberId: null, ownerName: null, shokuseiLabel: null, status: null },
    { id: 3, pjId: "PJ003", division: "全体", name: "A", ownerMemberId: null, ownerName: null, shokuseiLabel: null, status: null },
    { id: 4, pjId: "PJ004", division: "①新規", name: "C", ownerMemberId: null, ownerName: null, shokuseiLabel: null, status: null },
  ];
  const tasks = [
    { pjId: "PJ004", status: "進行中", dueDate: "2026-12-01", inArchiveTab: false, assigneeMemberId: null, assigneeName: null },
    { pjId: "PJ004", status: "進行中", dueDate: null, inArchiveTab: false, assigneeMemberId: null, assigneeName: null },
    { pjId: "PJ001", status: "未着手", dueDate: "2027-01-10", inArchiveTab: false, assigneeMemberId: null, assigneeName: null },
  ];
  const getters = companyProjectSortGetters<(typeof projects)[number]>(countByProject(tasks, TODAY), label);
  it("大分類の順はスプレッドシートの順のまま、その中で並ぶ", () => {
    const groups = groupedInOrder(projects, (p) => p.division, (rows) => sortRows(rows, getters, { column: "name", dir: "asc" }));
    expect(groups.map((g) => g.key)).toEqual(["全体", "①新規"]);
    expect(groups.map((g) => g.rows.map((p) => p.id))).toEqual([[3, 1], [2, 4]]);
  });
  it("未完了・期日切れはハブで数えた数で並ぶ", () => {
    expect(sortRows(projects, getters, { column: "open", dir: "desc" }).map((p) => p.id)).toEqual([4, 1, 2, 3]);
    expect(sortRows(projects, getters, { column: "overdue", dir: "desc" }).map((p) => p.id)[0]).toBe(4);
  });
});

const gp = (id: number, pjId: string, division: string | null, sortOrder: number, status: string | null = null): CompanyGanttProject => ({
  id,
  pjId,
  name: `プロジェクト${id}`,
  division,
  status,
  sortOrder,
});
const gt = (id: number, pjId: string | null, startDate: string | null, dueDate: string | null, status: string | null = "進行中", inArchiveTab = false): CompanyGanttTask => ({
  id,
  pjId,
  title: `タスク${id}`,
  startDate,
  dueDate,
  status,
  inArchiveTab,
});

describe("会社DB のガントの行", () => {
  it("タスクのバー：開始〜期日、期日だけならその 1 日、期日が無ければなし", () => {
    expect(sheetTaskSpan({ startDate: "2026-12-01", dueDate: "2026-12-10" })).toEqual({ start: "2026-12-01", end: "2026-12-10" });
    expect(sheetTaskSpan({ startDate: null, dueDate: "2026-12-10" })).toEqual({ start: "2026-12-10", end: "2026-12-10" });
    expect(sheetTaskSpan({ startDate: "2026-12-01", dueDate: null })).toBeNull();
    expect(sheetTaskSpan({ startDate: "2026-12-20", dueDate: "2026-12-10" })).toEqual({ start: "2026-12-10", end: "2026-12-20" });
  });

  it("大分類 → プロジェクト → タスク。プロジェクトのバーはタスクの範囲。どの行も動かせない", () => {
    const rows = buildCompanyGanttRows({
      projects: [gp(1, "PJ001", "全体", 0), gp(2, "PJ002", "①新規", 1), gp(3, "PJ003", "全体", 2)],
      tasks: [gt(10, "PJ001", "2026-12-01", "2026-12-05"), gt(11, "PJ001", null, "2026-12-20"), gt(12, "PJ002", "2026-11-01", null), gt(13, "PJ003", null, "2027-01-15")],
      today: TODAY,
      projectHref: (pj) => `/company/2?tab=tasks&pj=${pj ?? "none"}`,
    });
    expect(rows.map((r) => [r.key, r.depth])).toEqual([
      ["d:0", 0],
      ["p:1", 1],
      ["t:10", 2],
      ["t:11", 2],
      ["p:3", 1],
      ["t:13", 2],
      ["undated", 0],
      ["p:2", 1],
      ["t:12", 2],
    ]);
    const p1 = rows.find((r) => r.key === "p:1")!;
    expect([p1.start, p1.end]).toEqual(["2026-12-01", "2026-12-20"]);
    expect(p1.href).toBe("/company/2?tab=tasks&pj=PJ001");
    expect(rows.find((r) => r.key === "d:0")).toMatchObject({ label: "全体", start: "2026-12-01", end: "2027-01-15" });
    expect(rows.find((r) => r.key === "undated")!.label).toBe(UNDATED_LABEL);
    // 期日の無いタスクも行には出す（バーなし）
    expect(rows.find((r) => r.key === "t:12")).toMatchObject({ start: null, end: null });
    expect(rows.every((r) => !r.editable)).toBe(true);
  });

  it("色：完了・停止（完了・停止タブを含む）は完了、期日切れは超過。プロジェクトは配下に期日切れがあれば超過", () => {
    const rows = buildCompanyGanttRows({
      projects: [gp(1, "PJ001", "全体", 0), gp(2, "PJ002", "全体", 1, "完了")],
      tasks: [
        gt(10, "PJ001", null, "2026-12-01"),
        gt(11, "PJ001", null, "2026-12-01", "完了"),
        gt(12, "PJ001", null, "2026-12-01", "未着手", true),
        gt(13, "PJ002", null, "2026-12-01", "停止"),
      ],
      today: TODAY,
    });
    const by = (k: string) => rows.find((r) => r.key === k)!;
    expect(by("t:10")).toMatchObject({ overdue: true, done: false });
    expect(by("t:11")).toMatchObject({ overdue: false, done: true });
    expect(by("t:12")).toMatchObject({ overdue: false, done: true });
    expect(by("p:1")).toMatchObject({ overdue: true, done: false });
    expect(by("p:2")).toMatchObject({ overdue: false, done: true });
  });

  it("絞り込んだタスクが無いプロジェクトは出さない。PJ の無いタスクは「PJなし」にまとめる", () => {
    const rows = buildCompanyGanttRows({
      projects: [gp(1, "PJ001", "全体", 0), gp(2, "PJ002", "全体", 1)],
      tasks: [gt(10, "PJ001", null, "2026-12-01"), gt(11, null, null, "2026-12-03"), gt(12, "PJ999", null, "2026-12-04")],
      today: TODAY,
    });
    expect(rows.some((r) => r.key === "p:2")).toBe(false);
    const none = rows.find((r) => r.key === "p:none")!;
    expect(none.label).toBe(NO_PJ_LABEL);
    expect(rows.filter((r) => r.parentKey === "p:none").map((r) => r.key)).toEqual(["t:11", "t:12"]);
  });

  it("並び：開始日・期日は絞り込んだタスクのバーの両端。日付の無いものは最後", () => {
    const tasks = [gt(10, "PJ001", "2026-12-10", "2026-12-20"), gt(11, "PJ002", null, "2026-11-30"), gt(12, "PJ003", "2026-12-01", null)];
    const ranges = sheetProjectRanges(tasks);
    const ps = [gp(1, "PJ001", "全体", 0), gp(2, "PJ002", "全体", 1), gp(3, "PJ003", "全体", 2)];
    const g = companyGanttSortGetters(ranges);
    expect(sortRows(ps, g, { column: "startDate", dir: "asc" }).map((p) => p.id)).toEqual([2, 1, 3]);
    expect(sortRows(ps, g, { column: "endDate", dir: "desc" }).map((p) => p.id)).toEqual([1, 2, 3]);
    // 大分類の中で並んだ順がそのまま行の順になる
    const rows = buildCompanyGanttRows({ projects: sortRows(ps, g, { column: "startDate", dir: "asc" }), tasks, today: TODAY });
    expect(rows.filter((r) => r.kind === "project").map((r) => r.key)).toEqual(["p:2", "p:1", "p:3"]);
  });
});

describe("会社DB の職制（職制ハブの職制に当てたもの）", () => {
  it("職制の並べ方を渡すと、その順（職制ハブの並び順）で並ぶ。渡さなければシートの文字", () => {
    const ps = [
      { pjId: "A", name: "a", ownerMemberId: null, ownerName: null, shokuseiLabel: "新規/モール", status: null, rank: 2 },
      { pjId: "B", name: "b", ownerMemberId: null, ownerName: null, shokuseiLabel: "CS", status: null, rank: 3 },
      { pjId: "C", name: "c", ownerMemberId: null, ownerName: null, shokuseiLabel: "クリエイティブ", status: null, rank: 1 },
    ];
    const byHub = companyProjectSortGetters<(typeof ps)[number]>(new Map(), label, (p) => p.rank);
    expect(sortRows(ps, byHub, { column: "shokusei", dir: "asc" }).map((p) => p.pjId)).toEqual(["C", "A", "B"]);
    const bySheet = companyProjectSortGetters<(typeof ps)[number]>(new Map(), label);
    expect(sortRows(ps, bySheet, { column: "shokusei", dir: "asc" }).map((p) => p.pjId)[0]).toBe("B");
  });

  it("ガントのプロジェクトの行に職制の色を渡す（無ければ付けない）", () => {
    const rows = buildCompanyGanttRows({
      projects: [{ ...gp(1, "PJ001", "全体", 0), color: "marketing" }, gp(2, "PJ002", "全体", 1)],
      tasks: [gt(10, "PJ001", null, "2026-12-20"), gt(11, "PJ002", null, "2026-12-21")],
      today: TODAY,
    });
    expect(rows.find((r) => r.key === "p:1")?.color).toBe("marketing");
    expect(rows.find((r) => r.key === "p:2")?.color).toBeUndefined();
    expect(rows.find((r) => r.key === "t:10")?.color).toBeUndefined();
  });
});

describe("人のページの「会社のプロジェクト」", () => {
  const companies = [
    { id: 2, name: "メビウス製薬" },
    { id: 5, name: "別の会社" },
  ];
  const project = (companyId: number, pjId: string, sortOrder: number, ownerMemberId: number | null, status: string | null = null) => ({
    companyId,
    pjId,
    name: `${pjId} の名前`,
    status,
    ownerMemberId,
    sortOrder,
  });
  const t = (companyId: number, pjId: string | null, x: Partial<{ status: string | null; inArchiveTab: boolean; dueDate: string | null; assigneeMemberId: number | null; collaboratorMemberIds: number[] }>) => ({
    companyId,
    pjId,
    status: "進行中",
    inArchiveTab: false,
    dueDate: null,
    assigneeMemberId: null,
    collaboratorMemberIds: [],
    ...x,
  });

  it("責任者だけ・担当・関わるだけの人も出る。数は自分の担当で終わっていないものだけ", () => {
    const rows = memberCompanyProjects(
      7,
      companies,
      [project(2, "PJ001", 0, 7), project(2, "PJ002", 1, 1), project(2, "PJ003", 2, null), project(5, "PJ001", 0, null)],
      [
        t(2, "PJ002", { assigneeMemberId: 7, dueDate: "2026-12-01" }),
        t(2, "PJ002", { assigneeMemberId: 7, dueDate: "2027-01-05" }),
        t(2, "PJ002", { assigneeMemberId: 7, dueDate: null }),
        t(2, "PJ002", { assigneeMemberId: 1, collaboratorMemberIds: [7], dueDate: "2026-11-01" }),
        t(2, "PJ003", { assigneeMemberId: 1, collaboratorMemberIds: [3, 7] }),
        t(5, "PJ001", { assigneeMemberId: 7, dueDate: "2026-12-28" }),
      ],
      TODAY,
    );
    expect(rows.map((r) => [r.companyId, r.pjId, r.roles, r.myOpen, r.myOverdue, r.nextDue])).toEqual([
      [2, "PJ002", ["assignee", "collaborator"], 3, 1, "2026-12-01"],
      [5, "PJ001", ["assignee"], 1, 0, "2026-12-28"],
      [2, "PJ001", ["owner"], 0, 0, null],
      [2, "PJ003", ["collaborator"], 0, 0, null],
    ]);
    expect(rows[1].companyName).toBe("別の会社");
  });

  it("完了・停止と「完了・停止」タブの行は数えない。完了・停止のプロジェクトは責任者でも出さない", () => {
    const rows = memberCompanyProjects(
      7,
      companies,
      [project(2, "PJ001", 0, 7, "完了"), project(2, "PJ002", 1, null), project(2, "PJ003", 2, 7, "停止")],
      [
        t(2, "PJ002", { assigneeMemberId: 7, status: "完了" }),
        t(2, "PJ002", { assigneeMemberId: 7, status: "停止" }),
        t(2, "PJ002", { assigneeMemberId: 7, status: "未着手", inArchiveTab: true }),
        t(2, "PJ002", { collaboratorMemberIds: [7], status: "完了" }),
      ],
      TODAY,
    );
    expect(rows).toEqual([]);
  });

  it("会社DB を出さない会社の行は使わない。PJ ID の無いタスクは会社ごとに「PJなし」、行の無い PJ ID は PJ ID を名前に", () => {
    const rows = memberCompanyProjects(
      7,
      companies,
      [project(9, "PJ001", 0, 7)],
      [t(9, "PJ001", { assigneeMemberId: 7 }), t(2, null, { assigneeMemberId: 7 }), t(2, null, { collaboratorMemberIds: [7] }), t(2, "PJ404", { collaboratorMemberIds: [7] })],
      TODAY,
    );
    expect(rows.map((r) => [r.companyId, r.pjId, r.name, r.roles])).toEqual([
      [2, null, "PJなし", ["assignee", "collaborator"]],
      [2, "PJ404", "PJ404", ["collaborator"]],
    ]);
  });

  it("押すと会社DB のタスクを開く：その PJ、自分の担当があれば担当＝その人でも絞る", () => {
    expect(memberCompanyProjectHref({ companyId: 2, pjId: "PJ001", myOpen: 2 }, 7)).toBe("/company/2?tab=tasks&pj=PJ001&assignee=7");
    expect(memberCompanyProjectHref({ companyId: 2, pjId: "PJ001", myOpen: 0 }, 7)).toBe("/company/2?tab=tasks&pj=PJ001");
    expect(memberCompanyProjectHref({ companyId: 2, pjId: null, myOpen: 1 }, 7)).toBe("/company/2?tab=tasks&pj=none&assignee=7");
  });
});
