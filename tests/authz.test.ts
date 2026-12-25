/**
 * spec §3 の権限表を固定するテスト。表を変えるときはこのテストも一緒に変える。
 */
import { describe, expect, it } from "vitest";
import { can, RULES, type Actor, type Action, type ProjectRef } from "@/lib/authz";

const PR = 2;
const CR = 1;

function actor(role: Actor["role"], over: Partial<Actor> = {}): Actor {
  return {
    id: 10,
    name: "x",
    role,
    baseRole: role === "admin" ? "chief" : role,
    isAdmin: role === "admin",
    primaryShokuseiId: PR,
    shokuseiIds: new Set([PR]),
    subordinateIds: new Set(),
    ...over,
  };
}
const admin = actor("admin", { primaryShokuseiId: null, shokuseiIds: new Set() });
const chief = actor("chief");
const lead = actor("lead");
const member = actor("member");

const ownPublic: ProjectRef = { shokuseiId: PR, isPrivate: false, memberIds: [], taskAssigneeIds: [], orderReceiverShokuseiIds: [] };
const otherPublic: ProjectRef = { shokuseiId: CR, isPrivate: false, memberIds: [], taskAssigneeIds: [], orderReceiverShokuseiIds: [] };
const otherPrivate: ProjectRef = { shokuseiId: CR, isPrivate: true, memberIds: [], taskAssigneeIds: [], orderReceiverShokuseiIds: [] };
const ownPrivate: ProjectRef = { shokuseiId: PR, isPrivate: true, memberIds: [], taskAssigneeIds: [], orderReceiverShokuseiIds: [] };
const joinedPrivate: ProjectRef = { shokuseiId: CR, isPrivate: true, memberIds: [10], taskAssigneeIds: [], orderReceiverShokuseiIds: [] };

