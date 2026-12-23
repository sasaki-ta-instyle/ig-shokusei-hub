/**
 * プロジェクトの提案：権限（出せる人・返事をする人・見える人）・「始める」で作るプロジェクトの形・一覧の並び・毎朝の通知（返事待ち・返事の知らせの範囲）。
 */
import { describe, expect, it } from "vitest";
import { can, type Actor } from "@/lib/authz";
import { isNotifyDay, type NotifyMember } from "@/lib/notify/digest";
import { proposalInItems, proposalOutItems, type NotifyProposal } from "@/lib/notify/providers/proposals";
import { isoDate, parseDate, addDays } from "@/lib/onoff/dates";
import type { WorkRule } from "@/lib/pl/wage";
import type { DueStage } from "@/lib/notify/reminder";
import { PROPOSAL_STATUS_LABEL, decisionWindow, inDecisionWindow, isOpenProposal, projectFromProposal, proposalRank } from "@/lib/proposals";
import { proposalStatusEnum } from "@/db/schema";

const PROPOSAL_STATUSES = proposalStatusEnum.enumValues;

const PR = 2;
const CR = 1;
const D = (s: string) => parseDate(s)!;
const RULES: WorkRule[] = [{ effectiveOn: "2026-04-01", startTime: "10:00", endTime: "18:00", breakMinutes: 60, fixedOvertimeHours: 11, overtimePremium: 1.25, summerLeaveDays: 3, yearEndFrom: "12-29", yearEndTo: "01-03" }];
const isDay = (d: Date) => isNotifyDay(d, RULES);

function actor(role: Actor["role"], over: Partial<Actor> = {}): Actor {
  return { id: 10, name: "x", role, baseRole: role === "admin" ? "chief" : role, isAdmin: role === "admin", primaryShokuseiId: PR, shokuseiIds: new Set([PR]), subordinateIds: new Set(), ...over };
}

describe("提案の権限", () => {
  it("提案できるのは、その職制にいてプロジェクトを作れない人", () => {
    expect(can(actor("member"), "proposal.create", { shokuseiId: PR })).toBe(true);
  });
  it("does not let someone who can already create projects propose (member with can_create_project, lead, chief, admin)", () => {
    expect(can(actor("member", { canCreateProject: true }), "proposal.create", { shokuseiId: PR })).toBe(false);
    expect(can(actor("lead"), "proposal.create", { shokuseiId: PR })).toBe(false);
    expect(can(actor("chief"), "proposal.create", { shokuseiId: PR })).toBe(false);
    expect(can(actor("admin", { primaryShokuseiId: null, shokuseiIds: new Set() }), "proposal.create", { shokuseiId: PR })).toBe(false);
  });
  it("does not let a member propose to another 職制", () => {
    expect(can(actor("member"), "proposal.create", { shokuseiId: CR })).toBe(false);
  });
  it("返事をするのは、その職制の職制長・上長と管理者", () => {
    expect(can(actor("chief"), "proposal.decide", { shokuseiId: PR })).toBe(true);
    expect(can(actor("lead"), "proposal.decide", { shokuseiId: PR })).toBe(true);
    expect(can(actor("admin", { primaryShokuseiId: null, shokuseiIds: new Set() }), "proposal.decide", { shokuseiId: PR })).toBe(true);
  });
  it("does not let a lead of another 職制, or a member, decide", () => {
    expect(can(actor("lead", { primaryShokuseiId: CR, shokuseiIds: new Set([CR]) }), "proposal.decide", { shokuseiId: PR })).toBe(false);
    expect(can(actor("chief", { primaryShokuseiId: CR, shokuseiIds: new Set([CR]) }), "proposal.decide", { shokuseiId: PR })).toBe(false);
    expect(can(actor("member", { canCreateProject: true }), "proposal.decide", { shokuseiId: PR })).toBe(false);
  });
  it("見えるのは出した本人と返事をする人だけ（同じ職制のほかのメンバーには見えない）", () => {
    const ref = { shokuseiId: PR, proposedBy: 10 };
    expect(can(actor("member"), "proposal.view", ref)).toBe(true);
    expect(can(actor("member", { id: 11 }), "proposal.view", ref)).toBe(false);
    expect(can(actor("chief", { id: 12 }), "proposal.view", ref)).toBe(true);
    expect(can(actor("lead", { id: 13, primaryShokuseiId: CR, shokuseiIds: new Set([CR]) }), "proposal.view", ref)).toBe(false);
  });
  it("直す・取り下げるは出した本人だけ（職制長でも他人の提案は直せない）", () => {
    expect(can(actor("member"), "proposal.editOwn", { proposedBy: 10 })).toBe(true);
    expect(can(actor("chief", { id: 12 }), "proposal.editOwn", { proposedBy: 10 })).toBe(false);
  });
});

