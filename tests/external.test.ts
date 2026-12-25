/**
 * 外部の人（外部コンサル・派遣・業務委託。docs/spec.md §3「外部」）の決まりを固定するテスト。
 * - ログインの判定（lib/external.ts）
 * - can() の外部の人の表（lib/authz.ts の EXTERNAL_RULES。表にない操作はすべて拒否）
 * - 関わっている行だけ出す判定（職制DB のタスク・会社DB のプロジェクトとタスク）
 * - 通知を送らない（lib/notify/digest.ts・expected.ts）
 * - 管理画面の保存の決まり（lib/members/identity.ts）
 * 名前・メールは架空（example.com）。
 */
import { describe, expect, it } from "vitest";
import { can, EXTERNAL_RULES, RULES, type Action, type Actor, type ProjectRef, type Resources } from "@/lib/authz";
import { decideGoogleLogin, externalCompanyRows, externalVisibleTasks, loginAllowed } from "@/lib/external";
import { buildDigests, EXTERNAL_SKIP_REASON, type DigestItem, type NotifyMember } from "@/lib/notify/digest";
import { notExpectedReason } from "@/lib/notify/expected";
import { externalEmailError, externalMemberError, type ExternalMemberDraft } from "@/lib/members/identity";
import { manualLinksFor } from "@/lib/manual-links";

const TODAY = "2026-12-24";
const ALLOWED_SHOKUSEI = 2;
const OTHER_SHOKUSEI = 1;
const ALLOWED_COMPANY = 5;
const OTHER_COMPANY = 6;
const EXT = 50;

describe("loginAllowed（有効期限）", () => {
  it("社員は期限に関係なく通す", () => {
    expect(loginAllowed({ isExternal: false, externalExpiresOn: null }, TODAY)).toBe(true);
  });
  it("外部の人：期限なし・期限の日まで通す。期限の翌日から止める", () => {
    expect(loginAllowed({ isExternal: true, externalExpiresOn: null }, TODAY)).toBe(true);
    expect(loginAllowed({ isExternal: true, externalExpiresOn: "2026-12-24" }, TODAY)).toBe(true);
    expect(loginAllowed({ isExternal: true, externalExpiresOn: "2027-03-31" }, TODAY)).toBe(true);
    expect(loginAllowed({ isExternal: true, externalExpiresOn: "2026-12-23" }, TODAY)).toBe(false);
  });
});

describe("decideGoogleLogin（Google ログインを通すか）", () => {
  const ext = (over: Partial<{ id: number; isExternal: boolean; externalExpiresOn: string | null }> = {}) => ({
    id: EXT,
    isExternal: true,
    externalExpiresOn: null,
    ...over,
  });
  const staff = { id: 3, isExternal: false, externalExpiresOn: null };

  it("登録されていないメール：社外のドメインは domain、社内のドメインは nomember（今までどおり）", () => {
    expect(decideGoogleLogin({ inAllowedDomain: false, candidates: [], today: TODAY })).toEqual({ ok: false, code: "domain" });
    expect(decideGoogleLogin({ inAllowedDomain: true, candidates: [], today: TODAY })).toEqual({ ok: false, code: "nomember" });
  });
  it("外部の印が無い人（社員）に社外のドメインで一致しても通さない", () => {
    expect(decideGoogleLogin({ inAllowedDomain: false, candidates: [staff], today: TODAY })).toEqual({ ok: false, code: "domain" });
  });
  it("社内のドメインの社員は今までどおり通す", () => {
    expect(decideGoogleLogin({ inAllowedDomain: true, candidates: [staff], today: TODAY })).toEqual({ ok: true, memberId: 3 });
  });
  it("アーカイブした人は候補に入らない（呼ぶ側が archived_at is null で絞る）ので、社外なら domain", () => {
    // 候補 0 人 = アーカイブ済みしか一致しなかった
    expect(decideGoogleLogin({ inAllowedDomain: false, candidates: [], today: TODAY }).ok).toBe(false);
  });
  it("期限切れの外部の人は expired で止める", () => {
    expect(decideGoogleLogin({ inAllowedDomain: false, candidates: [ext({ externalExpiresOn: "2026-12-01" })], today: TODAY })).toEqual({
      ok: false,
      code: "expired",
    });
  });
  it("期限内・期限なしの外部の人は通す", () => {
    expect(decideGoogleLogin({ inAllowedDomain: false, candidates: [ext({ externalExpiresOn: "2026-12-31" })], today: TODAY })).toEqual({
      ok: true,
      memberId: EXT,
    });
    expect(decideGoogleLogin({ inAllowedDomain: false, candidates: [ext()], today: TODAY })).toEqual({ ok: true, memberId: EXT });
  });
  it("同じメールが 2 人以上なら通さない", () => {
    expect(decideGoogleLogin({ inAllowedDomain: false, candidates: [ext(), ext({ id: 51 })], today: TODAY }).ok).toBe(false);
  });
});

