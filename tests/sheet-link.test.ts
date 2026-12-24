/**
 * 職制DB と会社DB をつなぐ（spec §11「職制DB とつなぐ」）の計画（lib/sheets/link-plan.ts）と、受ける権限（company.linkProject）。
 * 名前・PJ ID・No. はすべて架空。
 */
import { describe, expect, it } from "vitest";
import { can, type Actor } from "@/lib/authz";
import {
  HOLD_MIN_LINKED,
  HOLD_RATIO,
  expectedOrder,
  planCompanyLinks,
  projectFieldsFromSheet,
  receiveBlockReason,
  sheetProjectMemberIds,
  shouldHold,
  type LinkInput,
  type PlanLinkedProject,
  type PlanOrder,
  type PlanSheetTask,
} from "@/lib/sheets/link-plan";

// 職制：A=1（仮想プロジェクトの職制）、B=2、C=3、Z=9（アーカイブ済み）
const A = 1;
const B = 2;
const C = 3;
const Z = 9;
// メンバー：11 は A、21・22 は B、31 は C、41 は外部（B）、51 は主な職制なし、61 は退職（B）、91 は Z
const members = [
  { id: 11, primaryShokuseiId: A, eligible: true },
  { id: 21, primaryShokuseiId: B, eligible: true },
  { id: 22, primaryShokuseiId: B, eligible: true },
  { id: 31, primaryShokuseiId: C, eligible: true },
  { id: 41, primaryShokuseiId: B, eligible: false },
  { id: 51, primaryShokuseiId: null, eligible: true },
  { id: 61, primaryShokuseiId: B, eligible: false },
  { id: 91, primaryShokuseiId: Z, eligible: true },
];

const task = (over: Partial<PlanSheetTask> & { taskNo: string }): PlanSheetTask => ({
  pjId: "X1",
  title: `タスク${over.taskNo}`,
  startDate: "2027-01-04",
  dueDate: "2027-01-15",
  status: "進行中",
  inArchiveTab: false,
  assigneeMemberId: null,
  collaboratorMemberIds: [],
  ...over,
});
const linked = (over: Partial<PlanLinkedProject> = {}): PlanLinkedProject => ({
  id: 100,
  pjId: "X1",
  shokuseiId: A,
  name: "架空のプロジェクト",
  startDate: "2027-01-04",
  endDate: "2027-01-15",
  hasLogs: false,
  hasAcceptedOrders: false,
  ...over,
});
const order = (over: Partial<PlanOrder> & { id: number; sheetTaskNo: string }): PlanOrder => ({
  projectId: 100,
  receiverShokuseiId: B,
  assigneeMemberId: 21,
  title: `タスク${over.sheetTaskNo}`,
  startDate: "2027-01-04",
  dueDate: "2027-01-15",
  accepted: false,
  hasLogs: false,
  hasReorders: false,
  ...over,
});
const input = (over: Partial<LinkInput> = {}): LinkInput => ({
  projects: [{ pjId: "X1", name: "架空のプロジェクト", shokuseiId: A }],
  tasks: [],
  members,
  activeShokuseiIds: new Set([A, B, C]),
  linked: [linked()],
  orders: [],
  ...over,
});
const kinds = (i: LinkInput, force = false) => planCompanyLinks(i, { force }).actions.map((a) => a.kind);
/** オーダーの動きだけ（仮想プロジェクトの期間の合わせ直しは除く）。 */
const orderKinds = (i: LinkInput) => kinds(i).filter((k) => k !== "updateProject");

