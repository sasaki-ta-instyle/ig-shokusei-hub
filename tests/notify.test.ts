/**
 * 毎朝の通知（lib/notify）：まとめ方・並び・重なりの消し方・送る日、7 日前・3 日前・当日と期限切れの段、種類ごとの宛先と送らないもの。
 */
import { describe, expect, it } from "vitest";
import type { ProjectRef } from "@/lib/authz";
import type { WorkRule } from "@/lib/pl/wage";
import { buildDigests, isNotifyDay, slackEscape, type DigestItem, type DigestProvider, type NotifyMember } from "@/lib/notify/digest";
import type { MemberFacts } from "@/lib/notify/expected";
import { notExpectedReason } from "@/lib/notify/expected";
import { goalBlockReason, goalItems, goalsProvider, type GoalPeriodDue } from "@/lib/notify/providers/goals";
import { LOG_LOOKBACK_WEEKS, logBlockReason, logItems, logsProvider, logWeeks } from "@/lib/notify/providers/logs";
import { onoffBlockReason, onoffItems, onoffProvider, type OnoffStep } from "@/lib/notify/providers/onoff";
import { projectItems, projectsProvider, type DueProject } from "@/lib/notify/providers/projects";
import { taskItems, tasksProvider, type DueTask } from "@/lib/notify/providers/tasks";
import { companyTaskItems, companyTasksPath, companyTasksProvider, type DueCompanyTask } from "@/lib/notify/providers/company-tasks";
import { companyLinksProvider } from "@/lib/notify/providers/company-links";
import { ordersInProvider, ordersOutProvider } from "@/lib/notify/providers/orders";
import { proposalsInProvider, proposalsOutProvider } from "@/lib/notify/providers/proposals";
import { directLead, LOG_ESCALATE_BUSINESS_DAYS } from "@/lib/notify/recipients";
import { lastNotifyDayOfWeek, nextNotifyDay, notifyDaysBetween, reminderHorizon, reminderStage, type DueStage } from "@/lib/notify/reminder";
import { PROVIDERS } from "@/lib/notify/registry";
import type { GoalAudience } from "@/lib/goals/audience";
import { addDays, isoDate, parseDate } from "@/lib/onoff/dates";

const D = (s: string) => parseDate(s)!;
const today = D("2026-12-21"); // 月曜
const url = (id: number) => `https://x/p/${id}`;

const mem = (id: number, over: Partial<NotifyMember> = {}): NotifyMember => ({
  id,
  name: `M${id}`,
  slackUserId: `U${id}`,
  role: "member",
  isAdmin: false,
  isOwner: false,
  isBackoffice: false,
  archived: false,
  shokuseiIds: [1],
  leadMemberId: null,
  ...over,
});
const ref = (over: Partial<ProjectRef> = {}): ProjectRef => ({ shokuseiId: 1, isPrivate: false, memberIds: [], taskAssigneeIds: [], orderReceiverShokuseiIds: [], ...over });
const sec = (provider: Pick<DigestProvider, "key" | "title" | "blockReason">, items: DigestItem[]) => ({ provider, items });

const RULES: WorkRule[] = [{ effectiveOn: "2026-04-01", startTime: "10:00", endTime: "18:00", breakMinutes: 60, fixedOvertimeHours: 11, overtimePremium: 1.25, summerLeaveDays: 3, yearEndFrom: "12-29", yearEndTo: "01-03" }];
const isDay = (d: Date) => isNotifyDay(d, RULES);
const OVER = (days: number): DueStage => ({ kind: "overdue", days });
const TODAY: DueStage = { kind: "today" };

describe("送る日", () => {
  it("土日・祝日は送らない（平日だけ）", () => {
    expect(isNotifyDay(D("2026-12-21"), RULES)).toBe(true);
    expect(isNotifyDay(D("2026-12-19"), RULES)).toBe(false); // 土
    expect(isNotifyDay(D("2026-12-20"), RULES)).toBe(false); // 日
    expect(isNotifyDay(D("2027-01-01"), RULES)).toBe(false); // 元日
    expect(isNotifyDay(D("2027-01-11"), RULES)).toBe(false); // 成人の日
  });

  it("does not notify on weekday year-end holidays from the work rule", () => {
    expect(isNotifyDay(D("2026-12-28"), RULES)).toBe(true); // 月・休暇の前
    expect(isNotifyDay(D("2026-12-29"), RULES)).toBe(false); // 火
    expect(isNotifyDay(D("2026-12-30"), RULES)).toBe(false);
    expect(isNotifyDay(D("2027-01-04"), RULES)).toBe(true); // 月・休暇明け
    expect(isNotifyDay(D("2026-12-29"), [])).toBe(true); // 勤務ルールが無ければ土日・祝日だけ
  });
});

describe("registry", () => {
  it("種類の key は重ならない。節はプロジェクト → タスク → 会社DB の担当 → 会社DB の反映を止めた → 頼まれた依頼 → 頼んだ依頼 → 返事待ちの提案 → 提案の返事 → 入退社 → ログ → 目標シートの順", () => {
    expect(PROVIDERS.map((p) => p.key)).toEqual(["projects", "tasks", "company_tasks", "company_links", "orders_in", "orders_out", "proposals_in", "proposals_out", "onoff", "logs", "goals"]);
    expect(PROVIDERS).toEqual([
      projectsProvider,
      tasksProvider,
      companyTasksProvider,
      companyLinksProvider,
      ordersInProvider,
      ordersOutProvider,
      proposalsInProvider,
      proposalsOutProvider,
      onoffProvider,
      logsProvider,
      goalsProvider,
    ]);
  });
});