describe("authz", () => {
  it("RULES は Action を網羅している", () => {
    const actions: Action[] = [
      "master.view", "master.edit", "project.create", "project.editProps", "project.editKgi", "project.archive", "project.delete", "archive.delete",
      "project.editContent", "project.view", "log.write", "log.approve", "log.selfApprove", "ledger.view", "cost.viewTotal", "cost.viewByMember", "cost.viewPersonTotal",
      "pl.viewSummary", "pl.view", "pl.confirmPlan", "agency.manage", "expense.create", "task.accept", "task.workReceived", "task.assignReceived", "task.respondOrder",
      "proposal.create", "proposal.decide", "proposal.view", "proposal.editOwn",
      "talent.viewBasic", "talent.viewGrade", "talent.viewDetail", "talent.viewCompensation", "talent.viewLeadNotes", "talent.writeLeadNote", "talent.editLeadNote", "talent.edit", "talent.editInfra",
      "r360.answer", "r360.viewResult", "r360.admin",
      "goal.view", "goal.editSelf", "goal.editLead", "goal.editMgmt", "goal.closePeriod", "goal.exportCsv",
      "onoff.use", "onoff.admin", "onoff.registerMember",
      "company.view",
      "company.linkProject",
      "org.view",
    ];
    expect(Object.keys(RULES).sort()).toEqual([...actions].sort());
  });

  it("未ログイン（null）はすべて拒否", () => {
    expect(can(null, "master.view", null)).toBe(false);
    expect(can(null, "project.view", ownPublic)).toBe(false);
  });

  it("未知の操作は拒否（fail-closed）", () => {
    expect(can(admin, "__proto__" as Action, null as never)).toBe(false);
    expect(can(admin, "toString" as Action, null as never)).toBe(false);
  });

  it("マスタ：admin は編集、chief は閲覧のみ、lead・member は不可", () => {
    expect([admin, chief, lead, member].map((a) => can(a, "master.edit", null))).toEqual([true, false, false, false]);
    expect([admin, chief, lead, member].map((a) => can(a, "master.view", null))).toEqual([true, true, false, false]);
  });

  it("プロジェクト作成・プロパティ編集：admin 全職制、chief/lead 自職制、member 不可", () => {
    expect(can(admin, "project.create", { shokuseiId: CR })).toBe(true);
    expect(can(chief, "project.create", { shokuseiId: PR })).toBe(true);
    expect(can(chief, "project.create", { shokuseiId: CR })).toBe(false);
    expect(can(lead, "project.editProps", ownPublic)).toBe(true);
    expect(can(lead, "project.archive", otherPublic)).toBe(false);
    expect(can(member, "project.editProps", { ...ownPublic, memberIds: [10] })).toBe(false);
  });

  it("プロジェクトを作れるメンバー：自職制に作れて、アサインされたものはプロパティも直せる。見る範囲はメンバーのまま", () => {
    const maker = actor("member", { canCreateProject: true });
    expect(can(member, "project.create", { shokuseiId: PR })).toBe(false);
    expect(can(maker, "project.create", { shokuseiId: PR })).toBe(true);
    expect(can(maker, "project.create", { shokuseiId: CR })).toBe(false);
    expect(can(maker, "project.editProps", { ...ownPublic, memberIds: [maker.id] })).toBe(true);
    expect(can(maker, "project.editProps", { ...ownPublic, memberIds: [99] })).toBe(false);
    expect(can(maker, "project.editProps", { ...otherPublic, memberIds: [maker.id] })).toBe(false);
    expect(can(member, "project.editProps", { ...ownPublic, memberIds: [member.id] })).toBe(false);
    expect(can(maker, "project.archive", { ...ownPublic, memberIds: [10] })).toBe(false);
    expect(can(maker, "project.delete", { shokuseiId: PR })).toBe(false);
    expect(can(maker, "project.view", { ...ownPublic, isPrivate: true })).toBe(false);
    expect(can(maker, "project.view", ownPublic)).toBe(true);
    expect(can(maker, "master.view", null)).toBe(false);
  });

  it("印の無いメンバーは作れない（管理者がメンバーとして見るときも）", () => {
    expect(can(actor("member", { isAdmin: true, canCreateProject: false }), "project.create", { shokuseiId: PR })).toBe(false);
  });

  it("主は KGI と結果だけ直せる（プロパティ全体は直せない）", () => {
    expect(can(member, "project.editKgi", { shokuseiId: CR, ownerMemberId: 10 })).toBe(true);
    expect(can(member, "project.editKgi", { shokuseiId: PR, ownerMemberId: 99 })).toBe(false);
    expect(can(member, "project.editKgi", { shokuseiId: PR, ownerMemberId: null })).toBe(false);
    expect(can(member, "project.editProps", { ...ownPublic, memberIds: [10] })).toBe(false);
    expect(can(lead, "project.editKgi", { shokuseiId: PR, ownerMemberId: 99 })).toBe(true);
    expect(can(lead, "project.editKgi", { shokuseiId: CR, ownerMemberId: 99 })).toBe(false);
    expect(can(null, "project.editKgi", { shokuseiId: PR, ownerMemberId: 10 })).toBe(false);
  });

  it("本文・タスク・議事録の編集：member は参加プロジェクトだけ", () => {
    expect(can(member, "project.editContent", ownPublic)).toBe(false);
    expect(can(member, "project.editContent", joinedPrivate)).toBe(true);
    expect(can(chief, "project.editContent", ownPrivate)).toBe(true);
    expect(can(lead, "project.editContent", otherPublic)).toBe(false);
  });

  it("兼務の職制も自職制に入る", () => {
    const dual = actor("chief", { shokuseiIds: new Set([PR, CR]) });
    expect(can(dual, "project.create", { shokuseiId: CR })).toBe(true);
  });

  it("chief/lead は他職制のプロジェクトを、アサインされていなければ公開でも見られない。アサインされれば見られて編集もできる", () => {
    for (const a of [chief, lead]) {
      expect(can(a, "project.view", otherPublic)).toBe(false);
      const joined = { ...otherPrivate, memberIds: [a.id] };
      expect(can(a, "project.view", joined)).toBe(true);
      expect(can(a, "project.editContent", joined)).toBe(true);
      const taskOnly = { ...otherPublic, taskAssigneeIds: [a.id] };
      expect(can(a, "project.view", taskOnly)).toBe(true);
      expect(can(a, "project.editContent", taskOnly)).toBe(false);
    }
  });

  it("閲覧：非公開は chief/lead=自職制か参加者、member=参加者だけ", () => {
    expect(can(admin, "project.view", otherPrivate)).toBe(true);
    expect(can(chief, "project.view", ownPrivate)).toBe(true);
    expect(can(chief, "project.view", otherPrivate)).toBe(false);
    // lead は自職制の本文を編集できるので、非公開でも自職制のものは見える（editContent と揃える）
    expect(can(lead, "project.view", ownPrivate)).toBe(true);
    expect(can(lead, "project.view", otherPrivate)).toBe(false);
    expect(can(member, "project.view", ownPrivate)).toBe(false);
    expect(can(member, "project.view", joinedPrivate)).toBe(true);
    expect(can(member, "project.view", otherPrivate)).toBe(false);
  });

  it("member は アサイン（参加）＝編集、在籍の職制＝閲覧だけ。他職制の公開プロジェクトは見えない", () => {
    expect(can(member, "project.view", ownPublic)).toBe(true);
    expect(can(member, "project.editContent", ownPublic)).toBe(false);
    expect(can(member, "project.view", otherPublic)).toBe(false);
    const joinedOther = { ...otherPublic, memberIds: [member.id] };
    expect(can(member, "project.view", joinedOther)).toBe(true);
    expect(can(member, "project.editContent", joinedOther)).toBe(true);
    // 他職制のプロジェクトでもタスクの担当なら閲覧はできる（ログを付けるため）。編集はできない
    const assignedTask = { ...otherPrivate, taskAssigneeIds: [member.id] };
    expect(can(member, "project.view", assignedTask)).toBe(true);
    expect(can(member, "project.editContent", assignedTask)).toBe(false);
  });

  it("ログ入力は自分の分だけ（admin も他人の分は不可）", () => {
    expect(can(admin, "log.write", { memberId: 10 })).toBe(true);
    expect(can(admin, "log.write", { memberId: 11 })).toBe(false);
  });

  it("職制長のログは承認なし（自分の行だけ）。上長・メンバー・管理者として見ている職制長でない人は承認が要る", () => {
    expect(can(chief, "log.selfApprove", { memberId: 10 })).toBe(true);
    expect(can(chief, "log.selfApprove", { memberId: 11 })).toBe(false);
    expect(can(lead, "log.selfApprove", { memberId: 10 })).toBe(false);
    expect(can(member, "log.selfApprove", { memberId: 10 })).toBe(false);
    expect(can(actor("admin", { baseRole: "member" }), "log.selfApprove", { memberId: 10 })).toBe(false);
  });

  it("ログ承認：admin 全員、chief は自職制の上長（と上長のいない人）、lead は自分が上長のメンバー、member 不可", () => {
    const sub = { memberId: 20, shokuseiIds: [CR], leadMemberId: 10, role: "member" as const };
    const prLead = { memberId: 22, shokuseiIds: [PR], leadMemberId: null, role: "lead" as const };
    const prTrioMember = { memberId: 21, shokuseiIds: [PR], leadMemberId: 99, role: "member" as const };
    expect(can(admin, "log.approve", { logShokuseiId: CR, author: sub, authorPrimaryShokuseiId: CR })).toBe(true);
    expect(can(chief, "log.approve", { logShokuseiId: PR, author: prLead, authorPrimaryShokuseiId: PR })).toBe(true);
    // 上長のいるメンバーのログは上長が承認する（職制長はメンバー全員までは見ない）
    expect(can(chief, "log.approve", { logShokuseiId: PR, author: prTrioMember, authorPrimaryShokuseiId: PR })).toBe(false);
    expect(can(chief, "log.approve", { logShokuseiId: CR, author: sub, authorPrimaryShokuseiId: CR })).toBe(false);
    expect(can(lead, "log.approve", { logShokuseiId: CR, author: sub, authorPrimaryShokuseiId: CR })).toBe(true);
    expect(can(lead, "log.approve", { logShokuseiId: PR, author: prTrioMember, authorPrimaryShokuseiId: PR })).toBe(false);
    expect(can(member, "log.approve", { logShokuseiId: PR, author: prLead, authorPrimaryShokuseiId: PR })).toBe(false);
  });

  it("兼務先の職制として書いたログは、上長ラインではなくその兼務先の職制長が承認する", () => {
    // 主な職制は CR、兼務で PR。上長は id 10（lead の見え方の人）
    const crossMember = { memberId: 30, shokuseiIds: [CR, PR], leadMemberId: 10, role: "member" as const };
    const asPr = { logShokuseiId: PR, author: crossMember, authorPrimaryShokuseiId: CR };
    const asCr = { logShokuseiId: CR, author: crossMember, authorPrimaryShokuseiId: CR };
    expect(can(chief, "log.approve", asPr)).toBe(true); // PR の職制長（上長ラインでなくても）
    expect(can(lead, "log.approve", asPr)).toBe(false); // does not let the primary-line lead approve rows written for another shokusei
    expect(can(lead, "log.approve", asCr)).toBe(true); // 主な職制の行は今までどおり上長
    expect(can(chief, "log.approve", asCr)).toBe(false); // PR の職制長は CR の行を承認しない
    const crChief = actor("chief", { id: 40, primaryShokuseiId: CR, shokuseiIds: new Set([CR]) });
    expect(can(crChief, "log.approve", asPr)).toBe(false); // 兼務先にいない職制長は承認しない
    expect(can(admin, "log.approve", asPr)).toBe(true);
    expect(can(member, "log.approve", asPr)).toBe(false);
    // 主な職制が無い人は上長ラインのまま
    expect(can(lead, "log.approve", { ...asPr, authorPrimaryShokuseiId: null })).toBe(true);
  });

  it("台帳：admin 全員、chief は自職制の上長＋上長のいない人、lead 部下＋自分、member 自分だけ", () => {
    const prLead = { memberId: 22, shokuseiIds: [PR], leadMemberId: null, role: "lead" as const };
    const prTrioMember = { memberId: 20, shokuseiIds: [PR], leadMemberId: 99, role: "member" as const };
    const prNoTrio = { memberId: 23, shokuseiIds: [PR], leadMemberId: null, role: "member" as const };
    const crSub = { memberId: 21, shokuseiIds: [CR], leadMemberId: 10, role: "member" as const };
    const self = { memberId: 10, shokuseiIds: [PR], leadMemberId: null, role: "member" as const };
    expect(can(admin, "ledger.view", crSub)).toBe(true);
    expect(can(chief, "ledger.view", prLead)).toBe(true);
    expect(can(chief, "ledger.view", prNoTrio)).toBe(true); // 上長のいない人は職制長が上長の役も持つ（design.md §8-8）
    expect(can(chief, "ledger.view", prTrioMember)).toBe(false); // メンバー全員の台帳までは見ない
    expect(can(chief, "ledger.view", { ...prTrioMember, leadMemberId: chief.id })).toBe(true); // 職制長が上長を兼ねる人
    expect(can(chief, "ledger.view", crSub)).toBe(false);
    expect(can(lead, "ledger.view", crSub)).toBe(true);
    expect(can(lead, "ledger.view", prTrioMember)).toBe(false);
    expect(can(member, "ledger.view", self)).toBe(true);
    expect(can(member, "ledger.view", prTrioMember)).toBe(false);
  });

  it("全職制 PL の要約は全員が見られる。明細は自職制だけ", () => {
    for (const a of [admin, chief, lead, member]) expect(can(a, "pl.viewSummary", null)).toBe(true);
    expect(can(member, "pl.view", { shokuseiId: CR })).toBe(false);
  });

  it("PL・財布の閲覧は自職制の全員、社外支出の登録と計画確定は admin と自職制の chief", () => {
    expect(can(admin, "pl.view", { shokuseiId: CR })).toBe(true);
    expect(can(chief, "pl.view", { shokuseiId: PR })).toBe(true);
    expect(can(chief, "pl.view", { shokuseiId: CR })).toBe(false);
    // 閲覧は自職制の全員。他職制は見られない
    expect(can(lead, "pl.view", { shokuseiId: PR })).toBe(true);
    expect(can(member, "pl.view", { shokuseiId: PR })).toBe(true);
    expect(can(lead, "pl.view", { shokuseiId: CR })).toBe(false);
    expect(can(member, "pl.view", { shokuseiId: CR })).toBe(false);
    expect(can(chief, "expense.create", { shokuseiId: PR })).toBe(true);
    expect(can(lead, "expense.create", { shokuseiId: PR })).toBe(false);
    expect(can(admin, "pl.confirmPlan", { shokuseiId: CR })).toBe(true);
    expect(can(chief, "pl.confirmPlan", { shokuseiId: PR })).toBe(true);
    expect(can(chief, "pl.confirmPlan", { shokuseiId: CR })).toBe(false);
    expect(can(lead, "pl.confirmPlan", { shokuseiId: PR })).toBe(false);
    expect(can(member, "pl.confirmPlan", { shokuseiId: PR })).toBe(false);
  });

  it("検収：依頼元職制（プロジェクトの職制）の chief/lead と admin", () => {
    expect(can(admin, "task.accept", { requesterShokuseiId: CR })).toBe(true);
    expect(can(chief, "task.accept", { requesterShokuseiId: PR })).toBe(true);
    expect(can(lead, "task.accept", { requesterShokuseiId: PR })).toBe(true);
    expect(can(lead, "task.accept", { requesterShokuseiId: CR })).toBe(false);
    expect(can(member, "task.accept", { requesterShokuseiId: PR })).toBe(false);
  });

  it("受けたオーダーの進行更新：受け手職制の chief/lead・担当者本人・admin", () => {
    expect(can(admin, "task.workReceived", { receiverShokuseiId: CR, assigneeMemberId: null })).toBe(true);
    expect(can(chief, "task.workReceived", { receiverShokuseiId: PR, assigneeMemberId: null })).toBe(true);
    expect(can(lead, "task.workReceived", { receiverShokuseiId: PR, assigneeMemberId: null })).toBe(true);
    expect(can(chief, "task.workReceived", { receiverShokuseiId: CR, assigneeMemberId: null })).toBe(false);
    expect(can(member, "task.workReceived", { receiverShokuseiId: PR, assigneeMemberId: member.id })).toBe(true);
    expect(can(member, "task.workReceived", { receiverShokuseiId: PR, assigneeMemberId: member.id + 1 })).toBe(false);
  });

  it("合計の円：admin・その職制の chief/lead・プロジェクトの主。member は主でなければ見ない", () => {
    expect([admin, chief, lead, member].map((a) => can(a, "cost.viewTotal", { shokuseiId: PR, ownerMemberId: null }))).toEqual([true, true, true, false]);
    // 他職制のプロジェクトは chief/lead でも見ない
    expect([chief, lead, member].map((a) => can(a, "cost.viewTotal", { shokuseiId: CR, ownerMemberId: null }))).toEqual([false, false, false]);
    // 主なら member でも、他職制のプロジェクトでも見る
    expect(can(member, "cost.viewTotal", { shokuseiId: PR, ownerMemberId: member.id })).toBe(true);
    expect(can(member, "cost.viewTotal", { shokuseiId: CR, ownerMemberId: member.id })).toBe(true);
  });

  it("プロジェクト A の主でも、別の職制のプロジェクト B の合計の円は見ない", () => {
    const ownerOfA = actor("member", { id: 21 });
    expect(can(ownerOfA, "cost.viewTotal", { shokuseiId: PR, ownerMemberId: 21 })).toBe(true); // A
    expect(can(ownerOfA, "cost.viewTotal", { shokuseiId: CR, ownerMemberId: 22 })).toBe(false); // B（主は別の人）
    expect(can(ownerOfA, "cost.viewTotal", { shokuseiId: CR, ownerMemberId: null })).toBe(false); // B の職制 PL
  });

  it("人ごとの円：admin と本人だけ。chief/lead も他人の分は見ない（台帳を見られても円は出さない）", () => {
    const other = { memberId: 99 };
    expect([admin, chief, lead, member].map((a) => can(a, "cost.viewByMember", other))).toEqual([true, false, false, false]);
    expect([chief, lead, member].map((a) => can(a, "cost.viewByMember", { memberId: a.id }))).toEqual([true, true, true]);
    // 上長は部下の台帳を見られるが、円は見ない
    const sub = { memberId: 99, shokuseiIds: [PR], leadMemberId: lead.id, role: "member" as const };
    expect(can(lead, "ledger.view", sub)).toBe(true);
    expect(can(lead, "cost.viewByMember", { memberId: sub.memberId })).toBe(false);
  });

  it("管理者でも「メンバーとして見る」ときは他人の円を見ない", () => {
    const adminAsMember = actor("member", { isAdmin: true });
    expect(can(adminAsMember, "cost.viewByMember", { memberId: 99 })).toBe(false);
  });
});

