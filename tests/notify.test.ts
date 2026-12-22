/**
 * 毎朝の通知（lib/notify）：まとめ方・並び・重なりの消し方・送る日、種類ごとの宛先と送らないもの。
 */
import { describe, expect, it } from "vitest";
import type { ProjectRef } from "@/lib/authz";
import type { WorkRule } from "@/lib/pl/wage";
import { buildDigests, isNotifyDay, slackEscape, type DigestItem, type DigestProvider, type NotifyMember } from "@/lib/notify/digest";
import { onoffBlockReason, onoffItems, onoffProvider, type OnoffStep } from "@/lib/notify/providers/onoff";
import { projectItems, projectsProvider, type OverdueProject } from "@/lib/notify/providers/projects";
import { taskItems, tasksProvider, type OverdueTask } from "@/lib/notify/providers/tasks";
import { PROVIDERS } from "@/lib/notify/registry";
import { parseDate } from "@/lib/onoff/dates";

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
  ...over,
});
const ref = (over: Partial<ProjectRef> = {}): ProjectRef => ({ shokuseiId: 1, isPrivate: false, memberIds: [], taskAssigneeIds: [], orderReceiverShokuseiIds: [], ...over });
const sec = (provider: Pick<DigestProvider, "key" | "title" | "blockReason">, items: DigestItem[]) => ({ provider, items });

const RULES: WorkRule[] = [{ effectiveOn: "2026-04-01", startTime: "10:00", endTime: "18:00", breakMinutes: 60, fixedOvertimeHours: 11, overtimePremium: 1.25, summerLeaveDays: 3, yearEndFrom: "12-29", yearEndTo: "01-03" }];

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
  it("種類の key は重ならない。節はプロジェクト → タスク → 入退社の順", () => {
    expect(PROVIDERS.map((p) => p.key)).toEqual(["projects", "tasks", "onoff"]);
    expect(PROVIDERS).toEqual([projectsProvider, tasksProvider, onoffProvider]);
  });
});

describe("buildDigests", () => {
  const A = { key: "a", title: "A の節" };
  const B = { key: "b", title: "B の節" };
  const it_ = (to: number, key: string, overdue: boolean, sortKey: string, line = key): DigestItem => ({ recipientMemberId: to, key, line, overdue, sortKey });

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
    expect(m1.sections[0].lines).toEqual([":red_circle: a2", "• a1"]);
    expect(m1.sections[1].lines).toEqual([":red_circle: b0", ":red_circle: b1"]);
    expect(m1.text).toBe("12/21（月）の確認：4件（うち期限切れ 3件）");
    expect(JSON.stringify(m1.blocks)).toContain("https://x/");
  });

  it("同じものに 2 つの理由で当たっても 1 行だけ（dedup）", () => {
    const { digests } = buildDigests([sec(A, [it_(1, "p:1", true, "1"), it_(1, "p:1", true, "1"), it_(1, "p:2", true, "2")])], [mem(1)], today, "u");
    expect(digests[0].sections[0].lines).toHaveLength(2);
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
    expect(digests[0].sections[0].lines[0]).toBe("• <https://x/p/1|&lt;!channel&gt; &amp; co>");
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
    const items = onoffItems([step(1, "2026-12-18", 3), step(2, "2026-12-21", null, 1)], teams, today, (id) => `u/${id}`);
    expect(items.map((i) => [i.recipientMemberId, i.key, i.overdue])).toEqual([
      [3, "step:1", true],
      [1, "step:2", false],
      [2, "step:2", false],
    ]);
    expect(items[0].url).toBe("u/101");
    expect(items[0].line).toBe("12/18（金）　手順1（入社・山田）");
  });

  it("期限切れと今日だけ。明日以降（今週の残り）は載せない", () => {
    const items = onoffItems([step(1, "2026-12-20", 1), step(2, "2026-12-21", 1), step(3, "2026-12-22", 1), step(4, "2026-12-27", 1)], teams, today, (id) => `u/${id}`);
    expect(items.map((i) => i.key)).toEqual(["step:1", "step:2"]);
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
    const items = onoffItems([step(1, "2026-12-18", null, 1), step(2, "2026-12-18", null, 2)], teams, today, (id) => `u/${id}`);
    const { digests, skipped } = buildDigests([sec(onoffProvider, items)], [admin, adminWithFlag, plain], today, "u");
    expect(digests.map((d) => d.name)).toEqual(["M2"]);
    expect(skipped.map((s) => s.name).sort()).toEqual(["M1", "M3"]);
    expect(skipped.every((s) => s.reason.includes("労務・総務の印なし"))).toBe(true);
  });
});