describe("buildDigests", () => {
  const A = { key: "a", title: "A の節" };
  const B = { key: "b", title: "B の節" };
  const it_ = (to: number, key: string, overdue: boolean, sortKey: string, line = key): DigestItem => ({ recipientMemberId: to, key, line, stage: overdue ? OVER(1) : TODAY, sortKey });

  it("1 人 1 通。節は渡した順、節の中は期限切れが先で sortKey 順。人は members の順", () => {
    const members = [mem(2), mem(1)];
    const { digests } = buildDigests(
      [sec(A, [it_(1, "a1", false, "1"), it_(1, "a2", true, "9"), it_(2, "a3", false, "1")]), sec(B, [it_(1, "b1", true, "5"), it_(1, "b0", true, "3")])],
      members,
      today,
      "https://x/",
    );
    expect(digests.map((d) => d.name)).toEqual(["M2", "M1"]);
    const m1 = digests[1];
    expect(m1.sections.map((s) => s.key)).toEqual(["a", "b"]);
    expect(m1.sections[0].lines).toEqual([":red_circle: *期限切れ 1日*　a2", "_今日まで_", "• a1"]);
    expect(m1.sections[1].lines).toEqual([":red_circle: *期限切れ 1日*　b0", ":red_circle: *期限切れ 1日*　b1"]);
    expect(m1.sections.map((s) => [s.count, s.overdue])).toEqual([
      [2, 1],
      [2, 2],
    ]);
    expect(m1.text).toBe("12/21（月）の確認：4件（うち期限切れ 3件）");
    expect(JSON.stringify(m1.blocks)).toContain("https://x/");
  });

  it("同じものに 2 つの理由で当たっても 1 行だけ（dedup）", () => {
    const { digests } = buildDigests([sec(A, [it_(1, "p:1", true, "1"), it_(1, "p:1", true, "1"), it_(1, "p:2", true, "2")])], [mem(1)], today, "u");
    expect(digests[0].sections[0].count).toBe(2);
  });

  it("段は 期限切れ（多い日数が先）→ 今日まで → 3日後 → 7日後。期限切れは赤丸と日数、ほかは見出しの下に並べる", () => {
    const at = (key: string, stage: DueStage, sortKey: string): DigestItem => ({ recipientMemberId: 1, key, line: key, stage, sortKey });
    const { digests } = buildDigests(
      [sec(A, [at("w7", { kind: "before", days: 7 }, "2026-12-28"), at("w3", { kind: "before", days: 3 }, "2026-12-24"), at("t", TODAY, "2026-12-21"), at("o1", OVER(1), "2026-12-20"), at("o4", OVER(4), "2026-12-17")])],
      [mem(1)],
      today,
      "u",
    );
    expect(digests[0].sections[0].lines).toEqual([":red_circle: *期限切れ 4日*　o4", ":red_circle: *期限切れ 1日*　o1", "_今日まで_", "• t", "_3日後_", "• w3", "_7日後_", "• w7"]);
    expect(digests[0].text).toBe("12/21（月）の確認：5件（うち期限切れ 2件）");
    expect(JSON.stringify(digests[0].blocks)).toContain("（5件・うち期限切れ 2件）");
    // 閉じの * の後ろに全角の「（」が続くと Slack が太字にしないので、半角スペースを挟む
    expect(JSON.stringify(digests[0].blocks)).toMatch(/\* （5件・うち期限切れ 2件）/);
  });

  it("期限切れが無ければ見出しの件数に期限切れを出さない", () => {
    const { digests } = buildDigests([sec(A, [it_(1, "a1", false, "1")])], [mem(1)], today, "u");
    expect(digests[0].text).toBe("12/21（月）の確認：1件");
  });

  it("行の無い人には作らない。アーカイブ済みの人には送らず skipped に出す", () => {
    const { digests, skipped } = buildDigests([sec(A, [it_(1, "a1", true, "1"), it_(1, "a2", true, "2")])], [mem(1, { archived: true }), mem(2)], today, "u");
    expect(digests).toEqual([]);
    expect(skipped).toEqual([{ memberId: 1, name: "M1", reason: "アーカイブ済み" }]);
  });

  it("種類を受け取れない人にはその節だけ送らない（ほかの節は送る）", () => {
    const gated = { ...B, blockReason: (m: NotifyMember) => (m.isBackoffice ? null : "印なし") };
    const { digests, skipped } = buildDigests([sec(A, [it_(1, "a1", true, "1")]), sec(gated, [it_(1, "b1", true, "1")])], [mem(1)], today, "u");
    expect(digests[0].sections.map((s) => s.key)).toEqual(["a"]);
    expect(skipped).toEqual([{ memberId: 1, name: "M1", reason: "B の節：印なし" }]);
  });

  it("見られない行は送らず、名前を出さずに数だけ skipped に出す", () => {
    const secret: DigestItem = { ...it_(1, "p:9", true, "1", "ひみつ案件"), visibleTo: () => false };
    const { digests, skipped } = buildDigests([sec(A, [secret])], [mem(1)], today, "u");
    expect(digests).toEqual([]);
    expect(skipped).toEqual([{ memberId: 1, name: "M1", reason: "A の節：見られないもの 1件は送らない" }]);
    expect(JSON.stringify(skipped)).not.toContain("ひみつ");
  });

  it("Slack の記号（& < >）は逃がし、URL は行のリンクにする", () => {
    expect(slackEscape("a<b>&c")).toBe("a&lt;b&gt;&amp;c");
    const { digests } = buildDigests([sec(A, [{ ...it_(1, "x", false, "1", "<!channel> & co"), url: "https://x/p/1" }])], [mem(1)], today, "u");
    expect(digests[0].sections[0].lines).toEqual(["_今日まで_", "• <https://x/p/1|&lt;!channel&gt; &amp; co>"]);
  });

  it("30 行を超えたら残りは件数だけ", () => {
    const many = Array.from({ length: 35 }, (_, i) => it_(1, `k${i}`, false, String(i).padStart(3, "0")));
    const { digests } = buildDigests([sec(A, many)], [mem(1)], today, "u");
    expect(JSON.stringify(digests[0].blocks)).toContain("…ほか 5件");
  });
});