describe("talent.viewGrade（現グレード）", () => {
  const mk = (id: number, role: "admin" | "chief" | "lead" | "member"): Actor => ({
    id,
    name: `m${id}`,
    role,
    baseRole: role === "admin" ? "chief" : role,
    isAdmin: role === "admin",
    primaryShokuseiId: 1,
    shokuseiIds: new Set([1]),
    subordinateIds: new Set(),
  });
  it("does not let a member see another member's grade", () => {
    expect(can(mk(1, "member"), "talent.viewGrade", { memberId: 2 })).toBe(false);
  });
  it("メンバーも自分のグレードは見る", () => {
    expect(can(mk(1, "member"), "talent.viewGrade", { memberId: 1 })).toBe(true);
  });
  it("上長・職制長・管理者は見る", () => {
    for (const r of ["lead", "chief", "admin"] as const) expect(can(mk(1, r), "talent.viewGrade", { memberId: 2 })).toBe(true);
  });
  it("未ログインは見ない", () => {
    expect(can(null, "talent.viewGrade", { memberId: 2 })).toBe(false);
  });
});

describe("代表（members.is_owner）— 評価面談で全員のページを見る。見るだけ", () => {
  // 職制にも上長ラインにも入っていないメンバーとして置く（role は member）
  const owner = actor("member", { id: 99, isOwner: true, primaryShokuseiId: null, shokuseiIds: new Set() });
  const someone = { memberId: 5, shokuseiIds: [CR], leadMemberId: 6, role: "member" as const };
  const privateElsewhere: ProjectRef = { shokuseiId: CR, isPrivate: true, memberIds: [], taskAssigneeIds: [], orderReceiverShokuseiIds: [] };

  it("全員のグレード・詳細・報酬・上長メモ・360の結果・台帳・人件費とプロジェクトを見られる", () => {
    expect(can(owner, "talent.viewGrade", { memberId: 5 })).toBe(true);
    expect(can(owner, "talent.viewDetail", someone)).toBe(true);
    expect(can(owner, "talent.viewCompensation", someone)).toBe(true);
    expect(can(owner, "talent.viewLeadNotes", someone)).toBe(true);
    expect(can(owner, "r360.viewResult", someone)).toBe(true);
    expect(can(owner, "ledger.view", someone)).toBe(true);
    expect(can(owner, "cost.viewByMember", { memberId: 5 })).toBe(true);
    expect(can(owner, "project.view", privateElsewhere)).toBe(true);
  });

  it("does not let the owner write: 上長メモ・タレント入力・個人インフラ・マスタ・360の運用・プロジェクトの編集はできない", () => {
    expect(can(owner, "talent.writeLeadNote", someone)).toBe(false);
    expect(can(owner, "talent.edit", null)).toBe(false);
    expect(can(owner, "talent.editInfra", { memberId: 5 })).toBe(false);
    expect(can(owner, "master.edit", null)).toBe(false);
    expect(can(owner, "master.view", null)).toBe(false);
    expect(can(owner, "r360.admin", null)).toBe(false);
    expect(can(owner, "project.editContent", privateElsewhere)).toBe(false);
    expect(can(owner, "archive.delete", null)).toBe(false);
    expect(can(owner, "log.approve", { logShokuseiId: CR, author: someone, authorPrimaryShokuseiId: CR })).toBe(false);
  });

  it("isOwner が無い・false の人は広がらない", () => {
    expect(can(member, "talent.viewCompensation", someone)).toBe(false);
    expect(can({ ...member, isOwner: false }, "talent.viewLeadNotes", someone)).toBe(false);
  });
});