describe("受けた直後のオーダー作り", () => {
  it("ほかの職制の人が担当のタスクだけオーダーにする（受け手は担当の主な職制）", () => {
    const plan = planCompanyLinks(
      input({
        tasks: [
          task({ taskNo: "1", assigneeMemberId: 21 }),
          task({ taskNo: "2", assigneeMemberId: 31 }),
          task({ taskNo: "3", assigneeMemberId: 11 }), // 同じ職制：オーダーにしない
          task({ taskNo: "4", assigneeMemberId: null }), // 担当なし
        ],
      }),
    );
    expect(plan.actions).toEqual([
      { kind: "createOrder", projectId: 100, sheetTaskNo: "1", receiverShokuseiId: B, assigneeMemberId: 21, title: "タスク1", startDate: "2027-01-04", dueDate: "2027-01-15" },
      { kind: "createOrder", projectId: 100, sheetTaskNo: "2", receiverShokuseiId: C, assigneeMemberId: 31, title: "タスク2", startDate: "2027-01-04", dueDate: "2027-01-15" },
    ]);
    expect(plan.affected).toBe(0);
  });

  it("does not create orders for external, retired, no-primary-shokusei, or archived-shokusei assignees", () => {
    const tasks = [41, 51, 61, 91, 999].map((id, i) => task({ taskNo: String(i + 1), assigneeMemberId: id }));
    expect(kinds(input({ tasks }))).toEqual([]);
  });

  it("does not create orders for closed tasks (完了・停止 statuses and rows on the 完了・停止 tab)", () => {
    const tasks = [
      task({ taskNo: "1", assigneeMemberId: 21, status: "完了" }),
      task({ taskNo: "2", assigneeMemberId: 21, status: "停止" }),
      task({ taskNo: "3", assigneeMemberId: 21, inArchiveTab: true }),
    ];
    expect(kinds(input({ tasks }))).toEqual([]);
  });

  it("does not create orders for tasks of another PJ, tasks without No., or duplicated No.", () => {
    const tasks = [
      task({ taskNo: "1", pjId: "X2", assigneeMemberId: 21 }),
      task({ taskNo: "", assigneeMemberId: 21 }),
      task({ taskNo: "7", assigneeMemberId: 21 }),
      task({ taskNo: "7", assigneeMemberId: 22 }),
    ];
    expect(kinds(input({ tasks }))).toEqual([]);
  });

  it("does not recreate an order that is already tracked (including one a person canceled)", () => {
    const tasks = [task({ taskNo: "1", assigneeMemberId: 21 })];
    expect(kinds(input({ tasks, orders: [order({ id: 1, sheetTaskNo: "1" })] }))).toEqual([]);
  });
});

describe("担当が変わった・タスクが消えた・同じ職制になった", () => {
  // 担当 21（B）→ 31（C）
  const moved = [task({ taskNo: "1", assigneeMemberId: 31 })];
  it.each([
    ["ログも再依頼も無い → 削除して作り直す", {}, ["deleteOrder", "createOrder"]],
    ["ログあり → 中止して作り直す", { hasLogs: true }, ["cancelOrder", "createOrder"]],
    ["再依頼あり → 中止して作り直す", { hasReorders: true }, ["cancelOrder", "createOrder"]],
    ["検収済み → 印だけ（切り離す）で作り直す", { accepted: true }, ["detachOrder", "createOrder"]],
  ] as const)("%s", (_, over, expected) => {
    const plan = planCompanyLinks(input({ tasks: moved, orders: [order({ id: 1, sheetTaskNo: "1", ...over })] }));
    expect(plan.actions.map((a) => a.kind)).toEqual(expected);
    expect(plan.actions[1]).toMatchObject({ kind: "createOrder", sheetTaskNo: "1", receiverShokuseiId: C, assigneeMemberId: 31 });
    expect(plan.affected).toBe(1); // 作り直しはやめる側の 1 件だけ数える
  });

  it("同じ職制の中で担当だけ変わっても（21 → 22）やめて作り直す", () => {
    const tasks = [task({ taskNo: "1", assigneeMemberId: 22 })];
    expect(kinds(input({ tasks, orders: [order({ id: 1, sheetTaskNo: "1" })] }))).toEqual(["deleteOrder", "createOrder"]);
  });

  it("タスクが消えた：作り直さない", () => {
    expect(orderKinds(input({ tasks: [], orders: [order({ id: 1, sheetTaskNo: "1", hasLogs: true })] }))).toEqual(["cancelOrder"]);
  });

  it("担当が仮想プロジェクトと同じ職制の人になった：やめるだけ", () => {
    const tasks = [task({ taskNo: "1", assigneeMemberId: 11 })];
    expect(kinds(input({ tasks, orders: [order({ id: 1, sheetTaskNo: "1" })] }))).toEqual(["deleteOrder"]);
  });

  it("タスクが別の PJ に移った：やめるだけ", () => {
    const tasks = [task({ taskNo: "1", pjId: "X2", assigneeMemberId: 21 })];
    expect(orderKinds(input({ tasks, orders: [order({ id: 1, sheetTaskNo: "1" })] }))).toEqual(["deleteOrder"]);
  });
});