describe("入退社の手順", () => {
  const step = (id: number, due: string, assigneeId: number | null, teamId = 1): OnoffStep => ({ id, caseId: 100 + id, title: `手順${id}`, dueDate: D(due), assigneeId, teamId, caseKind: "JOIN", caseName: "山田" });
  const teams = [
    { teamId: 1, memberId: 1 },
    { teamId: 1, memberId: 2 },
    { teamId: 2, memberId: 3 },
  ];

  it("担当者に送る。担当者未定はその担当区分の全員に。リンクは案件のページ", () => {
    const items = onoffItems([step(1, "2026-12-18", 3), step(2, "2026-12-21", null, 1)], teams, today, isDay, (id) => `u/${id}`);
    expect(items.map((i) => [i.recipientMemberId, i.key, i.stage])).toEqual([
      [3, "step:1", OVER(3)],
      [1, "step:2", TODAY],
      [2, "step:2", TODAY],
    ]);
    expect(items[0].url).toBe("u/101");
    expect(items[0].line).toBe("12/18（金）　手順1（入社・山田）");
  });

  it("期限切れ・今日・3 日前・7 日前に載せる。それ以外の日（明日・2 日後・8 日後）は載せない", () => {
    const items = onoffItems(
      [step(1, "2026-12-20", 1), step(2, "2026-12-21", 1), step(3, "2026-12-22", 1), step(4, "2026-12-23", 1), step(5, "2026-12-24", 1), step(6, "2026-12-28", 1), step(7, "2026-12-29", 1)],
      teams,
      today,
      isDay,
      (id) => `u/${id}`,
    );
    expect(items.map((i) => [i.key, i.stage])).toEqual([
      ["step:1", OVER(1)],
      ["step:2", TODAY],
      ["step:5", { kind: "before", days: 3 }],
      ["step:6", { kind: "before", days: 7 }],
    ]);
  });

  it("does not add a lead or any other recipient to overdue onoff steps (backoffice flag only)", () => {
    const members = [mem(1, { isBackoffice: true, leadMemberId: 9 }), mem(9, { role: "chief", isAdmin: true })];
    const items = onoffItems([step(1, "2026-12-01", 1)], teams, today, isDay, (id) => `u/${id}`);
    expect(items.map((i) => i.recipientMemberId)).toEqual([1]);
    const { digests } = buildDigests([sec(onoffProvider, items)], members, today, "u");
    expect(digests.map((d) => d.memberId)).toEqual([1]);
  });

  it("受け取るのは労務・総務の印のある人だけ。オーナーには送らない", () => {
    expect(onoffBlockReason({ isBackoffice: true, isOwner: false })).toBeNull();
    expect(onoffBlockReason({ isBackoffice: false, isOwner: false })).toMatch(/労務・総務の印なし/);
    expect(onoffBlockReason({ isBackoffice: true, isOwner: true })).toMatch(/オーナー/);
  });

  it("does not send onoff lines to an admin without the backoffice flag", () => {
    const admin = mem(1, { role: "chief", isAdmin: true, isBackoffice: false });
    const adminWithFlag = mem(2, { role: "chief", isAdmin: true, isBackoffice: true });
    const plain = mem(3);
    const items = onoffItems([step(1, "2026-12-18", null, 1), step(2, "2026-12-18", null, 2)], teams, today, isDay, (id) => `u/${id}`);
    const { digests, skipped } = buildDigests([sec(onoffProvider, items)], [admin, adminWithFlag, plain], today, "u");
    expect(digests.map((d) => d.name)).toEqual(["M2"]);
    expect(skipped.map((s) => s.name).sort()).toEqual(["M1", "M3"]);
    expect(skipped.every((s) => s.reason.includes("労務・総務の印なし"))).toBe(true);
  });
});

describe("プロジェクトの終了日", () => {
  const members = [
    mem(1, { role: "chief", shokuseiIds: [1] }),
    mem(2, { role: "lead", shokuseiIds: [2, 1] }), // 兼務で職制 1
    mem(3, { role: "member", shokuseiIds: [1] }),
    mem(4, { role: "chief", shokuseiIds: [2] }),
    mem(5, { role: "member", shokuseiIds: [2] }),
  ];
  const proj = (over: Partial<DueProject> = {}): DueProject => ({ id: 7, name: "案件A", shokuseiId: 1, status: "progress", archived: false, endDate: D("2026-12-18"), ownerMemberId: 3, ref: ref({ memberIds: [3] }), ...over });
  const run = (ps: DueProject[]) => buildDigests([sec(projectsProvider, projectItems(ps, members, today, isDay, url))], members, today, "u");

  it("期限切れは主と、その職制の職制長・上長に送る（ほかの職制の人・ただのメンバーには送らない）", () => {
    const { digests } = run([proj()]);
    expect(digests.map((d) => d.memberId)).toEqual([1, 2, 3]);
    expect(digests[0].sections[0].lines[0]).toBe(":red_circle: *期限切れ 3日*　<https://x/p/7|12/18（金）　プロジェクト「案件A」>");
  });

  it("does not send pre-due reminders (7 / 3 days, today) to the shokusei chief and lead, only to the owner", () => {
    for (const endDate of ["2026-12-21", "2026-12-24", "2026-12-28"]) {
      const { digests } = run([proj({ endDate: D(endDate) })]);
      expect(digests.map((d) => d.memberId)).toEqual([3]);
    }
    expect(run([proj({ endDate: D("2026-12-24") })]).digests[0].sections[0].lines).toEqual(["_3日後_", "• <https://x/p/7|12/24（木）　プロジェクト「案件A」>"]);
  });

  it("主が職制長でも 1 行だけ", () => {
    const { digests } = run([proj({ ownerMemberId: 1 })]);
    expect(digests.find((d) => d.memberId === 1)!.sections[0].lines).toHaveLength(1);
  });

  it("終了日が 7 日前・3 日前・当日に当たらない未来のものは送らない", () => {
    expect(run([proj({ endDate: D("2026-12-22") }), proj({ id: 8, endDate: D("2026-12-25") }), proj({ id: 9, endDate: D("2026-12-29") })]).digests).toEqual([]);
  });

  it("アーカイブ（ステータス・アーカイブ済み）は送らない。完了のステータスは無いので、それ以外のステータスはどれも送る", () => {
    expect(run([proj({ status: "archived" }), proj({ id: 8, archived: true })]).digests).toEqual([]);
    for (const status of ["todo", "waiting", "progress", "ok", "caution", "danger"] as const) expect(run([proj({ status })]).digests).toHaveLength(3);
  });

  it("非公開は見られる人にだけ。アサインされていない主（メンバー）には名前を出さない", () => {
    const { digests, skipped } = run([proj({ ownerMemberId: 5, ref: ref({ isPrivate: true, shokuseiId: 1, memberIds: [] }) })]);
    expect(digests.map((d) => d.memberId)).toEqual([1, 2]);
    expect(skipped).toEqual([{ memberId: 5, name: "M5", reason: "プロジェクトの終了日：見られないもの 1件は送らない" }]);
    expect(JSON.stringify(skipped)).not.toContain("案件A");
  });

  it("非公開でもアサインされた主には送る", () => {
    const { digests } = run([proj({ ownerMemberId: 5, ref: ref({ isPrivate: true, memberIds: [5] }) })]);
    expect(digests.map((d) => d.memberId)).toEqual([1, 2, 5]);
  });
});