function external(over: Partial<Actor> = {}): Actor {
  return {
    id: EXT,
    name: "外部 太郎",
    role: "member",
    baseRole: "member",
    isAdmin: false,
    isOwner: false,
    canCreateProject: false,
    isBackoffice: false,
    isExternal: true,
    externalShokuseiIds: new Set([ALLOWED_SHOKUSEI]),
    externalCompanyIds: new Set([ALLOWED_COMPANY]),
    primaryShokuseiId: null,
    shokuseiIds: new Set(),
    subordinateIds: new Set(),
    ...over,
  };
}

const ref = (over: Partial<ProjectRef> = {}): ProjectRef => ({
  shokuseiId: ALLOWED_SHOKUSEI,
  isPrivate: false,
  memberIds: [],
  taskAssigneeIds: [],
  orderReceiverShokuseiIds: [],
  ...over,
});
const asMember = ref({ memberIds: [EXT] });

/** どの操作にも渡せる、外部の人に一番ゆるいリソース（自分が関わる・指定の職制と会社）。 */
const generous: { [A in Action]: Resources[A] } = new Proxy({} as { [A in Action]: Resources[A] }, {
  get: () => ({
    ...asMember,
    taskAssigneeIds: [EXT],
    companyId: ALLOWED_COMPANY,
    memberId: EXT,
    id: EXT,
    role: "member",
    shokuseiIds: [ALLOWED_SHOKUSEI],
    leadMemberId: null,
    ownerMemberId: EXT,
    proposerMemberId: EXT,
  }),
});

describe("can()：外部の人の表", () => {
  const allowed = new Set(Object.keys(EXTERNAL_RULES));

  it("許可の表は project.view と company.view だけ", () => {
    expect([...allowed].sort()).toEqual(["company.view", "project.view"]);
  });

  it("全操作を回して、表にない操作は（どんなリソースでも）すべて拒否", () => {
    const a = external();
    for (const action of Object.keys(RULES) as Action[]) {
      const r = generous[action];
      if (allowed.has(action)) continue;
      expect(can(a, action, r), action).toBe(false);
      expect(can(a, action, null as never), `${action}（null）`).toBe(false);
    }
  });

  it("管理者の印などが紛れ込んでも外部の人は表の判定だけ（defense in depth）", () => {
    const a = external({ role: "admin", isAdmin: true, isOwner: true, isBackoffice: true, canCreateProject: true });
    for (const action of Object.keys(RULES) as Action[]) {
      if (allowed.has(action)) continue;
      expect(can(a, action, generous[action]), action).toBe(false);
    }
  });

  it("project.view：指定の職制で、本人がメンバーか担当の公開プロジェクトだけ", () => {
    const a = external();
    expect(can(a, "project.view", asMember)).toBe(true);
    expect(can(a, "project.view", ref({ taskAssigneeIds: [EXT] }))).toBe(true);
    expect(can(a, "project.view", ref())).toBe(false); // 関わっていない
    expect(can(a, "project.view", ref({ memberIds: [EXT], shokuseiId: OTHER_SHOKUSEI }))).toBe(false); // ほかの職制
    expect(can(a, "project.view", ref({ memberIds: [EXT], isPrivate: true }))).toBe(false); // 非公開はメンバーでも出さない
    expect(can(a, "project.view", ref({ orderReceiverShokuseiIds: [ALLOWED_SHOKUSEI] }))).toBe(false);
  });

  it("company.view：指定の会社だけ。会社を指さない（null）判定は拒否", () => {
    const a = external();
    expect(can(a, "company.view", { companyId: ALLOWED_COMPANY, viewerShokuseiIds: [] })).toBe(true);
    expect(can(a, "company.view", { companyId: OTHER_COMPANY, viewerShokuseiIds: [] })).toBe(false);
    expect(can(a, "company.view", null)).toBe(false);
  });

  it("見てよい範囲が空なら何も見えない", () => {
    const a = external({ externalShokuseiIds: new Set(), externalCompanyIds: new Set() });
    expect(can(a, "project.view", asMember)).toBe(false);
    expect(can(a, "company.view", { companyId: ALLOWED_COMPANY, viewerShokuseiIds: [] })).toBe(false);
  });

  it("org.view・company.view は社員には今までどおり（外部の人だけ外す）", () => {
    const staff: Actor = { ...external(), isExternal: false, externalShokuseiIds: undefined, externalCompanyIds: undefined };
    expect(can(staff, "org.view", null)).toBe(true);
    expect(can(staff, "company.view", null)).toBe(true);
    expect(can(staff, "company.view", { companyId: OTHER_COMPANY, viewerShokuseiIds: [] })).toBe(true);
    expect(can(external(), "org.view", null)).toBe(false);
  });
});

