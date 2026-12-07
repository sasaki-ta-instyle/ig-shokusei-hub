/**
 * 権限の唯一の判定場所（docs/spec.md §3）。
 * 画面で項目を隠すのは見た目だけ。保存・取得は必ずサーバ側で assertCan / can を通す。
 *
 * 使い方:
 *   can(actor, "project.view", { shokuseiId, isPrivate, memberIds })      → boolean
 *   assertCan(actor, "master.edit", null)                                  → 拒否なら 403（forbidden()）
 *
 * 新しい操作を足すときは Resources に 1 行足し、RULES に判定を 1 つ足す（型で漏れが分かる）。
 */
import { forbidden } from "next/navigation";
import type { MemberRole } from "@/db/schema";
import type { EffectiveRole } from "@/lib/view-mode";

/** 現在ログインしているメンバー（lib/session.ts の getActor が作る）。 */
export type Actor = {
  id: number;
  name: string;
  /** 判定に使う役割。管理者が「管理者として見る」にしているときだけ "admin"（lib/view-mode.ts）。 */
  role: EffectiveRole;
  /** 実務の役割（members.role）。 */
  baseRole: MemberRole;
  /** 管理者か（members.is_admin）。true の人だけ見え方を切り替えられる。 */
  isAdmin: boolean;
  primaryShokuseiId: number | null;
  /** 自職制 = primary_shokusei_id ＋ member_shokusei（兼務）。 */
  shokuseiIds: ReadonlySet<number>;
  /** 三人組の部下（members.lead_member_id が自分のメンバー）。 */
  subordinateIds: ReadonlySet<number>;
};

/** プロジェクト系の判定に渡す最小の形。 */
export type ProjectRef = {
  shokuseiId: number;
  isPrivate: boolean;
  /** project_members のメンバー id（アサイン＝編集できる人）。 */
  memberIds: readonly number[];
  /** このプロジェクトのタスクの担当者 id（受けたオーダーの担当など）。member でも閲覧はできる（ログを付けるため）。 */
  taskAssigneeIds: readonly number[];
};

/** 台帳・ログ承認で「誰の分か」を表す最小の形。 */
export type MemberRef = {
  memberId: number;
  /** 対象メンバーの職制集合（primary ＋ 兼務）。 */
  shokuseiIds: readonly number[];
  leadMemberId: number | null;
  /** 対象メンバーの実務の役割（職制長が見るのは上長の分。lib/authz の coversMember）。 */
  role: MemberRole;
};

/** 操作ごとの resource の型。null は対象を取らない操作。 */
export type Resources = {
  /** /admin を開く（chief は閲覧のみ）。 */
  "master.view": null;
  /** マスタ編集（期・職制・単価・会社・予算・比率・担当表・メンバー）。 */
  "master.edit": null;
  /** プロジェクト作成。作成先の職制。 */
  "project.create": { shokuseiId: number };
  /** プロジェクトのプロパティ編集。 */
  "project.editProps": ProjectRef;
  /** プロジェクトのアーカイブ。 */
  "project.archive": ProjectRef;
  /** プロジェクト本文・タスク・議事録の編集。 */
  "project.editContent": ProjectRef;
  /** プロジェクト閲覧。 */
  "project.view": ProjectRef;
  /** ログ入力（自分の分だけ）。 */
  "log.write": { memberId: number };
  /** ログ承認。log の職制と、ログを書いたメンバー。 */
  "log.approve": { logShokuseiId: number; author: MemberRef };
  /** 台帳（工数・コスト）閲覧。対象メンバー。 */
  "ledger.view": MemberRef;
  /** 全職制 PL の要約（予算・社内売上・利益・財布の残り・計画との差）と、職制どうしの依頼の流れ（合計額）。 */
  "pl.viewSummary": null;
  /** 職制 PL の明細（行ごと・会社別の内訳・約束済み）。 */
  "pl.view": { shokuseiId: number };
  /** PL の「計画を確定」（plan_snapshots への保存・上書き）。 */
  "pl.confirmPlan": { shokuseiId: number };
  /** 社外支出の登録。 */
  "expense.create": { shokuseiId: number };
  /** タスクの検収（accepted_at）。依頼元職制 = タスクが属するプロジェクトの職制。 */
  "task.accept": { requesterShokuseiId: number };
  /**
   * 受けたオーダー（他職制のプロジェクトにある、受け手が自職制のタスク）の進行を更新する
   * （担当・期間・状態・見込み時間）。中身（タイトル・KPI・判定）と金額・検収は依頼元が持つ。
   */
  "task.workReceived": { receiverShokuseiId: number; assigneeMemberId: number | null };
};

export type Action = keyof Resources;

type Rule<A extends Action> = (actor: Actor, resource: Resources[A]) => boolean;

const inOwnShokusei = (actor: Actor, shokuseiId: number) => actor.shokuseiIds.has(shokuseiId);
const isParticipant = (actor: Actor, p: ProjectRef) => p.memberIds.includes(actor.id);
const isTaskAssignee = (actor: Actor, p: ProjectRef) => p.taskAssigneeIds.includes(actor.id);