describe("タスクの期日", () => {
  const members = [mem(1, { role: "chief", shokuseiIds: [1] }), mem(3), mem(5, { shokuseiIds: [2] })];
  const task = (over: Partial<DueTask> = {}): DueTask => ({
    id: 11,
    title: "原稿",
    status: "doing",
    dueDate: D("2026-12-18"),
    assigneeMemberId: 5,
    projectId: 7,
    projectName: "案件A",
    projectOwnerId: 3,
    projectStatus: "progress",
    projectArchived: false,
    ref: ref({ memberIds: [3], taskAssigneeIds: [5] }),
    ...over,
  });
  const run = (ts: DueTask[], ms: NotifyMember[] = members) => buildDigests([sec(tasksProvider, taskItems(ts, ms, today, isDay, url))], ms, today, "u");

  it("期限切れは担当者（ほかの職制の人でも）と、そのプロジェクトの主に送る。職制長には送らない。主への行には担当者を添える", () => {
    const { digests } = run([task()]);
    expect(digests.map((d) => d.memberId)).toEqual([3, 5]);
    expect(digests[0].sections[0].lines[0]).toBe(":red_circle: *期限切れ 3日*　<https://x/p/7|12/18（金）　タスク「原稿」（プロジェクト：案件A）　担当：M5>");
    expect(digests[1].sections[0].lines[0]).toBe(":red_circle: *期限切れ 3日*　<https://x/p/7|12/18（金）　タスク「原稿」（プロジェクト：案件A）>");
  });

  it("does not send pre-due task reminders to the project owner or the lead, only to the assignee", () => {
    const ms = [mem(1, { role: "chief", shokuseiIds: [1] }), mem(3), mem(5, { shokuseiIds: [2], leadMemberId: 1 })];
    for (const dueDate of ["2026-12-21", "2026-12-24", "2026-12-28"]) {
      expect(run([task({ dueDate: D(dueDate) })], ms).digests.map((d) => d.memberId)).toEqual([5]);
    }
    expect(run([task({ dueDate: D("2026-12-21"), assigneeMemberId: null })], ms).digests).toEqual([]);
  });

  it("期限切れは担当者の直属の上長にも送る（見られるときだけ。アーカイブ済みの上長には送らない）", () => {
    const lead = mem(8, { role: "lead", shokuseiIds: [1] });
    const assignee = mem(5, { shokuseiIds: [2], leadMemberId: 8 });
    const ms = [mem(1, { role: "chief", shokuseiIds: [1] }), mem(3), assignee, lead];
    const pub = run([task()], ms);
    expect(pub.digests.map((d) => d.memberId)).toEqual([3, 5, 8]);
    expect(pub.digests[2].sections[0].lines[0]).toContain("担当：M5");
    // 非公開でメンバーでない上長には名前を出さない
    const priv = run([task({ ref: ref({ isPrivate: true, memberIds: [3], taskAssigneeIds: [5], shokuseiId: 9 }) })], ms);
    expect(priv.digests.map((d) => d.memberId)).toEqual([3, 5]);
    expect(priv.skipped).toEqual([{ memberId: 8, name: "M8", reason: "タスクの期日：見られないもの 1件は送らない" }]);
    // アーカイブ済みの上長は宛先に入れない（skipped にも出さない）
    const gone = run([task()], [mem(1, { role: "chief", shokuseiIds: [1] }), mem(3), assignee, mem(8, { archived: true })]);
    expect(gone.digests.map((d) => d.memberId)).toEqual([3, 5]);
    expect(gone.skipped).toEqual([]);
  });

  it("担当者が主なら 1 行だけ", () => {
    const { digests } = run([task({ assigneeMemberId: 3 })]);
    expect(digests.map((d) => [d.memberId, d.sections[0].count])).toEqual([[3, 1]]);
  });

  it("完了・中止、アーカイブしたプロジェクト、段に当たらない期日のものは送らない", () => {
    expect(run([task({ status: "done" }), task({ id: 12, status: "canceled" }), task({ id: 13, projectStatus: "archived" }), task({ id: 14, projectArchived: true }), task({ id: 15, dueDate: D("2026-12-22") })]).digests).toEqual([]);
  });

  it("非公開のプロジェクトのタスクは、見られない主には送らない（名前を出さない）", () => {
    const { digests, skipped } = run([task({ ref: ref({ isPrivate: true, memberIds: [], taskAssigneeIds: [5] }) })]);
    expect(digests.map((d) => d.memberId)).toEqual([5]);
    expect(skipped.map((s) => [s.memberId, s.reason])).toEqual([[3, "タスクの期日：見られないもの 1件は送らない"]]);
  });
});