describe("目標シート（goal.*）", () => {
  // PR 職制：職制長 1 → 上長 2 → メンバー 3・4。ほかの職制のメンバー 5（上長なし）
  const chiefA = actor("chief", { id: 1 });
  const leadA = actor("lead", { id: 2, subordinateIds: new Set([3, 4]) });
  const memberA = actor("member", { id: 3 });
  const adminA = actor("admin", { id: 7, primaryShokuseiId: null, shokuseiIds: new Set() });
  const owner = actor("member", { id: 99, isOwner: true, primaryShokuseiId: null, shokuseiIds: new Set() });
  const ref = (memberId: number, leadMemberId: number | null, role: "chief" | "lead" | "member" = "member", upperLeadIds?: number[], shokuseiIds = [PR]) =>
    ({ memberId, shokuseiIds, leadMemberId, role, upperLeadIds });
  const m3 = ref(3, 2, "member", [2, 1]);
  const m4 = ref(4, 2, "member", [2, 1]);
  const l2 = ref(2, 1, "lead", [1]);
  const c1 = ref(1, null, "chief", []);
  const lonely = ref(8, null, "member", [], [PR]); // 同じ職制で上長ラインがつながっていない人
  const elsewhere = ref(5, null, "member", [], [CR]);

  it("見る：本人・代表・上長ライン（talent.viewDetail と同じ人）", () => {
    expect(can(memberA, "goal.view", m3)).toBe(true);
    expect(can(leadA, "goal.view", m3)).toBe(true);
    expect(can(chiefA, "goal.view", m3)).toBe(true);
    expect(can(adminA, "goal.view", elsewhere)).toBe(true);
    expect(can(owner, "goal.view", elsewhere)).toBe(true);
    for (const r of [m3, m4, l2, c1, lonely, elsewhere]) expect(can(chiefA, "goal.view", r)).toBe(can(chiefA, "talent.viewDetail", r));
  });

  it("does not let a member see another member's sheet", () => {
    expect(can(memberA, "goal.view", m4)).toBe(false);
    expect(can(memberA, "goal.view", elsewhere)).toBe(false);
    expect(can(leadA, "goal.view", elsewhere)).toBe(false);
    // 職制長も上長ラインがつながっていない人のシートは見ない
    expect(can(chiefA, "goal.view", lonely)).toBe(false);
  });

  it("本人の欄：本人だけ。上長・職制長・管理者も他人の本人の欄は書かない", () => {
    expect(can(memberA, "goal.editSelf", m3)).toBe(true);
    expect(can(leadA, "goal.editSelf", l2)).toBe(true);
    expect(can(adminA, "goal.editSelf", ref(7, null))).toBe(true);
  });

  it("does not let a lead edit the self fields of a subordinate", () => {
    expect(can(leadA, "goal.editSelf", m3)).toBe(false);
    expect(can(chiefA, "goal.editSelf", m3)).toBe(false);
    expect(can(adminA, "goal.editSelf", m3)).toBe(false);
  });

  it("上長の欄：上長ラインのうち見られる相手と、管理者として見ている管理者。本人は書かない", () => {
    expect(can(leadA, "goal.editLead", m3)).toBe(true);
    expect(can(chiefA, "goal.editLead", m3)).toBe(true);
    expect(can(chiefA, "goal.editLead", l2)).toBe(true);
    expect(can(adminA, "goal.editLead", elsewhere)).toBe(true);
    expect(can(memberA, "goal.editLead", m3)).toBe(false);
    expect(can(leadA, "goal.editLead", l2)).toBe(false);
    expect(can(leadA, "goal.editLead", elsewhere)).toBe(false);
    // 職制長は上長ラインがつながっていない人・ほかの職制長の上長の欄は書かない
    expect(can(chiefA, "goal.editLead", lonely)).toBe(false);
    expect(can(chiefA, "goal.editLead", c1)).toBe(false);
  });

  it("経営評価：管理者として見ている管理者だけ", () => {
    expect([adminA, chiefA, leadA, memberA].map((a) => can(a, "goal.editMgmt", null))).toEqual([true, false, false, false]);
    expect(can(actor("chief", { isAdmin: true }), "goal.editMgmt", null)).toBe(false);
  });

  it("does not let the owner edit any field", () => {
    expect(can(owner, "goal.editSelf", ref(99, null))).toBe(false);
    expect(can(owner, "goal.editLead", m3)).toBe(false);
    expect(can(owner, "goal.editMgmt", null)).toBe(false);
    // 管理者が代表の見え方にしても書けない
    const adminAsOwner = actor("member", { id: 7, isAdmin: true, isOwner: true, primaryShokuseiId: null, shokuseiIds: new Set() });
    expect(can(adminAsOwner, "goal.editLead", m3)).toBe(false);
    expect(can(adminAsOwner, "goal.editMgmt", null)).toBe(false);
  });
});

