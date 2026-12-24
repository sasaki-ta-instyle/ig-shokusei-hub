/**
 * プロジェクトのメンバーの決まり（lib/projects/members.ts。spec §1「プロジェクト」）。手では足し外しせず、主とタスクの担当で決まる。
 */
import { describe, expect, it } from "vitest";
import { derivedProjectMemberIds, type MemberRuleTask } from "@/lib/projects/members";

const t = (over: Partial<MemberRuleTask>): MemberRuleTask => ({ assigneeMemberId: null, receiverShokuseiId: null, parentTaskId: null, status: "todo", ...over });

describe("derivedProjectMemberIds", () => {
  it("主だけ", () => {
    expect(derivedProjectMemberIds({ ownerMemberId: 5, tasks: [] })).toEqual([5]);
    expect(derivedProjectMemberIds({ ownerMemberId: null, tasks: [] })).toEqual([]);
  });

  it("自職制のタスクの担当が入り、重なりは 1 人（主が担当でも 1 回）", () => {
    expect(derivedProjectMemberIds({ ownerMemberId: 5, tasks: [t({ assigneeMemberId: 7 }), t({ assigneeMemberId: 7 }), t({ assigneeMemberId: 5 })] })).toEqual([5, 7]);
  });

  it("担当を入れ替えると、前の担当は（ほかにタスクが無ければ）外れる", () => {
    expect(derivedProjectMemberIds({ ownerMemberId: 5, tasks: [t({ assigneeMemberId: 8 })] })).toEqual([5, 8]);
  });

  it("完了したタスクだけの担当も残る（差し戻し・レビュー中も数える）", () => {
    const tasks = [t({ assigneeMemberId: 7, status: "done" }), t({ assigneeMemberId: 8, status: "returned" }), t({ assigneeMemberId: 9, status: "review" })];
    expect(derivedProjectMemberIds({ ownerMemberId: 5, tasks })).toEqual([5, 7, 8, 9]);
  });

  it("does not count assignees whose only tasks are canceled (中止だけの担当は外れる)", () => {
    expect(derivedProjectMemberIds({ ownerMemberId: 5, tasks: [t({ assigneeMemberId: 7, status: "canceled" })] })).toEqual([5]);
  });

  it("does not count order assignees (受け手のいるタスク・再依頼の担当は受け手の職制の人)", () => {
    const tasks = [t({ assigneeMemberId: 7, receiverShokuseiId: 3 }), t({ assigneeMemberId: 8, receiverShokuseiId: 4, parentTaskId: 1 })];
    expect(derivedProjectMemberIds({ ownerMemberId: 5, tasks })).toEqual([5]);
  });

  it("外部の人も、自職制のタスクの担当なら入る（担当にできるかは担当を付けるときに確かめる）", () => {
    expect(derivedProjectMemberIds({ ownerMemberId: 5, tasks: [t({ assigneeMemberId: 41 })] })).toEqual([5, 41]);
  });

  it("仮想プロジェクトの会社DB の人を合わせる（重なりは 1 人）", () => {
    expect(derivedProjectMemberIds({ ownerMemberId: 5, tasks: [t({ assigneeMemberId: 7 })], sheetMemberIds: [7, 12] })).toEqual([5, 7, 12]);
  });
});