describe("会社DB の担当", () => {
  const members = [mem(1, { role: "chief", shokuseiIds: [1] }), mem(3), mem(5, { shokuseiIds: [2], leadMemberId: 1 })];
  const ctask = (over: Partial<DueCompanyTask> = {}): DueCompanyTask => ({
    id: 21,
    companyId: 2,
    companyName: "メビウス製薬",
    syncOk: true,
    taskNo: "T001",
    title: "LP の原稿",
    status: "進行中",
    inArchiveTab: false,
    dueDate: D("2026-12-18"),
    assigneeMemberId: 5,
    pjId: "PJ001",
    projectName: "ブランドサイト",
    ...over,
  });
  const curl = (id: number) => `https://x${companyTasksPath(id)}`;
  const run = (ts: DueCompanyTask[], ms: NotifyMember[] = members) => buildDigests([sec(companyTasksProvider, companyTaskItems(ts, today, isDay, curl))], ms, today, "u");

  it("期限切れは担当だけに送る（直属の上長・職制長には足さない）。行はタスク名・会社名・プロジェクト名・期日で、会社DB のタスクタブを担当＝自分で開く", () => {
    const { digests } = run([ctask()]);
    expect(digests.map((d) => d.memberId)).toEqual([5]);
    expect(digests[0].sections[0].title).toBe("会社DB の担当");
    expect(digests[0].sections[0].lines).toEqual([":red_circle: *期限切れ 3日*　<https://x/company/2?tab=tasks&amp;assignee=me|12/18（金）　タスク「LP の原稿」（会社：メビウス製薬・プロジェクト：ブランドサイト）>"]);
  });

  it("期日の前は 当日・3 日前・7 日前に担当へ（タスクの期日と同じ段）。段に当たらない日・来週以降・期日なしは載せない", () => {
    const { digests } = run([
      ctask({ id: 1, dueDate: D("2026-12-21") }),
      ctask({ id: 2, dueDate: D("2026-12-24") }),
      ctask({ id: 3, dueDate: D("2026-12-28") }),
      ctask({ id: 4, dueDate: D("2026-12-22") }),
      ctask({ id: 5, dueDate: D("2027-01-05") }),
      ctask({ id: 6, dueDate: null }),
    ]);
    expect(digests.map((d) => d.memberId)).toEqual([5]);
    const lines = digests[0].sections[0].lines;
    expect(lines.filter((l) => l.startsWith("_"))).toEqual(["_今日まで_", "_3日後_", "_7日後_"]);
    expect(digests[0].sections[0].count).toBe(3);
    expect(lines.join("\n")).not.toMatch(/12\/22|1\/5/);
  });

  it("プロジェクト一覧に無ければ PJ ID、PJ も無ければ会社名だけを添える", () => {
    const lineOf = (over: Partial<DueCompanyTask>) => run([ctask(over)]).digests[0].sections[0].lines[0];
    expect(lineOf({ projectName: null })).toContain("タスク「LP の原稿」（会社：メビウス製薬・プロジェクト：PJ001）");
    expect(lineOf({ projectName: null, pjId: null })).toContain("タスク「LP の原稿」（会社：メビウス製薬）");
  });

  it("does not notify closed tasks: 完了・停止 statuses and rows on the 完了・停止 tab", () => {
    expect(run([ctask({ status: "完了" }), ctask({ id: 22, status: "停止" }), ctask({ id: 23, status: "進行中", inArchiveTab: true })]).digests).toEqual([]);
  });

  it("does not notify collaborators or the project owner: only a matched assignee receives it", () => {
    expect(run([ctask({ assigneeMemberId: null })]).digests).toEqual([]);
  });

  it("does not remind from a stale copy when the company's last sheet sync failed", () => {
    expect(run([ctask({ syncOk: false }), ctask({ id: 22, companyId: 3, companyName: "別会社" })]).digests[0].sections[0].lines.map((l) => l.includes("別会社"))).toEqual([true]);
    expect(run([ctask({ syncOk: false })]).digests).toEqual([]);
  });

  it("在籍していない（アーカイブ済み）担当には送らない", () => {
    const { digests, skipped } = run([ctask()], [mem(1), mem(3), mem(5, { archived: true })]);
    expect(digests).toEqual([]);
    expect(skipped).toEqual([{ memberId: 5, name: "M5", reason: "アーカイブ済み" }]);
  });

  it("担当のいない人・タスクの無い人には節が出ない（ほかの種類の行だけの人に空の節を足さない）", () => {
    const other = { key: "tasks", title: "タスクの期日" };
    const items: DigestItem[] = [{ recipientMemberId: 3, key: "task:1", line: "x", stage: OVER(1), sortKey: "a" }];
    const { digests } = buildDigests([sec(other, items), sec(companyTasksProvider, companyTaskItems([ctask()], today, isDay, curl))], members, today, "u");
    expect(digests.map((d) => [d.memberId, d.sections.map((s) => s.key)])).toEqual([
      [3, ["tasks"]],
      [5, ["company_tasks"]],
    ]);
  });
});