describe("件名・期日の変更", () => {
  it("検収前のオーダーは件名・開始・期日を合わせる（返事の項目は計画に含めない＝戻さない）", () => {
    const tasks = [task({ taskNo: "1", assigneeMemberId: 21, title: "新しい件名", dueDate: "2027-01-22" })];
    const plan = planCompanyLinks(input({ tasks, orders: [order({ id: 1, sheetTaskNo: "1" })] }));
    expect(plan.actions).toEqual([
      { kind: "updateProject", projectId: 100, name: "架空のプロジェクト", startDate: "2027-01-04", endDate: "2027-01-22" },
      { kind: "updateOrder", taskId: 1, title: "新しい件名", startDate: "2027-01-04", dueDate: "2027-01-22" },
    ]);
    expect(Object.keys(plan.actions[1]).sort()).toEqual(["dueDate", "kind", "startDate", "taskId", "title"]);
    expect(plan.affected).toBe(0);
  });

  it("does not touch accepted orders when the title or due date changes", () => {
    const tasks = [task({ taskNo: "1", assigneeMemberId: 21, dueDate: "2027-01-22" })];
    expect(kinds(input({ tasks, orders: [order({ id: 1, sheetTaskNo: "1", accepted: true })], linked: [linked({ endDate: "2027-01-22" })] }))).toEqual([]);
  });
});

describe("仮想プロジェクトの名前・期間", () => {
  it("名前は会社DB の名前（空なら PJ ID）、期間はその PJ のタスクの日付の範囲", () => {
    const tasks = [
      task({ taskNo: "1", startDate: "2027-02-01", dueDate: "2027-02-10" }),
      task({ taskNo: "2", startDate: null, dueDate: "2027-01-20" }),
      task({ taskNo: "3", startDate: "2027-03-01", dueDate: null }),
      task({ taskNo: "4", pjId: "X2", startDate: "2026-01-01", dueDate: "2028-01-01" }),
    ];
    expect(projectFieldsFromSheet({ pjId: "X1", name: "" }, tasks)).toEqual({ name: "X1", startDate: "2027-01-20", endDate: "2027-03-01" });
    expect(projectFieldsFromSheet({ pjId: "X1", name: "名" }, [])).toEqual({ name: "名", startDate: null, endDate: null });
  });

  it("does not update the project when name and dates already match", () => {
    expect(kinds(input({ tasks: [task({ taskNo: "1" })] }))).toEqual([]);
  });
});

describe("PJ ID が消えた・職制が変わった", () => {
  const withOrders = [order({ id: 1, sheetTaskNo: "1" }), order({ id: 2, sheetTaskNo: "2", hasLogs: true }), order({ id: 3, sheetTaskNo: "3", accepted: true })];
  it.each([
    ["PJ ID が消えた", { projects: [] }],
    ["職制が別の職制に変わった", { projects: [{ pjId: "X1", name: "架空のプロジェクト", shokuseiId: B }] }],
    ["職制が一致しなくなった", { projects: [{ pjId: "X1", name: "架空のプロジェクト", shokuseiId: null }] }],
  ] as const)("%s：ログも検収済みも無ければ、オーダーごと消してアーカイブ（下書きに戻る）", (_, over) => {
    const plan = planCompanyLinks(input({ ...over, orders: [order({ id: 1, sheetTaskNo: "1" })] }));
    expect(plan.actions).toEqual([
      { kind: "deleteOrder", taskId: 1 },
      { kind: "archiveProject", projectId: 100 },
    ]);
    expect(plan.affected).toBe(2);
  });

  it.each([
    ["ログあり", { hasLogs: true }],
    ["検収済みあり", { hasAcceptedOrders: true }],
  ] as const)("%s：線を外す。中の未検収はログ無し削除・ログあり中止、検収済みは触らない（印だけ）", (_, over) => {
    const plan = planCompanyLinks(input({ projects: [], linked: [linked(over)], orders: withOrders }), { force: true });
    expect(plan.actions).toEqual([
      { kind: "deleteOrder", taskId: 1 },
      { kind: "cancelOrder", taskId: 2 },
      { kind: "detachOrder", taskId: 3 },
      { kind: "unlinkProject", projectId: 100 },
    ]);
    expect(plan.affected).toBe(4);
    expect(plan.linked).toBe(4);
  });
});