describe("サイドバー", () => {
  it("does not show a manual to an external person（外部の人には社員向けのマニュアルを出さない）", () => {
    expect(manualLinksFor(external())).toEqual([]);
  });
});

describe("関わっている行だけ出す", () => {
  const tasks = [
    { id: 1, assigneeMemberId: EXT },
    { id: 2, assigneeMemberId: 3 },
    { id: 3, assigneeMemberId: null },
  ];

  it("職制DB：プロジェクトのメンバーならタスク全部、担当だけなら自分のタスクだけ", () => {
    expect(externalVisibleTasks(EXT, { memberIds: [EXT] }, tasks).map((t) => t.id)).toEqual([1, 2, 3]);
    expect(externalVisibleTasks(EXT, { memberIds: [3] }, tasks).map((t) => t.id)).toEqual([1]);
    expect(externalVisibleTasks(EXT, { memberIds: [] }, [{ id: 9, assigneeMemberId: 3 }])).toEqual([]);
  });

  it("会社DB：責任者のプロジェクトはタスクごと、担当・作業に関わる人のタスクはそのタスクとプロジェクト", () => {
    const projects = [
      { pjId: "P1", ownerMemberId: EXT },
      { pjId: "P2", ownerMemberId: 3 },
      { pjId: "P3", ownerMemberId: 3 },
      { pjId: "P4", ownerMemberId: 3 },
    ];
    const sheetTasks = [
      { taskNo: "1", pjId: "P1", assigneeMemberId: 3, collaboratorMemberIds: [] },
      { taskNo: "2", pjId: "P2", assigneeMemberId: EXT, collaboratorMemberIds: [] },
      { taskNo: "3", pjId: "P2", assigneeMemberId: 3, collaboratorMemberIds: [] },
      { taskNo: "4", pjId: "P3", assigneeMemberId: 3, collaboratorMemberIds: [4, EXT] },
      { taskNo: "5", pjId: "P4", assigneeMemberId: 3, collaboratorMemberIds: [4] },
      { taskNo: "6", pjId: null, assigneeMemberId: EXT, collaboratorMemberIds: [] },
    ];
    const rows = externalCompanyRows(EXT, projects, sheetTasks);
    expect(rows.projects.map((p) => p.pjId)).toEqual(["P1", "P2", "P3"]);
    expect(rows.tasks.map((t) => t.taskNo)).toEqual(["1", "2", "4", "6"]);
  });

  it("関わりが無ければ何も出さない", () => {
    const rows = externalCompanyRows(EXT, [{ pjId: "P1", ownerMemberId: 3 }], [{ pjId: "P1", assigneeMemberId: 3, collaboratorMemberIds: [] }]);
    expect(rows).toEqual({ projects: [], tasks: [] });
  });
});

describe("通知：外部の人には送らない", () => {
  const mem = (id: number, over: Partial<NotifyMember> = {}): NotifyMember => ({
    id,
    name: `M${id}`,
    slackUserId: `U${id}`,
    role: "member",
    isAdmin: false,
    isOwner: false,
    isBackoffice: false,
    archived: false,
    shokuseiIds: [ALLOWED_SHOKUSEI],
    leadMemberId: null,
    ...over,
  });
  const item = (to: number, key: string): DigestItem => ({ recipientMemberId: to, key, line: key, stage: { kind: "today" }, sortKey: key });
  const today = new Date("2026-12-21T00:00:00+09:00");

  it("Slack ID があっても外部の人の分は作らず、理由つきで skipped に出す。社員の分はそのまま", () => {
    const { digests, skipped } = buildDigests(
      [{ provider: { key: "tasks", title: "タスク" }, items: [item(EXT, "t:1"), item(1, "t:2")] }],
      [mem(EXT, { isExternal: true, shokuseiIds: [] }), mem(1)],
      today,
      "https://example.com/",
    );
    expect(digests.map((d) => d.memberId)).toEqual([1]);
    expect(skipped).toEqual([{ memberId: EXT, name: `M${EXT}`, reason: EXTERNAL_SKIP_REASON }]);
  });

  it("外部の人が 0 人なら結果は変わらない（isExternal を持たない社員と同じ）", () => {
    const sections = [{ provider: { key: "tasks", title: "タスク" }, items: [item(1, "t:1")] }];
    const a = buildDigests(sections, [mem(1)], today, "u");
    const b = buildDigests(sections, [mem(1, { isExternal: false })], today, "u");
    expect(b).toEqual(a);
  });

  it("ログの見込み（notExpectedReason）でも外部の人は対象外", () => {
    expect(notExpectedReason({ archived: false, isOwner: false, shokuseiIds: [], isExternal: true }, undefined, "2026-12-01", "2026-12-31")).toBe("外部の人");
  });
});

