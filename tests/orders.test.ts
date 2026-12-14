/**
 * 再依頼（2 次受け・3 次受け）：依頼元の決まり方・プロジェクトのお金の流れ・職制 PL への入り方・行ごとの権限。
 * 例：PR のリリース案件で、撮影を EC に 30 万で頼み、EC がアートディレクションを CR に 10 万で再依頼する。
 */
import { describe, expect, it } from "vitest";
import { can, type Actor, type ProjectRef } from "@/lib/authz";
import { internalOrders, internalOrdersCommitted, internalSales, projectOrderFlow, requesterOf, splitByHours, tierLabel, type FlowTaskIn, type TaskIn } from "@/lib/pl";
import { taskPerms } from "@/app/p/_lib/task-perms";

const MAN = 10_000;
const CR = 1;
const PR = 2;
const EC = 3;

const task = (over: Partial<FlowTaskIn> & { id: number }): FlowTaskIn => ({
  parentTaskId: null,
  receiverShokuseiId: null,
  orderAmount: null,
  acceptedAt: null,
  canceled: false,
  ...over,
});

// PR のプロジェクト：1 = 原稿（自職制）、2 = 撮影（EC へ 30 万・検収済み）、3 = AD（EC → CR 10 万・未検収）、4 = 中止した再依頼
const tasks: FlowTaskIn[] = [
  task({ id: 1 }),
  task({ id: 2, receiverShokuseiId: EC, orderAmount: 30 * MAN, acceptedAt: "2026-12-01" }),
  task({ id: 3, parentTaskId: 2, receiverShokuseiId: CR, orderAmount: 10 * MAN }),
  task({ id: 4, parentTaskId: 2, receiverShokuseiId: PR, orderAmount: 5 * MAN, canceled: true }),
];

describe("依頼元（requesterOf）", () => {
  it("1 段目はプロジェクトの職制、再依頼は親の受け手", () => {
    expect(requesterOf(PR, null)).toBe(PR);
    expect(requesterOf(PR, EC)).toBe(EC);
  });
  it("立場の名前", () => {
    expect(tierLabel(1)).toBe("元請け");
    expect(tierLabel(2)).toBe("2 次受け");
    expect(tierLabel(3)).toBe("3 次受け");
  });
});

describe("プロジェクトのお金の流れ（projectOrderFlow）", () => {
  const flow = projectOrderFlow(PR, tasks, new Map([[PR, 8 * MAN], [EC, 12 * MAN]]));

  it("依頼は何次受けかと依頼元つきで並ぶ。自職制のタスクは入らない", () => {
    expect(flow.edges.map((e) => [e.taskId, e.requesterShokuseiId, e.receiverShokuseiId, e.tier])).toEqual([
      [2, PR, EC, 2],
      [3, EC, CR, 3],
      [4, EC, PR, 3],
    ]);
  });

  it("職制ごと：受けた − 頼んだ − 人件費。未検収は別に持ち、中止は数えない", () => {
    const by = new Map(flow.parties.map((p) => [p.shokuseiId, p]));
    expect(flow.parties.map((p) => p.shokuseiId)).toEqual([PR, EC, CR]);
    expect(by.get(PR)).toMatchObject({ tier: 1, receivedAccepted: 0, receivedOpen: 0, orderedAccepted: 30 * MAN, laborCost: 8 * MAN, net: -38 * MAN });
    expect(by.get(EC)).toMatchObject({ tier: 2, receivedAccepted: 30 * MAN, orderedAccepted: 0, orderedOpen: 10 * MAN, laborCost: 12 * MAN, net: 18 * MAN });
    expect(by.get(CR)).toMatchObject({ tier: 3, receivedAccepted: 0, receivedOpen: 10 * MAN, net: 0 });
  });

  it("ログだけある職制は立場なし（null）で最後に並ぶ", () => {
    const f = projectOrderFlow(PR, [task({ id: 1 })], new Map([[CR, 3 * MAN]]));
    expect(f.parties.map((p) => [p.shokuseiId, p.tier, p.net])).toEqual([
      [PR, 1, 0],
      [CR, null, -3 * MAN],
    ]);
  });

  it("循環した親子は止める（壊れたデータを黙って数えない）", () => {
    const loop = [task({ id: 1, parentTaskId: 2, receiverShokuseiId: EC }), task({ id: 2, parentTaskId: 1, receiverShokuseiId: CR })];
    expect(() => projectOrderFlow(PR, loop)).toThrow(/循環/);
  });
});

describe("職制 PL への入り方（再依頼の検収後）", () => {
  // DB からは依頼元を requesterShokuseiSql（親の受け手 ?? プロジェクトの職制）で読む。その結果の形
  const toIn = (t: FlowTaskIn, requester: number): TaskIn => ({
    id: t.id,
    requesterShokuseiId: requester,
    receiverShokuseiId: t.receiverShokuseiId,
    companyId: null,
    orderAmount: t.orderAmount,
    acceptedAt: t.acceptedAt,
    dueDate: null,
    canceled: t.canceled,
  });
  const accepted = [
    toIn(tasks[1], PR),
    toIn({ ...tasks[2], acceptedAt: "2026-12-10" }, EC),
    toIn(tasks[3], EC),
  ];

  it("真ん中の EC は 30 万の社内売上と 10 万の社内外注を両方持つ", () => {
    expect(internalSales(accepted, EC)).toBe(30 * MAN);
    expect(internalOrders(accepted, EC)).toBe(10 * MAN);
    expect(internalOrders(accepted, PR)).toBe(30 * MAN);
    expect(internalSales(accepted, CR)).toBe(10 * MAN);
  });

  it("未検収の再依頼は EC の約束済みになる（中止は除く）", () => {
    const open = [toIn(tasks[1], PR), toIn(tasks[2], EC), toIn(tasks[3], EC)];
    expect(internalOrdersCommitted(open, EC)).toBe(10 * MAN);
  });
});