describe("「始める」で作るプロジェクト（projectFromProposal）", () => {
  it("creates the project with owner, creator and member = proposer, status todo, in the proposal's 職制", () => {
    const fields = { name: "新しい LP", icon: null, companyId: 3, brandId: null, kgi: "CVR 2%", budgetHours: "40.0" };
    expect(projectFromProposal({ shokuseiId: PR, proposedBy: 42 }, fields)).toEqual({
      ...fields,
      shokuseiId: PR,
      status: "todo",
      startDate: null,
      endDate: null,
      createdBy: 42,
      ownerMemberId: 42,
      memberIds: [42],
    });
  });
  it("職制長が整えた中身（fields）をそのまま使う", () => {
    expect(projectFromProposal({ shokuseiId: PR, proposedBy: 42 }, { name: "整えた名前" }).name).toBe("整えた名前");
  });
});

describe("状態", () => {
  it("すべての状態に名前があり、返事待ちだけが動かせる・先頭に並ぶ", () => {
    expect(PROPOSAL_STATUSES.map((s) => PROPOSAL_STATUS_LABEL[s])).toEqual(["返事待ち", "始めた", "見送り", "取り下げ"]);
    expect(PROPOSAL_STATUSES.filter(isOpenProposal)).toEqual(["pending"]);
    expect(PROPOSAL_STATUSES.map(proposalRank)).toEqual([0, 1, 1, 2]);
  });
});

describe("返事を知らせる範囲（前の送る日 〜 昨日）", () => {
  it("平日は昨日だけ", () => {
    const w = decisionWindow(D("2026-12-23"), isDay); // 水
    expect([isoDate(w.from), isoDate(w.to)]).toEqual(["2026-12-22", "2026-12-22"]);
  });
  it("月曜は金・土・日の返事をまとめて", () => {
    const w = decisionWindow(D("2026-12-21"), isDay);
    expect([isoDate(w.from), isoDate(w.to)]).toEqual(["2026-12-18", "2026-12-20"]);
  });
  it("年末年始休暇明けは、休み前の最後の送る日から昨日まで", () => {
    // 12/28（月）が年内最後の送る日、12/29〜1/3 休み、1/4（月）
    const w = decisionWindow(D("2027-01-04"), isDay);
    expect([isoDate(w.from), isoDate(w.to)]).toEqual(["2026-12-28", "2027-01-03"]);
  });
  it("送る日ごとの範囲はすき間なく重ならない（どの日の返事もちょうど 1 回届く）", () => {
    const days: Date[] = [];
    for (let d = D("2026-12-14"); d <= D("2027-01-15"); d = addDays(d, 1)) if (isDay(d)) days.push(d);
    for (let d = D("2026-12-14"); d < D("2027-01-14"); d = addDays(d, 1)) {
      expect(days.filter((t) => inDecisionWindow(d, t, isDay)).length).toBe(1);
    }
  });
});