describe("いつ載せるか（7 日前・3 日前・当日・期限切れ）", () => {
  const st = (due: string, on: string) => reminderStage(D(due), D(on), isDay);

  it("平日：当日は「今日まで」、3 日前・7 日前はその日に。過ぎたら暦の日数で期限切れ", () => {
    expect(st("2026-12-21", "2026-12-21")).toEqual(TODAY);
    expect(st("2026-12-24", "2026-12-21")).toEqual({ kind: "before", days: 3 });
    expect(st("2026-12-28", "2026-12-21")).toEqual({ kind: "before", days: 7 });
    expect(st("2026-12-22", "2026-12-21")).toBeNull();
    expect(st("2026-12-25", "2026-12-21")).toBeNull();
    expect(st("2026-12-18", "2026-12-21")).toEqual(OVER(3)); // 金曜の期日は月曜に 3 日
  });

  it("7 日前・3 日前・当日が土日に当たれば、その前の金曜に載せる（飛ばさない・遅らせない）", () => {
    expect(st("2026-12-26", "2026-12-18")).toEqual({ kind: "before", days: 7 }); // 7 日前 = 12/19（土）
    expect(st("2026-12-27", "2026-12-18")).toEqual({ kind: "before", days: 7 }); // 7 日前 = 12/20（日）
    expect(st("2026-12-22", "2026-12-18")).toEqual({ kind: "before", days: 3 }); // 3 日前 = 12/19（土）
    expect(st("2026-12-19", "2026-12-18")).toEqual(TODAY); // 期日が土曜 → 金曜に「今日まで」
    expect(st("2026-12-20", "2026-12-18")).toEqual(TODAY);
    // 月曜にはもう載せない（同じ段を 2 回出さない）
    expect(st("2026-12-26", "2026-12-21")).toBeNull();
    expect(st("2026-12-22", "2026-12-21")).toBeNull();
    expect(st("2026-12-19", "2026-12-21")).toEqual(OVER(2));
  });

  it("祝日：7 日前が成人の日（1/11）なら、その前の送る日（1/8 金）に載せる", () => {
    expect(st("2027-01-18", "2027-01-08")).toEqual({ kind: "before", days: 7 });
    expect(st("2027-01-18", "2027-01-12")).toBeNull();
  });

  it("年末年始：休暇の前の 12/28 が 12/28〜1/3 の分を受け持つ。2 段に当たれば近い方だけ", () => {
    expect(nextNotifyDay(D("2026-12-28"), isDay)).toEqual(D("2027-01-04"));
    expect(st("2026-12-31", "2026-12-28")).toEqual(TODAY);
    expect(st("2027-01-03", "2026-12-28")).toEqual(TODAY);
    expect(st("2027-01-05", "2026-12-28")).toEqual({ kind: "before", days: 3 }); // 3 日前 1/2 と 7 日前 12/29 の両方 → 3 日前
    expect(st("2027-01-08", "2026-12-28")).toEqual({ kind: "before", days: 7 }); // 7 日前 = 1/1
    expect(st("2027-01-11", "2026-12-28")).toBeNull();
    expect(st("2027-01-11", "2027-01-04")).toEqual({ kind: "before", days: 7 });
    expect(st("2026-12-31", "2027-01-04")).toEqual(OVER(4));
    expect(nextNotifyDay(D("2026-12-28"), () => true)).toEqual(D("2026-12-29")); // 勤務ルールなしなら翌日
  });

  it("どの期日でも：当日の段はちょうど 1 回、3 日前・7 日前は多くて 1 回で、その日より遅れない。過ぎたら送る日ごとに毎回", () => {
    const days: Date[] = [];
    for (let d = D("2026-11-01"); d <= D("2027-03-31"); d = addDays(d, 1)) days.push(d);
    const notifyDays = days.filter(isDay);
    for (let due = D("2026-12-01"); due <= D("2027-02-28"); due = addDays(due, 1)) {
      const hits = notifyDays.map((t) => ({ t, s: reminderStage(due, t, isDay) })).filter((h) => h.s !== null);
      const todays = hits.filter((h) => h.s!.kind === "today");
      expect(todays, isoDate(due)).toHaveLength(1);
      expect(todays[0].t <= due).toBe(true);
      for (const n of [3, 7] as const) {
        const b = hits.filter((h) => h.s!.kind === "before" && h.s!.days === n);
        expect(b.length, `${isoDate(due)} ${n}`).toBeLessThanOrEqual(1);
        if (b[0]) expect(b[0].t <= addDays(due, -n)).toBe(true);
      }
      const overdue = hits.filter((h) => h.s!.kind === "overdue");
      expect(overdue.length).toBe(notifyDays.filter((t) => t > due).length);
      // 段は 7 → 3 → 今日 → 期限切れ の順にしか進まない
      const order = hits.map((h) => (h.s!.kind === "before" ? h.s!.days : h.s!.kind === "today" ? 0 : -1));
      expect([...order].sort((a, b) => b - a)).toEqual(order);
    }
  });

  it("DB の絞り込みの上限は 次の送る日 + 7 日。営業日の数え方・週の締めの日", () => {
    expect(reminderHorizon(D("2026-12-18"), isDay)).toEqual(D("2026-12-28"));
    expect(notifyDaysBetween(D("2026-12-18"), D("2026-12-23"), isDay)).toBe(3); // 月火水
    expect(notifyDaysBetween(D("2026-12-25"), D("2027-01-05"), isDay)).toBe(3); // 12/28・1/4・1/5
    expect(lastNotifyDayOfWeek(D("2026-12-14"), isDay)).toEqual(D("2026-12-18"));
    expect(lastNotifyDayOfWeek(D("2026-12-28"), isDay)).toEqual(D("2026-12-28")); // 12/29〜は年末年始休暇
    expect(lastNotifyDayOfWeek(D("2027-01-04"), isDay)).toEqual(D("2027-01-08"));
    expect(lastNotifyDayOfWeek(D("2026-12-28"), (d) => isDay(d) && isoDate(d) !== "2026-12-28")).toBeNull();
  });
});