describe("大きく崩れた日の守り", () => {
  it(`境目：${HOLD_RATIO * 100}% ちょうどは止めない、超えたら止める。つながりが ${HOLD_MIN_LINKED} 件未満なら止めない`, () => {
    expect(shouldHold(3, 10, false)).toBe(false);
    expect(shouldHold(4, 10, false)).toBe(true);
    expect(shouldHold(2, 5, false)).toBe(true);
    expect(shouldHold(1, 5, false)).toBe(false);
    expect(shouldHold(4, 4, false)).toBe(false);
    expect(shouldHold(10, 10, true)).toBe(false);
  });

  // 仮想プロジェクト 5 つ（PJ X1〜X5）。各 1 件ずつオーダーがあり、つながりは 10 件
  const five = Array.from({ length: 5 }, (_, i) => linked({ id: 100 + i, pjId: `X${i + 1}` }));
  const fiveProjects = five.map((p) => ({ pjId: p.pjId, name: p.name, shokuseiId: A }));
  const fiveTasks = five.map((p, i) => task({ taskNo: String(i + 1), pjId: p.pjId, assigneeMemberId: 21 }));
  const fiveOrders = five.map((p, i) => order({ id: i + 1, projectId: p.id, sheetTaskNo: String(i + 1) }));

  it("2 つの PJ が消えた（4 / 10 = 40%）：その回は何もしない。force（今すぐ読み込む）なら反映する", () => {
    const i = input({ projects: fiveProjects.slice(2), tasks: fiveTasks, linked: five, orders: fiveOrders });
    const held = planCompanyLinks(i);
    expect(held).toEqual({ actions: [], affected: 4, linked: 10, held: true });
    const forced = planCompanyLinks(i, { force: true });
    expect(forced.held).toBe(false);
    expect(forced.actions.filter((a) => a.kind === "archiveProject")).toHaveLength(2);
  });

  it("1 つの PJ が消えた（2 / 10 = 20%）：反映する", () => {
    const plan = planCompanyLinks(input({ projects: fiveProjects.slice(1), tasks: fiveTasks, linked: five, orders: fiveOrders }));
    expect(plan.held).toBe(false);
    expect(plan.actions.map((a) => a.kind)).toEqual(["deleteOrder", "archiveProject"]);
  });

  it("つながりが 5 件未満なら全部消えても止めない", () => {
    const plan = planCompanyLinks(input({ projects: [], linked: [linked()], orders: [order({ id: 1, sheetTaskNo: "1" })] }));
    expect(plan.held).toBe(false);
    expect(plan.linked).toBe(2);
  });
});