describe("行ごとの権限（taskPerms）", () => {
  const who = (role: Actor["role"], shokuseiId: number, id = 50): Actor => ({
    id,
    name: "x",
    role,
    baseRole: role === "admin" ? "chief" : role,
    isAdmin: role === "admin",
    primaryShokuseiId: shokuseiId,
    shokuseiIds: new Set([shokuseiId]),
    subordinateIds: new Set(),
  });
  const project: ProjectRef = { shokuseiId: PR, isPrivate: true, memberIds: [], taskAssigneeIds: [], orderReceiverShokuseiIds: [EC, CR] };
  const order = { receiverShokuseiId: EC, assigneeMemberId: null, status: "doing" };
  const reorder = { receiverShokuseiId: CR, assigneeMemberId: null, status: "todo" };

  it("受け手の職制長・上長は、オーダーのあるプロジェクトを非公開でも見られる。メンバーは担当でなければ見られない", () => {
    expect(can(who("chief", EC), "project.view", project)).toBe(true);
    expect(can(who("lead", CR), "project.view", project)).toBe(true);
    expect(can(who("member", EC), "project.view", project)).toBe(false);
    expect(can(who("chief", EC), "project.editContent", project)).toBe(false);
  });

  it("元請け（PR の職制長）：1 段目の依頼を持ち検収する。EC の再依頼は見るだけ", () => {
    const prChief = who("chief", PR);
    expect(taskPerms(prChief, project, order, null)).toEqual({ own: true, work: true, accept: true, reorder: false, assign: false });
    expect(taskPerms(prChief, project, reorder, order)).toEqual({ own: false, work: false, accept: false, reorder: false, assign: false });
  });

  it("2 次受け（EC の職制長）：受けた仕事の進行と再依頼、再依頼の中身と検収を持つ", () => {
    const ecChief = who("chief", EC);
    expect(taskPerms(ecChief, project, order, null)).toEqual({ own: false, work: true, accept: false, reorder: true, assign: true });
    expect(taskPerms(ecChief, project, reorder, order)).toEqual({ own: true, work: true, accept: true, reorder: false, assign: false });
  });

  it("3 次受け（CR の上長）：再依頼の進行だけ。さらに頼み直すこともできる", () => {
    const crLead = who("lead", CR);
    expect(taskPerms(crLead, project, reorder, order)).toEqual({ own: false, work: true, accept: false, reorder: true, assign: false });
  });

  it("中止したオーダーからは再依頼できない", () => {
    expect(taskPerms(who("chief", EC), project, { ...order, status: "canceled" }, null).reorder).toBe(false);
  });
});

describe("分担（上から割る：受けた額を見込み時間の比で分ける）", () => {
  it("LP 50 万を EC 10h・PR 20h・CR 5h で分ける。端数は受けた職制（EC）が持つ", () => {
    const [ec, pr, cr] = splitByHours(500_000, [10, 20, 5]);
    expect(pr).toBe(285_714);
    expect(cr).toBe(71_428);
    expect(ec + pr + cr).toBe(500_000);
  });
  it("見込みが全部 0 なら全額が受けた職制の分", () => {
    expect(splitByHours(300_000, [0, 0])).toEqual([300_000, 0]);
  });
  it("自分の分が 0h なら、他の職制で全部を分ける", () => {
    expect(splitByHours(100_000, [0, 1, 1])).toEqual([0, 50_000, 50_000]);
  });
  it("頼む側（元請け）の財布から出る額は分けても変わらない", () => {
    const parts = splitByHours(123_457, [3, 7, 11]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(123_457);
  });
  it("負の額・負の時間は受け付けない（fail-closed）", () => {
    expect(() => splitByHours(-1, [1])).toThrow();
    expect(() => splitByHours(100, [1, -1])).toThrow();
  });
});

describe("担当（個人）を決めるのは受け手の職制長", () => {
  const who = (role: Actor["role"], shokuseiId: number): Actor => ({
    id: 60, name: "x", role, baseRole: role === "admin" ? "chief" : role, isAdmin: role === "admin",
    primaryShokuseiId: shokuseiId, shokuseiIds: new Set([shokuseiId]), subordinateIds: new Set(),
  });
  it("does not let the requester or a receiving lead pick the person on a received order", () => {
    expect(can(who("chief", EC), "task.assignReceived", { receiverShokuseiId: EC })).toBe(true);
    expect(can(who("lead", EC), "task.assignReceived", { receiverShokuseiId: EC })).toBe(false);
    expect(can(who("chief", PR), "task.assignReceived", { receiverShokuseiId: EC })).toBe(false);
    expect(can(who("admin", PR), "task.assignReceived", { receiverShokuseiId: EC })).toBe(true);
  });
});