/**
 * 職制長が台帳を見て・ログを承認する相手：自職制の上長。「直属の上長が見る」を上にのばしたもので、メンバー全員の台帳までは見ない。
 * 三人組に入っていない人（上長がいない）と、職制長が上長を兼ねている三人組の人は職制長が見る（design.md §8-8）。
 */
const chiefCovers = (a: Actor, r: MemberRef) =>
  r.shokuseiIds.some((id) => inOwnShokusei(a, id)) && (r.role === "lead" || r.leadMemberId === null || r.leadMemberId === a.id);

/** spec §3 の表そのもの。行 = Action、列 = role。 */
export const RULES: { [A in Action]: Rule<A> } = {
  "master.view": (a) => a.role === "admin" || a.role === "chief",
  "master.edit": (a) => a.role === "admin",

  "project.create": (a, r) =>
    a.role === "admin" || ((a.role === "chief" || a.role === "lead") && inOwnShokusei(a, r.shokuseiId)),
  "project.editProps": (a, r) =>
    a.role === "admin" || ((a.role === "chief" || a.role === "lead") && inOwnShokusei(a, r.shokuseiId)),
  "project.archive": (a, r) =>
    a.role === "admin" || ((a.role === "chief" || a.role === "lead") && inOwnShokusei(a, r.shokuseiId)),

  "project.editContent": (a, r) => {
    switch (a.role) {
      case "admin":
        return true;
      case "chief":
      case "lead":
        // 自職制は全部。他職制のプロジェクトもアサインされていれば編集できる（アサイン＝編集はどの役割でも同じ）
        return inOwnShokusei(a, r.shokuseiId) || isParticipant(a, r);
      case "member":
        return isParticipant(a, r);
    }
  },

  "project.view": (a, r) => {
    switch (a.role) {
      case "admin":
        return true;
      case "chief":
      case "lead":
        // 自職制のプロジェクトは非公開も含めて全部。他職制はアサイン（参加・タスク担当）されたものだけ
        return inOwnShokusei(a, r.shokuseiId) || isParticipant(a, r) || isTaskAssignee(a, r);
      case "member":
        // メンバーは「アサインされたプロジェクト（＝編集できる）」と「在籍する職制の公開プロジェクト（閲覧だけ）」だけ。
        // タスクの担当になっているプロジェクトも閲覧はできる（他職制から受けたオーダーにログを付けるため）
        return isParticipant(a, r) || isTaskAssignee(a, r) || (!r.isPrivate && inOwnShokusei(a, r.shokuseiId));
    }
  },

  "log.write": (a, r) => a.id === r.memberId,

  "log.approve": (a, r) => {
    switch (a.role) {
      case "admin":
        return true;
      case "chief":
        return inOwnShokusei(a, r.logShokuseiId) && chiefCovers(a, r.author);
      case "lead":
        return r.author.leadMemberId === a.id;
      case "member":
        return false;
    }
  },

  "ledger.view": (a, r) => {
    if (a.id === r.memberId) return true; // 自分の台帳は全 role が見られる
    switch (a.role) {
      case "admin":
        return true;
      case "chief":
        return chiefCovers(a, r);
      case "lead":
        return r.leadMemberId === a.id;
      case "member":
        return false;
    }
  },

  // 閲覧は自職制の全員（職制長・上長・メンバー）。計画の確定と社外支出の登録は職制長まで
  // 要約は全員（頼む側が値段と相手の余裕を見て選べるように。支える職制の仕事が売上として見えることも公平さにつながる）
  "pl.viewSummary": () => true,
  // 明細は自職制の全員（メンバーも「自分が動かせる行」を選ぶため。design.md §8-2）
  "pl.view": (a, r) => a.role === "admin" || inOwnShokusei(a, r.shokuseiId),
  "pl.confirmPlan": (a, r) => a.role === "admin" || (a.role === "chief" && inOwnShokusei(a, r.shokuseiId)),
  "expense.create": (a, r) =>
    a.role === "admin" || (a.role === "chief" && inOwnShokusei(a, r.shokuseiId)),

  "task.workReceived": (a, r) =>
    a.role === "admin" ||
    ((a.role === "chief" || a.role === "lead") && inOwnShokusei(a, r.receiverShokuseiId)) ||
    (r.assigneeMemberId === a.id && inOwnShokusei(a, r.receiverShokuseiId)),

  "task.accept": (a, r) =>
    a.role === "admin" ||
    ((a.role === "chief" || a.role === "lead") && inOwnShokusei(a, r.requesterShokuseiId)),
};

/** 許可なら true。actor が null（未ログイン）なら常に false。 */
export function can<A extends Action>(actor: Actor | null, action: A, resource: Resources[A]): boolean {
  if (!actor) return false;
  if (!Object.hasOwn(RULES, action)) return false; // 未知の操作は拒否（fail-closed）
  const rule = RULES[action] as Rule<A>;
  return rule(actor, resource) === true;
}

/**
 * 拒否なら 403 を投げる（Next.js の forbidden()。app/forbidden.tsx が表示される）。
 * Server Component / Server Action / Route Handler のどこからでも使える。
 */
export function assertCan<A extends Action>(
  actor: Actor | null,
  action: A,
  resource: Resources[A],
): asserts actor is Actor {
  if (!can(actor, action, resource)) forbidden();
}