describe("仮想プロジェクトのメンバーになる会社DB の人（sheetProjectMemberIds）", () => {
  // 12・13 は A（仮想プロジェクトと同じ職制）、14 は A の外部の人、15 は A の退職者
  const more = [
    ...members,
    { id: 12, primaryShokuseiId: A, eligible: true },
    { id: 13, primaryShokuseiId: A, eligible: true },
    { id: 14, primaryShokuseiId: A, eligible: false },
    { id: 15, primaryShokuseiId: A, eligible: false },
  ];
  const memberOf = new Map(more.map((m) => [m.id, m] as const));
  const P = { pjId: "X1", shokuseiId: A };

  it("担当と関わる人のうち、主な職制が同じ社員だけ（ほかの職制・外部・退職・職制なし・ほかの PJ は入らない）", () => {
    const tasks = [
      task({ taskNo: "1", assigneeMemberId: 13, collaboratorMemberIds: [12, 11, 21, 14, 51] }),
      task({ taskNo: "2", assigneeMemberId: 15 }),
      task({ taskNo: "3", pjId: "X2", assigneeMemberId: 13 }),
    ];
    expect(sheetProjectMemberIds(P, tasks, memberOf)).toEqual([11, 12, 13]);
  });

  it("完了したタスクだけの担当・関わる人も残る（状態が完了・「完了・停止」タブの行）", () => {
    const tasks = [
      task({ taskNo: "1", assigneeMemberId: 12, status: "完了" }),
      task({ taskNo: "2", assigneeMemberId: 13, inArchiveTab: true, status: "完了", collaboratorMemberIds: [11] }),
    ];
    expect(sheetProjectMemberIds(P, tasks, memberOf)).toEqual([11, 12, 13]);
  });

  it("does not count people whose only tasks are 停止 (タブでも状態でも)", () => {
    const tasks = [task({ taskNo: "1", assigneeMemberId: 12, status: "停止" }), task({ taskNo: "2", assigneeMemberId: 13, status: "停止", inArchiveTab: true })];
    expect(sheetProjectMemberIds(P, tasks, memberOf)).toEqual([]);
  });

  it("「完了・停止」タブで状態が空の行は、停止と決められないので完了として数える", () => {
    expect(sheetProjectMemberIds(P, [task({ taskNo: "1", assigneeMemberId: 12, status: null, inArchiveTab: true })], memberOf)).toEqual([12]);
  });

  it("ほかの職制の担当はメンバーに入らず、オーダーになる", () => {
    const tasks = [task({ taskNo: "1", assigneeMemberId: 21 })];
    expect(sheetProjectMemberIds(P, tasks, memberOf)).toEqual([]);
    expect(kinds(input({ tasks }))).toEqual(["createOrder"]);
  });
});

describe("expectedOrder", () => {
  const memberOf = new Map(members.map((m) => [m.id, m] as const));
  it("担当の主な職制が受け手。同じ職制・外部・主な職制なし・アーカイブした職制は null", () => {
    const active = new Set([A, B, C]);
    expect(expectedOrder({ assigneeMemberId: 21 }, A, memberOf, active)).toEqual({ receiverShokuseiId: B, assigneeMemberId: 21 });
    expect(expectedOrder({ assigneeMemberId: 11 }, A, memberOf, active)).toBeNull();
    expect(expectedOrder({ assigneeMemberId: 41 }, A, memberOf, active)).toBeNull();
    expect(expectedOrder({ assigneeMemberId: 51 }, A, memberOf, active)).toBeNull();
    expect(expectedOrder({ assigneeMemberId: 91 }, A, memberOf, active)).toBeNull();
  });
});

describe("受ける", () => {
  it("受けられない理由", () => {
    expect(receiveBlockReason(undefined, false)).toMatch(/ありません/);
    expect(receiveBlockReason({ shokuseiId: null }, false)).toMatch(/一致していない/);
    expect(receiveBlockReason({ shokuseiId: A }, true)).toMatch(/もう受けています/);
    expect(receiveBlockReason({ shokuseiId: A }, false)).toBeNull();
  });

  const actor = (role: Actor["role"], over: Partial<Actor> = {}): Actor => ({
    id: 10,
    name: "x",
    role,
    baseRole: role === "admin" ? "chief" : role,
    isAdmin: role === "admin",
    primaryShokuseiId: A,
    shokuseiIds: new Set([A]),
    subordinateIds: new Set(),
    ...over,
  });
  const r = { shokuseiId: A };
  it.each([
    ["管理者", true, actor("admin", { primaryShokuseiId: null, shokuseiIds: new Set() })],
    ["その職制の職制長", true, actor("chief")],
    ["兼務でその職制にいる職制長", true, actor("chief", { primaryShokuseiId: B, shokuseiIds: new Set([B, A]) })],
    ["ほかの職制の職制長", false, actor("chief", { primaryShokuseiId: B, shokuseiIds: new Set([B]) })],
    ["その職制の上長", false, actor("lead")],
    ["その職制のメンバー", false, actor("member")],
    ["オーナー（見るだけ）", false, actor("chief", { isOwner: true })],
    ["外部の人", false, actor("member", { isExternal: true, externalCompanyIds: new Set([2]), externalShokuseiIds: new Set([A]) })],
  ] as const)("%s → %s", (_, expected, a) => {
    expect(can(a, "company.linkProject", r)).toBe(expected);
  });
});