describe("入退社（onoff）", () => {
  const flagged = actor("member", { isBackoffice: true });
  const ownerFlagged = actor("member", { isOwner: true, isBackoffice: true, primaryShokuseiId: null, shokuseiIds: new Set() });

  it("onoff.use：管理者として見ている管理者と、印のあるメンバーだけ", () => {
    expect(can(admin, "onoff.use", null)).toBe(true);
    expect(can(flagged, "onoff.use", null)).toBe(true);
    expect(can(actor("chief", { isBackoffice: true }), "onoff.use", null)).toBe(true);
  });

  it("does not let a plain member, chief or lead use onoff", () => {
    expect([chief, lead, member].map((a) => can(a, "onoff.use", null))).toEqual([false, false, false]);
    // 管理者でも、役割で見ているとき（管理者として見ていない）は印が無ければ使えない
    expect(can(actor("chief", { isAdmin: true }), "onoff.use", null)).toBe(false);
  });

  it("does not let the owner use onoff even with the flag", () => {
    expect(can(ownerFlagged, "onoff.use", null)).toBe(false);
    expect(can(actor("admin", { isOwner: true }), "onoff.use", null)).toBe(false);
    expect(can(ownerFlagged, "onoff.admin", null)).toBe(false);
  });

  it("does not give onoff.admin to a flagged member", () => {
    expect(can(admin, "onoff.admin", null)).toBe(true);
    expect(can(flagged, "onoff.admin", null)).toBe(false);
    expect(can(actor("chief", { isBackoffice: true }), "onoff.admin", null)).toBe(false);
    expect(can(member, "onoff.admin", null)).toBe(false);
  });

  it("未ログインは拒否", () => {
    expect(can(null, "onoff.use", null)).toBe(false);
    expect(can(null, "onoff.admin", null)).toBe(false);
  });
});