describe("直属の上長", () => {
  it("いない・アーカイブ済み・自分自身なら足さない", () => {
    const ms = [mem(1, { leadMemberId: 2 }), mem(2), mem(3, { leadMemberId: 4 }), mem(4, { archived: true }), mem(5, { leadMemberId: 5 }), mem(6)];
    expect([1, 3, 5, 6, 99].map((id) => directLead(ms, id))).toEqual([2, null, null, null, null]);
  });
});

const facts = (over: Partial<MemberFacts> = {}): MemberFacts => ({ hireDate: "2025-04-01", person: { status: "ACTIVE", leaveDate: null }, grades: [], employment: [], ...over });

describe("書くことになっている人（ログ・目標シート）", () => {
  const ok = (m: NotifyMember, f: MemberFacts | undefined) => notExpectedReason(m, f, "2026-12-14", "2026-12-18");

  it("在籍・入社済み・社員でグレード I でない人だけ。分からない人は外す", () => {
    expect(ok(mem(1), facts())).toBeNull();
    expect(ok(mem(1, { archived: true }), facts())).toBe("アーカイブ済み");
    expect(ok(mem(1, { isOwner: true }), facts())).toBe("オーナー");
    expect(ok(mem(1, { shokuseiIds: [] }), facts())).toBe("職制なし");
    expect(ok(mem(1), undefined)).toBe("記録なし");
    expect(ok(mem(1), facts({ hireDate: null }))).toBe("入社日が未登録");
    expect(ok(mem(1), facts({ hireDate: "2026-12-15" }))).toBe("入社前");
    expect(ok(mem(1), facts({ hireDate: "2026-12-14" }))).toBeNull();
    expect(ok(mem(1), facts({ person: null }))).toBe("社員の台帳にひも付いていない");
    expect(ok(mem(1), facts({ person: { status: "LEFT", leaveDate: null } }))).toBe("退職");
    expect(ok(mem(1), facts({ person: { status: "ACTIVE", leaveDate: "2026-12-17" } }))).toBe("退職日のあと");
    expect(ok(mem(1), facts({ person: { status: "ACTIVE", leaveDate: "2026-12-18" } }))).toBeNull();
    expect(ok(mem(1), facts({ grades: [{ effectiveOn: "2020-01-01", grade: "I" }] }))).toBe("グレード I か社員以外");
    expect(ok(mem(1), facts({ employment: [{ effectiveOn: "2026-12-01", category: "non_employee" }] }))).toBe("グレード I か社員以外");
    expect(ok(mem(1), facts({ employment: [{ effectiveOn: "2026-12-15", category: "non_employee" }] }))).toBeNull(); // 週の月曜で見る
  });
});

describe("やったことログの未入力", () => {
  const lead = mem(9, { role: "lead" });
  const members = [mem(1, { leadMemberId: 9 }), mem(2, { leadMemberId: 9 }), lead];
  const F = new Map(members.map((m) => [m.id, facts()]));
  const run = (on: string, filled: string[] = [], ms: NotifyMember[] = members, f: Map<number, MemberFacts> = F) =>
    logItems(ms, f, new Set(filled), D(on), isDay, (w) => `log/${w}`);
  const view = (items: DigestItem[]) => items.map((i) => [i.recipientMemberId, i.key, i.stage.kind === "overdue" ? `over${i.stage.days}` : i.stage.kind]);

  it("今週と前の 4 週。締めの日（週の最後の送る日）を過ぎた週の 0 行を期限切れで出す。今週はまだ締めていない", () => {
    expect(logWeeks(D("2026-12-21")).map(isoDate)).toEqual(["2026-11-23", "2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21"]);
    expect(LOG_LOOKBACK_WEEKS).toBe(4);
    const items = run("2026-12-21", ["1#2026-11-23", "1#2026-11-30", "1#2026-12-07", "2#2026-11-23", "2#2026-11-30", "2#2026-12-07", "2#2026-12-14", "9#2026-11-23", "9#2026-11-30", "9#2026-12-07", "9#2026-12-14"]);
    expect(view(items)).toEqual([[1, "log:1:2026-12-14", "over3"]]);
    expect(items[0].line).toBe("12/14（月）〜12/20（日）の週");
    expect(items[0].url).toBe("log/2026-12-14");
  });

  it("締めの日（金曜）に 0 行なら「今日まで」。1 行でもあれば出さない", () => {
    const filledPast = ["2026-11-16", "2026-11-23", "2026-11-30", "2026-12-07", "2026-12-14"].flatMap((w) => [`1#${w}`, `2#${w}`, `9#${w}`]);
    expect(view(run("2026-12-18", filledPast.filter((k) => !k.endsWith("12-14")).concat(["2#2026-12-14", "9#2026-12-14"])))).toEqual([[1, "log:1:2026-12-14", "today"]]);
    expect(run("2026-12-18", filledPast)).toEqual([]);
  });

  it(`does not send missing logs to the lead until ${LOG_ESCALATE_BUSINESS_DAYS} business days overdue, then marks them for the lead too`, () => {
    const filled = ["2026-11-23", "2026-11-30", "2026-12-07"].flatMap((w) => [`1#${w}`, `2#${w}`, `9#${w}`]).concat(["2#2026-12-14", "9#2026-12-14"]);
    expect(view(run("2026-12-22", filled))).toEqual([[1, "log:1:2026-12-14", "over4"]]); // 月火 = 2 営業日
    const wed = run("2026-12-23", filled); // 月火水 = 3 営業日
    expect(view(wed)).toEqual([
      [1, "log:1:2026-12-14", "over5"],
      [9, "log:1:2026-12-14", "over5"],
    ]);
    expect(wed[1].line).toBe("M1　12/14（月）〜12/20（日）の週");
    expect(wed[1].url).toBeUndefined();
    // 上長がアーカイブ済みなら本人だけ
    expect(view(run("2026-12-23", filled, [mem(1, { leadMemberId: 9 }), mem(2), mem(9, { role: "lead", archived: true })]))).toEqual([[1, "log:1:2026-12-14", "over5"]]);
  });

  it("年末年始：休暇の前の週は 12/28（月）が締め。休暇明けの 1/4 は 1 営業日", () => {
    const one = [mem(1)];
    const f = new Map([[1, facts()]]);
    const filled = ["2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21"].map((w) => `1#${w}`);
    expect(view(run("2026-12-28", filled, one, f))).toEqual([[1, "log:1:2026-12-28", "today"]]);
    expect(view(run("2027-01-04", filled, one, f))).toEqual([[1, "log:1:2026-12-28", "over7"]]);
  });

  it("書くことになっていない人・週は出さない（入社前の週・入社日なし・グレード I・社員以外・退職日のあと）", () => {
    const ms = [mem(1), mem(2), mem(3), mem(4), mem(5)];
    const f = new Map<number, MemberFacts>([
      [1, facts({ hireDate: "2026-12-14" })], // 12/14 の週から
      [2, facts({ hireDate: null })],
      [3, facts({ grades: [{ effectiveOn: "2020-01-01", grade: "I" }] })],
      [4, facts({ employment: [{ effectiveOn: "2020-01-01", category: "non_employee" }] })],
      [5, facts({ person: { status: "ACTIVE", leaveDate: "2026-12-03" } })], // 11/30 の週の締め（12/4）より前に退職
    ]);
    const keys = run("2026-12-21", [], ms, f).map((i) => i.key);
    expect(keys).toEqual(["log:5:2026-11-23", "log:1:2026-12-14"]);
  });

  it("オーナーには送らない", () => {
    expect(logBlockReason({ isOwner: true })).toBe("オーナー");
    expect(logBlockReason({ isOwner: false })).toBeNull();
  });
});

