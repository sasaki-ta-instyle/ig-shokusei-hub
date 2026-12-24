/**
 * ガントと担当の絞り込みの「外部」の印（components/gantt/rows.ts・app/p/_lib/gantt.ts・lib/sheets/gantt.ts・lib/master-labels.ts）。
 * 外部かどうかは members.is_external だけで決める。外部の人がいなければ行は今までと同じ（external のキーを持たない）。
 */
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/app/p/_lib/data", () => ({
  refOf: (p: { shokuseiId: number; isPrivate: boolean; memberIds: readonly number[]; taskAssigneeIds: readonly number[]; orderReceiverShokuseiIds: readonly number[] }) => ({
    shokuseiId: p.shokuseiId,
    isPrivate: p.isPrivate,
    memberIds: p.memberIds,
    taskAssigneeIds: p.taskAssigneeIds,
    orderReceiverShokuseiIds: p.orderReceiverShokuseiIds,
  }),
}));
import type { Actor } from "@/lib/authz";
import { buildGanttRows } from "@/components/gantt/rows";
import { ganttRowsFor } from "@/app/p/_lib/gantt";
import { buildCompanyGanttRows } from "@/lib/sheets/gantt";
import { EXTERNAL_LABEL, nameWithExternal } from "@/lib/master-labels";

const TODAY = "2026-12-10";

describe("外部の印の文字", () => {
  it("外部の人は「名前（外部）」、そうでなければ名前のまま（EXTERNAL_LABEL から作る）", () => {
    expect(nameWithExternal("田中", true)).toBe(`田中（${EXTERNAL_LABEL}）`);
    expect(nameWithExternal("田中", false)).toBe("田中");
  });
});

describe("ガントの行の外部の印", () => {
  const base = { canEditProps: true, canEditContent: true, status: "progress" as const };
  it("外部の担当のタスクは external が立つ。外部でない行は external のキーを持たない", () => {
    const rows = buildGanttRows({
      groups: null,
      projects: [{ ...base, id: 1, name: "P", shokuseiId: 1, startDate: "2026-12-01", endDate: "2026-12-20" }],
      tasks: [
        { id: 1, projectId: 1, title: "a", startDate: "2026-12-01", dueDate: "2026-12-02", status: "todo", sublabel: "外部さん", external: true },
        { id: 2, projectId: 1, title: "b", startDate: "2026-12-03", dueDate: "2026-12-04", status: "todo", sublabel: "社員さん", external: false },
        { id: 3, projectId: 1, title: "c", startDate: "2026-12-03", dueDate: "2026-12-04", status: "todo" },
      ],
      today: TODAY,
    });
    expect(rows.find((r) => r.key === "t:1")).toMatchObject({ sublabel: "外部さん", external: true });
    for (const k of ["p:1", "t:2", "t:3"]) expect(Object.hasOwn(rows.find((r) => r.key === k)!, "external")).toBe(false);
  });

  it("ganttRowsFor：担当が members.is_external の人なら external。メンバーにいない担当は外部扱いにしない", () => {
    const actor: Actor = { id: 1, name: "admin", role: "chief", baseRole: "chief", isAdmin: true, primaryShokuseiId: 1, shokuseiIds: new Set([1]), subordinateIds: new Set() };
    const project = {
      id: 1, name: "P", icon: null, shokuseiId: 1, companyId: null, startDate: "2026-12-01", endDate: "2026-12-20", status: "progress",
      isPrivate: false, memberIds: [], taskAssigneeIds: [], orderReceiverShokuseiIds: [],
    };
    const task = (id: number, assigneeMemberId: number | null) => ({ id, projectId: 1, title: `t${id}`, icon: null, startDate: "2026-12-02", dueDate: "2026-12-03", status: "todo", assigneeMemberId });
    const rows = ganttRowsFor(actor, {
      groups: null,
      // 型は実データ（ProjectWithMembers・TaskRow）の一部だけで足りる
      projects: [project] as never,
      tasks: [task(1, 10), task(2, 20), task(3, 99), task(4, null)] as never,
      members: [
        { id: 10, name: "外部の人", isExternal: true },
        { id: 20, name: "社員", isExternal: false },
      ],
      companyName: () => null,
      today: TODAY,
    });
    const by = (k: string) => rows.find((r) => r.key === k)!;
    expect(by("t:1")).toMatchObject({ sublabel: "外部の人", external: true });
    expect(by("t:2").sublabel).toBe("社員");
    for (const k of ["p:1", "t:2", "t:3", "t:4"]) expect(Object.hasOwn(by(k), "external")).toBe(false);
    expect(by("t:3").sublabel).toBeUndefined();
  });

  it("会社DB のガント：外部の担当のタスクと、外部の責任者のプロジェクトに external が立つ", () => {
    const rows = buildCompanyGanttRows({
      projects: [
        { id: 1, pjId: "PJ001", name: "外部が責任者", division: "全体", status: null, sortOrder: 0, sublabel: "PJ001・外部の人", external: true },
        { id: 2, pjId: "PJ002", name: "社員が責任者", division: "全体", status: null, sortOrder: 1, sublabel: "PJ002・社員" },
      ],
      tasks: [
        { id: 10, pjId: "PJ001", title: "外部", startDate: null, dueDate: "2026-12-12", status: "進行中", inArchiveTab: false, sublabel: "外部の人", external: true },
        { id: 11, pjId: "PJ002", title: "社員", startDate: null, dueDate: "2026-12-12", status: "進行中", inArchiveTab: false, sublabel: "社員", external: false },
        { id: 12, pjId: null, title: "PJなし", startDate: null, dueDate: "2026-12-12", status: "進行中", inArchiveTab: false, external: true },
      ],
      today: TODAY,
    });
    const by = (k: string) => rows.find((r) => r.key === k)!;
    expect(by("p:1").external).toBe(true);
    expect(by("t:10").external).toBe(true);
    expect(by("t:12").external).toBe(true);
    for (const k of ["d:0", "p:2", "t:11", "p:none"]) expect(Object.hasOwn(by(k), "external")).toBe(false);
  });
});