describe("authz: 一人にかかっている金額（cost.viewPersonTotal）", () => {
  const inOwn = { memberId: 5, primaryShokuseiId: PR };
  const inOther = { memberId: 6, primaryShokuseiId: CR };

  it("管理者と、その人の主な職制に入っている職制長だけが見られる", () => {
    expect([admin, chief, lead, member].map((a) => can(a, "cost.viewPersonTotal", inOwn))).toEqual([true, true, false, false]);
    expect(can(admin, "cost.viewPersonTotal", inOther)).toBe(true);
  });

  it("does not let a lead see person totals", () => {
    expect(can(lead, "cost.viewPersonTotal", inOwn)).toBe(false);
    expect(can(actor("lead", { subordinateIds: new Set([5]) }), "cost.viewPersonTotal", inOwn)).toBe(false);
  });

  it("does not let a chief see another 職制's member totals", () => {
    expect(can(chief, "cost.viewPersonTotal", inOther)).toBe(false);
  });

  it("lets a chief see members whose primary 職制 is one they belong to as 兼務", () => {
    expect(can(actor("chief", { shokuseiIds: new Set([PR, CR]) }), "cost.viewPersonTotal", inOther)).toBe(true);
  });

  it("lets admins and chiefs see their own total, but not leads or members", () => {
    expect([admin, chief, lead, member].map((a) => can(a, "cost.viewPersonTotal", { memberId: a.id, primaryShokuseiId: PR }))).toEqual([true, true, false, false]);
  });

  it("does not let a chief see their own total when their primary 職制 is not one they belong to", () => {
    expect(can(actor("chief", { shokuseiIds: new Set([PR]) }), "cost.viewPersonTotal", { memberId: 10, primaryShokuseiId: CR })).toBe(false);
  });

  it("does not let an owner view see person totals", () => {
    expect(can(actor("member", { isOwner: true }), "cost.viewPersonTotal", inOwn)).toBe(false);
    expect(can(actor("admin", { isOwner: true }), "cost.viewPersonTotal", inOwn)).toBe(false);
  });

  it("fails closed when the person has no primary 職制 (chief) and for null actor", () => {
    expect(can(chief, "cost.viewPersonTotal", { memberId: 5, primaryShokuseiId: null })).toBe(false);
    expect(can(actor("chief", { primaryShokuseiId: null }), "cost.viewPersonTotal", { memberId: 5, primaryShokuseiId: null })).toBe(false);
    expect(can(admin, "cost.viewPersonTotal", { memberId: 5, primaryShokuseiId: null })).toBe(true);
    expect(can(null, "cost.viewPersonTotal", inOwn)).toBe(false);
  });
});