describe("終了日を過ぎたプロジェクト", () => {
  const members = [
    mem(1, { role: "chief", shokuseiIds: [1] }),
    mem(2, { role: "lead", shokuseiIds: [2, 1] }), // 兼務で職制 1
    mem(3, { role: "member", shokuseiIds: [1] }),
    mem(4, { role: "chief", shokuseiIds: [2] }),
    mem(5, { role: "member", shokuseiIds: [2] }),
  ];
  const proj = (over: Partial<OverdueProject> = {}): OverdueProject => ({ id: 7, name: "案件A", shokuseiId: 1, status: "progress", archived: false, endDate: D("2026-12-18"), ownerMemberId: 3, ref: ref({ memberIds: [3] }), ...over });
  const run = (ps: OverdueProject[]) => buildDigests([sec(projectsProvider, projectItems(ps, members, today, url))], members, today, "u");

  it("主と、その職制の職制長・上長に送る（ほかの職制の人・ただのメンバーには送らない）", () => {
    const { digests } = run([proj()]);
    expect(digests.map((d) => d.memberId)).toEqual([1, 2, 3]);
    expect(digests[0].sections[0].lines[0]).toBe(":red_circle: <https://x/p/7|12/18（金）　案件A>");
  });

  it("主が職制長でも 1 行だけ", () => {
    const { digests } = run([proj({ ownerMemberId: 1 })]);
    expect(digests.find((d) => d.memberId === 1)!.sections[0].lines).toHaveLength(1);
  });

  it("終了日が今日・未来のものは送らない", () => {
    expect(run([proj({ endDate: today }), proj({ id: 8, endDate: D("2026-12-25") })]).digests).toEqual([]);
  });

  it("アーカイブ（ステータス・アーカイブ済み）は送らない。完了のステータスは無いので、それ以外のステータスはどれも送る", () => {
    expect(run([proj({ status: "archived" }), proj({ id: 8, archived: true })]).digests).toEqual([]);
    for (const status of ["todo", "waiting", "progress", "ok", "caution", "danger"] as const) expect(run([proj({ status })]).digests).toHaveLength(3);
  });

  it("非公開は見られる人にだけ。アサインされていない主（メンバー）には名前を出さない", () => {
    const { digests, skipped } = run([proj({ ownerMemberId: 5, ref: ref({ isPrivate: true, shokuseiId: 1, memberIds: [] }) })]);
    expect(digests.map((d) => d.memberId)).toEqual([1, 2]);
    expect(skipped).toEqual([{ memberId: 5, name: "M5", reason: "終了日を過ぎたプロジェクト：見られないもの 1件は送らない" }]);
    expect(JSON.stringify(skipped)).not.toContain("案件A");
  });

  it("非公開でもアサインされた主には送る", () => {
    const { digests } = run([proj({ ownerMemberId: 5, ref: ref({ isPrivate: true, memberIds: [5] }) })]);
    expect(digests.map((d) => d.memberId)).toEqual([1, 2, 5]);
  });
});

describe("期日を過ぎたタスク", () => {
  const members = [mem(1, { role: "chief", shokuseiIds: [1] }), mem(3), mem(5, { shokuseiIds: [2] })];
  const task = (over: Partial<OverdueTask> = {}): OverdueTask => ({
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
  const run = (ts: OverdueTask[]) => buildDigests([sec(tasksProvider, taskItems(ts, today, url))], members, today, "u");

  it("担当者（ほかの職制の人でも）と、そのプロジェクトの主に送る。職制長には送らない", () => {
    const { digests } = run([task()]);
    expect(digests.map((d) => d.memberId)).toEqual([3, 5]);
    expect(digests[0].sections[0].lines[0]).toBe(":red_circle: <https://x/p/7|12/18（金）　原稿（案件A）>");
  });

  it("担当者が主なら 1 行だけ", () => {
    const { digests } = run([task({ assigneeMemberId: 3 })]);
    expect(digests.map((d) => [d.memberId, d.sections[0].lines.length])).toEqual([[3, 1]]);
  });

  it("完了・中止、アーカイブしたプロジェクト、期日が今日以降のものは送らない", () => {
    expect(run([task({ status: "done" }), task({ id: 12, status: "canceled" }), task({ id: 13, projectStatus: "archived" }), task({ id: 14, projectArchived: true }), task({ id: 15, dueDate: today })]).digests).toEqual([]);
  });

  it("非公開のプロジェクトのタスクは、見られない主には送らない（名前を出さない）", () => {
    const { digests, skipped } = run([task({ ref: ref({ isPrivate: true, memberIds: [], taskAssigneeIds: [5] }) })]);
    expect(digests.map((d) => d.memberId)).toEqual([5]);
    expect(skipped.map((s) => [s.memberId, s.reason])).toEqual([[3, "期日を過ぎたタスク：見られないもの 1件は送らない"]]);
  });
});
