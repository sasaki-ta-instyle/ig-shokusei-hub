import { describe, expect, it } from "vitest";
import { actualsByMember, actualsByTask, splitActuals, sumHours, type LogForTotals } from "@/lib/pl";
import { buildGanttRows } from "@/components/gantt/rows";

const rateOf = (shokuseiId: number) => (shokuseiId === 1 ? 5000 : shokuseiId === 2 ? 6000 : null);
const log = (o: Partial<LogForTotals>): LogForTotals => ({
  taskId: 1,
  memberId: 10,
  shokuseiId: 1,
  weekStart: "2026-11-02",
  hours: 1,
  approved: true,
  ...o,
});

describe("プロジェクトの実績（承認済み／未承認）", () => {
  it("承認済みと未承認を分け、コストはログを書いた職制の単価で数える", () => {
    const r = splitActuals(
      [log({ hours: 2.5 }), log({ hours: 1.5, shokuseiId: 2 }), log({ hours: 0.5, approved: false })],
      rateOf,
    );
    expect(r.approved).toEqual({ hours: 4, cost: 2.5 * 5000 + 1.5 * 6000, missingRate: false });
    expect(r.pending).toEqual({ hours: 0.5, cost: 2500, missingRate: false });
  });

  it("単価が引けないログは missingRate を立て、コストに入れない（時間には入れる）", () => {
    const r = splitActuals([log({ hours: 3, shokuseiId: 99 }), log({ hours: 1 })], rateOf);
    expect(r.approved).toEqual({ hours: 4, cost: 5000, missingRate: true });
  });

  it("0.5 刻みを何回足しても誤差が出ない", () => {
    const r = splitActuals(Array.from({ length: 30 }, () => log({ hours: 0.1 * 5 })), rateOf);
    expect(r.approved.hours).toBe(15);
  });

  it("タスク別・メンバー別に分ける（task_id が無いログはタスク別に入らない）", () => {
    const logs = [log({ taskId: 1, memberId: 10 }), log({ taskId: 2, memberId: 11 }), log({ taskId: null, memberId: 10 })];
    expect([...actualsByTask(logs, rateOf).keys()].sort()).toEqual([1, 2]);
    expect(actualsByMember(logs, rateOf).get(10)?.approved.hours).toBe(2);
  });

  it("見込み時間の合計（null は 0、文字列の numeric も足せる）", () => {
    expect(sumHours(["8.0", null, "0.1", 0.2])).toBe(8.3);
  });
});

describe("ガントの行", () => {
  const base = { canEditProps: true, canEditContent: true, status: "progress" as const };
  it("プロジェクトに日付が無ければタスクの範囲から出し、動かせない（derived）", () => {
    const rows = buildGanttRows({
      groups: null,
      projects: [{ ...base, id: 1, name: "P", shokuseiId: 1, startDate: null, endDate: null }],
      tasks: [
        { id: 1, projectId: 1, title: "a", startDate: "2026-11-02", dueDate: "2026-11-05", status: "todo" },
        { id: 2, projectId: 1, title: "b", startDate: null, dueDate: "2026-11-20", status: "done" },
      ],
      today: "2026-11-10",
    });
    const p = rows.find((r) => r.key === "p:1")!;
    expect([p.start, p.end, p.derived, p.editable]).toEqual(["2026-11-02", "2026-11-20", true, false]);
    // 締め切りだけのタスクはその 1 日
    expect(rows.find((r) => r.key === "t:2")).toMatchObject({ start: "2026-11-20", end: "2026-11-20", done: true });
    // 締め切り超過（未完了・締め切りが今日より前）
    expect(rows.find((r) => r.key === "t:1")?.overdue).toBe(true);
  });

  it("プロジェクトにもタスクにも日付が無ければ「日付未設定」に並べる", () => {
    const rows = buildGanttRows({
      groups: [{ id: 1, name: "PR" }],
      projects: [
        { ...base, id: 1, name: "日付あり", shokuseiId: 1, startDate: "2026-11-01", endDate: "2026-12-01" },
        { ...base, id: 2, name: "日付なし", shokuseiId: 1, startDate: null, endDate: null },
      ],
      tasks: [{ id: 3, projectId: 2, title: "t", startDate: null, dueDate: null, status: "todo" }],
      today: "2026-11-10",
    });
    expect(rows.map((r) => r.key)).toEqual(["s:1", "p:1", "undated", "p:2", "t:3"]);
    expect(rows.find((r) => r.key === "p:2")?.parentKey).toBe("undated");
  });

  it("権限の無い行は editable にしない", () => {
    const rows = buildGanttRows({
      groups: null,
      projects: [{ ...base, canEditProps: false, canEditContent: false, id: 1, name: "P", shokuseiId: 1, startDate: "2026-11-01", endDate: "2026-11-02" }],
      tasks: [{ id: 1, projectId: 1, title: "a", startDate: "2026-11-01", dueDate: "2026-11-02", status: "todo" }],
      today: "2026-11-01",
    });
    expect(rows.every((r) => !r.editable)).toBe(true);
  });
});