describe("毎朝の通知：提案", () => {
  const mem = (id: number, over: Partial<NotifyMember> = {}): NotifyMember => ({
    id,
    name: `M${id}`,
    slackUserId: `U${id}`,
    role: "member",
    isAdmin: false,
    isOwner: false,
    isBackoffice: false,
    archived: false,
    shokuseiIds: [PR],
    leadMemberId: null,
    ...over,
  });
  // 1 = 提案した人、2 = PR の職制長、3 = PR の上長、4 = CR の上長
  const members = [mem(1), mem(2, { role: "chief" }), mem(3, { role: "lead" }), mem(4, { role: "lead", shokuseiIds: [CR] })];
  const p = (over: Partial<NotifyProposal> = {}): NotifyProposal => ({
    id: 5,
    name: "新しい LP",
    shokuseiId: PR,
    status: "pending",
    proposedBy: 1,
    proposedOn: D("2026-12-14"),
    decidedOn: null,
    declineReason: null,
    projectId: null,
    ...over,
  });
  const url = (path: string) => `https://x${path}`;
  const code = () => "pr";
  const view = (items: ReturnType<typeof proposalInItems>) => items.map((i) => [i.recipientMemberId, i.stage.kind === "overdue" ? `over${i.stage.days}` : i.stage.kind, i.url]);

  it("返事待ちは提案先の職制長・上長に。5 営業日までは見出しなし、過ぎたら期限切れ", () => {
    // 12/14（月）に提案 → 期限 12/21（月）
    expect(view(proposalInItems([p()], members, D("2026-12-21"), isDay, url, code))).toEqual([
      [2, "open", "https://x/db/pr?tab=proposals"],
      [3, "open", "https://x/db/pr?tab=proposals"],
    ]);
    expect(view(proposalInItems([p()], members, D("2026-12-22"), isDay, url, code)).map((x) => x[1])).toEqual(["over1", "over1"]);
  });
  it("does not notify deciders about proposals that are no longer pending", () => {
    for (const status of ["approved", "declined", "withdrawn"] as const) {
      expect(proposalInItems([p({ status })], members, D("2026-12-22"), isDay, url, code)).toEqual([]);
    }
  });
  it("始めた・見送りは、提案した人に返事の日が範囲に入る朝 1 回だけ（見送りは理由付き）", () => {
    const approved = p({ status: "approved", decidedOn: D("2026-12-19"), projectId: 99 });
    const declined = p({ id: 6, status: "declined", decidedOn: D("2026-12-18"), declineReason: "今期は予算がない" });
    const items = proposalOutItems([approved, declined], D("2026-12-21"), isDay, url, code);
    expect(items.map((i) => [i.recipientMemberId, i.line, i.url])).toEqual([
      [1, "始まった：新しい LP", "https://x/p/99"],
      [1, "見送られた：新しい LP（理由：今期は予算がない）", "https://x/db/pr?tab=proposals"],
    ]);
    expect(proposalOutItems([approved, declined], D("2026-12-22"), isDay, url, code)).toEqual([]);
  });
  it("does not tell the proposer about pending or withdrawn proposals", () => {
    expect(proposalOutItems([p({ decidedOn: D("2026-12-20") }), p({ status: "withdrawn", decidedOn: D("2026-12-20") })], D("2026-12-21"), isDay, url, code)).toEqual([]);
  });
});

describe("期日の無い行（open）の並び", () => {
  it("期限切れのすぐ後に見出しなしで並び、今日までの見出しより前に来る", async () => {
    const { buildDigests } = await import("@/lib/notify/digest");
    const m = { id: 1, name: "M1", slackUserId: "U1", role: "member" as const, isAdmin: false, isOwner: false, isBackoffice: false, archived: false, shokuseiIds: [PR], leadMemberId: null };
    const item = (key: string, stage: DueStage) => ({ recipientMemberId: 1, key, line: key, stage, sortKey: key });
    const { digests } = buildDigests(
      [{ provider: { key: "a", title: "A" }, items: [item("today", { kind: "today" }), item("open", { kind: "open" }), item("late", { kind: "overdue", days: 2 })] }],
      [m],
      D("2026-12-21"),
      "u",
    );
    expect(digests[0].sections[0].lines).toEqual([":red_circle: *期限切れ 2日*　late", "• open", "_今日まで_", "• today"]);
  });
});