describe("目標シートの未入力", () => {
  const members = [mem(1, { leadMemberId: 9 }), mem(2, { leadMemberId: 9 }), mem(9, { role: "lead" }), mem(7, { isOwner: true })];
  const F = new Map(members.map((m) => [m.id, facts()]));
  const P = (deadline: string, over: Partial<GoalPeriodDue> = {}): GoalPeriodDue => ({ code: "2026H2", label: "2026 下期", deadline: D(deadline), closed: false, ...over });
  const run = (ps: GoalPeriodDue[], filled: string[] = [], audience: GoalAudience = "all", ms: NotifyMember[] = members) =>
    goalItems(ps, ms, F, new Set(filled), today, isDay, (id, c) => `g/${id}/${c}`, audience);

  it("期限の前（7 日前・3 日前・当日）は本人だけ。シートがある人・締めた期は出さない", () => {
    for (const d of ["2026-12-21", "2026-12-24", "2026-12-28"]) {
      expect(run([P(d)], ["9#2026H2"]).map((i) => i.recipientMemberId)).toEqual([1, 2]);
    }
    expect(run([P("2026-12-24")], ["1#2026H2", "2#2026H2", "9#2026H2"])).toEqual([]);
    expect(run([P("2026-12-24", { closed: true })])).toEqual([]);
    expect(run([P("2026-12-22")])).toEqual([]);
    expect(run([P("2026-12-24")], ["9#2026H2"])[0].line).toBe("2026 下期の目標シート（期限 12/24（木））");
  });

  it("期限を過ぎたら本人と直属の上長へ（オーナーは対象外）", () => {
    const items = run([P("2026-12-18")], ["9#2026H2"]);
    expect(items.map((i) => [i.recipientMemberId, i.key, i.stage])).toEqual([
      [1, "goal:1:2026H2", OVER(3)],
      [9, "goal:1:2026H2", OVER(3)],
      [2, "goal:2:2026H2", OVER(3)],
      [9, "goal:2:2026H2", OVER(3)],
    ]);
    expect(items[1].line).toBe("M1　2026 下期の目標シート（期限 12/18（金））");
  });

  it("does not remind anyone for a period without an input deadline", () => {
    expect(run([P("2026-12-24", { deadline: null })])).toEqual([]);
    expect(run([P("2026-12-18", { deadline: null })])).toEqual([]);
    // 期限のある期だけ載る（ない期と並んでいても）
    const items = run([P("2026-12-24", { code: "2027H1", deadline: null }), P("2026-12-24")], ["9#2026H2"]);
    expect(items.map((i) => i.key)).toEqual(["goal:1:2026H2", "goal:2:2026H2"]);
  });

  it("does not list sheets of people outside GOAL_AUDIENCE, to themselves or to their lead", () => {
    const ms = [mem(1, { leadMemberId: 9 }), mem(2, { isAdmin: true, leadMemberId: 9 }), mem(9, { role: "lead", isAdmin: true })];
    const items = run([P("2026-12-18")], ["9#2026H2"], "admin", ms);
    // M1 は出す範囲の外なので本人にも上長にも載せない。管理者の M2 だけ本人と上長へ
    expect(items.map((i) => [i.recipientMemberId, i.key])).toEqual([
      [2, "goal:2:2026H2"],
      [9, "goal:2:2026H2"],
    ]);
    // 全員に出すなら M1 も載る
    expect(run([P("2026-12-18")], ["9#2026H2"], "all", ms).map((i) => i.key)).toEqual(["goal:1:2026H2", "goal:1:2026H2", "goal:2:2026H2", "goal:2:2026H2"]);
  });

  it("does not send goal reminders to people outside GOAL_AUDIENCE or to the owner", () => {
    expect(goalBlockReason({ isOwner: false, isAdmin: false }, "admin")).toBe("目標シートを出す範囲の外");
    expect(goalBlockReason({ isOwner: false, isAdmin: true }, "admin")).toBeNull();
    expect(goalBlockReason({ isOwner: false, isAdmin: false }, "all")).toBeNull();
    expect(goalBlockReason({ isOwner: true, isAdmin: true }, "all")).toBe("オーナー");
  });
});