describe("管理画面：外部の人の保存の決まり", () => {
  const draft = (over: Partial<ExternalMemberDraft> = {}): ExternalMemberDraft => ({
    id: null,
    isExternal: true,
    email: "consultant@example.com",
    role: "member",
    isAdmin: false,
    isOwner: false,
    canCreateProject: false,
    isBackoffice: false,
    primaryShokuseiId: null,
    extraShokuseiIds: [],
    leadMemberId: null,
    externalShokuseiIds: [ALLOWED_SHOKUSEI],
    externalCompanyIds: [],
    ...over,
  });
  const others = [
    { id: 1, name: "社員 一郎", isExternal: false, leadMemberId: null, archivedAt: null },
    { id: EXT, name: "外部 太郎", isExternal: true, leadMemberId: null, archivedAt: null },
  ];

  it("条件を満たす外部の人は通る", () => {
    expect(externalMemberError(draft(), others)).toBeNull();
    expect(externalMemberError(draft({ externalShokuseiIds: [], externalCompanyIds: [ALLOWED_COMPANY] }), others)).toBeNull();
  });
  it("外部の人は職制長・上長・管理者などの役割や印を持てない", () => {
    expect(externalMemberError(draft({ role: "chief" }), others)).toMatch(/役割/);
    expect(externalMemberError(draft({ role: "lead" }), others)).toMatch(/役割/);
    expect(externalMemberError(draft({ isAdmin: true }), others)).toMatch(/役割/);
    expect(externalMemberError(draft({ isBackoffice: true }), others)).toMatch(/役割/);
    expect(externalMemberError(draft({ canCreateProject: true }), others)).toMatch(/役割/);
  });
  it("外部の人は職制・兼務・上長を持てず、メールと見てよい範囲が要る", () => {
    expect(externalMemberError(draft({ primaryShokuseiId: 1 }), others)).not.toBeNull();
    expect(externalMemberError(draft({ extraShokuseiIds: [1] }), others)).not.toBeNull();
    expect(externalMemberError(draft({ leadMemberId: 1 }), others)).not.toBeNull();
    expect(externalMemberError(draft({ email: null }), others)).toMatch(/メール/);
    expect(externalMemberError(draft({ externalShokuseiIds: [] }), others)).toMatch(/1 つ以上/);
  });
  it("外部の人は誰の上長にもできない（社員の上長に選ぶのも、部下のいる人を外部にするのも止める）", () => {
    expect(externalMemberError(draft({ isExternal: false, leadMemberId: EXT, email: null, externalShokuseiIds: [] }), others)).toMatch(/上長にできません/);
    const withReport = [...others, { id: 7, name: "部下 花子", isExternal: false, leadMemberId: 1, archivedAt: null }];
    expect(externalMemberError(draft({ id: 1 }), withReport)).toMatch(/上長になっている/);
  });
  it("社員には外部の決まりをかけない", () => {
    expect(externalMemberError(draft({ isExternal: false, role: "chief", isAdmin: true, email: null, externalShokuseiIds: [] }), others)).toBeNull();
  });
  it("外部の人のメールは社外のドメインでよい。形と、同じメールの人だけ見る", () => {
    const rows = [{ id: 1, name: "社員 一郎", email: "ichiro@example.org" }];
    expect(externalEmailError("consultant@gmail.example.com", rows, null)).toBeNull();
    expect(externalEmailError("not-an-email", rows, null)).not.toBeNull();
    expect(externalEmailError("ichiro@example.org", rows, null)).toMatch(/社員 一郎/);
    expect(externalEmailError("ichiro@example.org", rows, 1)).toBeNull();
  });
});