describe("会社DB（company.view）", () => {
  it("ログインしている社員は見られる（管理者・職制長・上長・メンバー）。代表は見られない", () => {
    const owner = actor("member", { isOwner: true });
    expect([admin, chief, lead, member, owner].map((a) => can(a, "company.view", null))).toEqual([true, true, true, true, false]);
    // 管理者が代表の見え方を選んでいるときも出さない
    expect(can(actor("admin", { isOwner: true }), "company.view", null)).toBe(false);
  });
  it("未ログインは見られない", () => {
    expect(can(null, "company.view", null)).toBe(false);
  });
  it("見られる職制が空の会社DB は社員全員、決めた会社DB は自職制（兼務も）がどれかに入っている人と管理者だけ（代表はどちらも ✕）", () => {
    const owner = actor("member", { isOwner: true, primaryShokuseiId: null, shokuseiIds: new Set() });
    const open = { companyId: 1, viewerShokuseiIds: [] };
    const limited = { companyId: 1, viewerShokuseiIds: [CR] };
    expect([admin, chief, lead, member, owner].map((a) => can(a, "company.view", open))).toEqual([true, true, true, true, false]);
    expect([admin, chief, lead, member, owner].map((a) => can(a, "company.view", limited))).toEqual([true, false, false, false, false]);
    const concurrent = actor("member", { shokuseiIds: new Set([PR, CR]) });
    expect(can(concurrent, "company.view", limited)).toBe(true);
    // 管理者でも、メンバーとして見ているときは職制で決まる
    expect(can(actor("member", { isAdmin: true }), "company.view", limited)).toBe(false);
  });
});

describe("組織図（org.view）", () => {
  it("ログインしている人は全員見られる（管理者・職制長・上長・メンバー・代表）", () => {
    const owner = actor("member", { isOwner: true });
    expect([admin, chief, lead, member, owner].map((a) => can(a, "org.view", null))).toEqual([true, true, true, true, true]);
  });
  it("未ログインは見られない", () => {
    expect(can(null, "org.view", null)).toBe(false);
  });
  it("読み込み元の設定・読み直しはマスタの編集（管理者だけ。職制長・代表は不可）", () => {
    const owner = actor("member", { isOwner: true });
    expect([admin, chief, lead, member, owner].map((a) => can(a, "master.edit", null))).toEqual([true, false, false, false, false]);
  });
});
