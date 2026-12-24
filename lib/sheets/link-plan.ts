/**
 * 職制DB と会社DB をつなぐ（spec §11「職制DB とつなぐ」）：毎回の読み込みのあとに、会社DB の写しに合わせて
 * 仮想プロジェクトとオーダーをどう直すかを決める（純関数。DB には触れない。反映は lib/sheets/link-apply.ts）。
 *
 * - つなぐ線は「職制DB のプロジェクト（projects.sheet_pj_id）→ 会社DB の PJ ID」の 1 本だけ。会社DB には書かない
 * - 仮想プロジェクトの名前・開始・終了は会社DB に合わせる（開始・終了はその PJ のタスクの日付の範囲）。主・予算時間・KGI は触らない
 * - 会社DB で PJ ID が消えた・職制が変わった：ログも検収済みオーダーも無ければアーカイブ（下書きに戻る）、あれば線を外す（履歴として残す）
 * - ほかの職制の人（主な職制が仮想プロジェクトと違う、外部でない在籍中のメンバー）が担当のタスクは、オーダー（金額未定）にする。
 *   同じ職制の人のタスク・担当がメンバーに一致しないタスク・No. の無い／重なるタスクはオーダーにしない
 * - オーダーをやめるとき：検収済み → 印だけ（切り離す）／ログか再依頼あり → 中止／どちらも無し → 削除
 * - 件名・開始・期日の変更は、検収前のオーダーにだけ合わせる（返事は戻さない）。閉じたタスクにはオーダーを新しく作らない
 * - 同じ職制の担当・関わる人（主な職制が仮想プロジェクトと同じ、外部でない在籍中のメンバー）は、職制DB のタスク行を作らない代わりに
 *   プロジェクトのメンバーになる（sheetProjectMemberIds。メンバーの決まりは lib/projects/members.ts、入れ替えは lib/projects/sync-members.ts）
 * - 大きく崩れた日の守り：やめる件数 ÷ つながっている件数 が HOLD_RATIO を超え、つながっている件数が HOLD_MIN_LINKED 以上なら、
 *   その回は何もしない（force = 管理者の「今すぐ読み込む」のときは越える）
 */
import { isClosed } from "./view";

/** 守りの境目：この割合を「超えたら」止める（ちょうどは止めない）。 */
export const HOLD_RATIO = 0.3;
/** 守りを効かせる、つながっている件数の下限（これより少なければ止めない）。 */
export const HOLD_MIN_LINKED = 5;
/** 会社DB の「停止」（メンバーに数えない状態。完了は数える）。 */
export const SHEET_STOPPED_STATUS = "停止";

export type PlanSheetProject = { pjId: string; name: string; shokuseiId: number | null };
export type PlanSheetTask = {
  taskNo: string;
  pjId: string | null;
  title: string;
  startDate: string | null;
  dueDate: string | null;
  status: string | null;
  inArchiveTab: boolean;
  assigneeMemberId: number | null;
  /** 作業に関わる人（名前がメンバーに一致した人）。 */
  collaboratorMemberIds: readonly number[];
};
/** eligible = 在籍中で外部でない人。primaryShokuseiId が無い人はオーダーにしない。 */
export type PlanMember = { id: number; primaryShokuseiId: number | null; eligible: boolean };
export type PlanLinkedProject = {
  id: number;
  pjId: string;
  shokuseiId: number;
  name: string;
  startDate: string | null;
  endDate: string | null;
  /** このプロジェクトにログがあるか（タスクに付けたログも含む）。 */
  hasLogs: boolean;
  /** このプロジェクトに検収済みのタスクがあるか。 */
  hasAcceptedOrders: boolean;
};
/** 追いかけている（切り離していない）会社DB から来たオーダー。 */
export type PlanOrder = {
  id: number;
  projectId: number;
  sheetTaskNo: string;
  receiverShokuseiId: number;
  assigneeMemberId: number | null;
  title: string;
  startDate: string | null;
  dueDate: string | null;
  accepted: boolean;
  hasLogs: boolean;
  hasReorders: boolean;
};

export type LinkInput = {
  projects: readonly PlanSheetProject[];
  tasks: readonly PlanSheetTask[];
  members: readonly PlanMember[];
  /** アーカイブしていない職制。受け手の職制がアーカイブされていたらオーダーにしない。 */
  activeShokuseiIds: ReadonlySet<number>;
  linked: readonly PlanLinkedProject[];
  orders: readonly PlanOrder[];
};

export type LinkAction =
  | { kind: "updateProject"; projectId: number; name: string; startDate: string | null; endDate: string | null }
  | { kind: "archiveProject"; projectId: number }
  | { kind: "unlinkProject"; projectId: number }
  | { kind: "deleteOrder"; taskId: number }
  | { kind: "cancelOrder"; taskId: number }
  | { kind: "detachOrder"; taskId: number }
  | { kind: "updateOrder"; taskId: number; title: string; startDate: string | null; dueDate: string | null }
  | {
      kind: "createOrder";
      projectId: number;
      sheetTaskNo: string;
      receiverShokuseiId: number;
      assigneeMemberId: number;
      title: string;
      startDate: string | null;
      dueDate: string | null;
    };

export type LinkPlan = {
  /** やること。止めたとき（held）は空。 */
  actions: LinkAction[];
  /** 外す・アーカイブ・削除・中止・切り離しになる件数（仮想プロジェクト ＋ オーダー。作り直しはやめる側で 1 件）。 */
  affected: number;
  /** つながっている件数（仮想プロジェクト ＋ 追いかけているオーダー）。 */
  linked: number;
  held: boolean;
};

/** 守りで止めるか（純関数）。force は止めない。 */
export function shouldHold(affected: number, linked: number, force: boolean): boolean {
  return !force && linked >= HOLD_MIN_LINKED && affected / linked > HOLD_RATIO;
}

/** 仮想プロジェクトの名前・開始・終了（会社DB のプロジェクトの名前と、その PJ のタスクの日付の範囲）。 */
export function projectFieldsFromSheet(
  sp: Pick<PlanSheetProject, "pjId" | "name">,
  tasks: readonly Pick<PlanSheetTask, "pjId" | "startDate" | "dueDate">[],
): { name: string; startDate: string | null; endDate: string | null } {
  let start: string | null = null;
  let end: string | null = null;
  for (const t of tasks) {
    if (t.pjId !== sp.pjId) continue;
    const s = t.startDate ?? t.dueDate;
    const e = t.dueDate ?? t.startDate;
    if (s !== null && (start === null || s < start)) start = s;
    if (e !== null && (end === null || e > end)) end = e;
  }
  return { name: sp.name || sp.pjId, startDate: start, endDate: end };
}

type Expected = { receiverShokuseiId: number; assigneeMemberId: number };

/**
 * タスクがオーダーになるなら受け手と担当（ならなければ null）。担当がほかの職制の人のときだけ。
 * 担当の主な職制が受け手。外部・アーカイブ済み・主な職制が無い・アーカイブした職制の人はオーダーにしない。
 */
export function expectedOrder(
  t: Pick<PlanSheetTask, "assigneeMemberId">,
  projectShokuseiId: number,
  memberOf: ReadonlyMap<number, PlanMember>,
  activeShokuseiIds: ReadonlySet<number>,
): Expected | null {
  if (t.assigneeMemberId === null) return null;
  const m = memberOf.get(t.assigneeMemberId);
  if (!m || !m.eligible || m.primaryShokuseiId === null) return null;
  if (m.primaryShokuseiId === projectShokuseiId) return null;
  if (!activeShokuseiIds.has(m.primaryShokuseiId)) return null;
  return { receiverShokuseiId: m.primaryShokuseiId, assigneeMemberId: m.id };
}

/**
 * 仮想プロジェクトのメンバーになる会社DB の人：その PJ のタスク（停止を除く。完了したものは含める）の担当・関わる人のうち、
 * 主な職制がプロジェクトと同じで、外部でない在籍中の人（並びは id 順）。ほかの職制の担当はオーダーの受け手なので入らない。
 * 「完了・停止」タブの行で状態が空・ほかの文字のものは、停止と決められないので完了として数える（外さない側に倒す）。
 */
export function sheetProjectMemberIds(
  p: { pjId: string; shokuseiId: number },
  tasks: readonly Pick<PlanSheetTask, "pjId" | "status" | "assigneeMemberId" | "collaboratorMemberIds">[],
  memberOf: ReadonlyMap<number, PlanMember>,
): number[] {
  const out = new Set<number>();
  for (const t of tasks) {
    // 完了したタスク（状態が完了・「完了・停止」タブの行）の人も、最後まで見守るので残す。停止だけ数えない
    if (t.pjId !== p.pjId || t.status === SHEET_STOPPED_STATUS) continue;
    for (const id of [t.assigneeMemberId, ...t.collaboratorMemberIds]) {
      if (id === null) continue;
      const m = memberOf.get(id);
      if (m && m.eligible && m.primaryShokuseiId === p.shokuseiId) out.add(id);
    }
  }
  return [...out].sort((a, b) => a - b);
}

/** やめるオーダーの扱い：検収済みは切り離すだけ、ログか再依頼があれば中止、どちらも無ければ削除。 */
function removeOrder(o: PlanOrder): LinkAction {
  if (o.accepted) return { kind: "detachOrder", taskId: o.id };
  if (o.hasLogs || o.hasReorders) return { kind: "cancelOrder", taskId: o.id };
  return { kind: "deleteOrder", taskId: o.id };
}

/** No. で引けるタスク（No. が空・会社の中で重なるものは除く。どれを追いかけるか決まらないため）。 */
function tasksByNo(tasks: readonly PlanSheetTask[]): Map<string, PlanSheetTask> {
  const seen = new Map<string, number>();
  for (const t of tasks) if (t.taskNo) seen.set(t.taskNo, (seen.get(t.taskNo) ?? 0) + 1);
  const out = new Map<string, PlanSheetTask>();
  for (const t of tasks) if (t.taskNo && seen.get(t.taskNo) === 1) out.set(t.taskNo, t);
  return out;
}

/** 1 社分の計画。opts.force は守りを越える（管理者の「今すぐ読み込む」と、受けた直後のオーダー作り）。 */
export function planCompanyLinks(input: LinkInput, opts: { force?: boolean } = {}): LinkPlan {
  const sheetProjectOf = new Map(input.projects.map((p) => [p.pjId, p] as const));
  const memberOf = new Map(input.members.map((m) => [m.id, m] as const));
  const byNo = tasksByNo(input.tasks);
  const ordersOf = new Map<number, PlanOrder[]>();
  for (const o of input.orders) {
    const list = ordersOf.get(o.projectId) ?? [];
    list.push(o);
    ordersOf.set(o.projectId, list);
  }

  const actions: LinkAction[] = [];
  let affected = 0;
  let linked = 0;

  for (const p of input.linked) {
    const orders = ordersOf.get(p.id) ?? [];
    linked += 1 + orders.length;
    const sp = sheetProjectOf.get(p.pjId);

    // PJ ID が消えた・職制が変わった（別の職制か一致なし）
    if (!sp || sp.shokuseiId !== p.shokuseiId) {
      affected += 1 + orders.length;
      if (!p.hasLogs && !p.hasAcceptedOrders) {
        // 何も積み上がっていない：オーダーごと消して下書きに戻す
        for (const o of orders) actions.push({ kind: "deleteOrder", taskId: o.id });
        actions.push({ kind: "archiveProject", projectId: p.id });
      } else {
        for (const o of orders) actions.push(removeOrder(o));
        actions.push({ kind: "unlinkProject", projectId: p.id });
      }
      continue;
    }

    const fields = projectFieldsFromSheet(sp, input.tasks);
    if (fields.name !== p.name || fields.startDate !== p.startDate || fields.endDate !== p.endDate) {
      actions.push({ kind: "updateProject", projectId: p.id, ...fields });
    }

    const expectedOf = (t: PlanSheetTask | undefined) =>
      t === undefined || t.pjId !== p.pjId ? null : expectedOrder(t, p.shokuseiId, memberOf, input.activeShokuseiIds);
    const kept = new Set<string>();
    for (const o of orders) {
      const t = byNo.get(o.sheetTaskNo);
      const e = t !== undefined && t.pjId === p.pjId ? expectedOf(t) : null;
      if (e === null || e.receiverShokuseiId !== o.receiverShokuseiId || e.assigneeMemberId !== o.assigneeMemberId) {
        affected += 1;
        actions.push(removeOrder(o));
        continue;
      }
      kept.add(o.sheetTaskNo);
      if (!o.accepted && t && (t.title !== o.title || t.startDate !== o.startDate || t.dueDate !== o.dueDate)) {
        actions.push({ kind: "updateOrder", taskId: o.id, title: t.title, startDate: t.startDate, dueDate: t.dueDate });
      }
    }
    for (const [no, t] of byNo) {
      if (t.pjId !== p.pjId || kept.has(no) || isClosed(t)) continue;
      const e = expectedOf(t);
      if (e === null) continue;
      actions.push({
        kind: "createOrder",
        projectId: p.id,
        sheetTaskNo: no,
        receiverShokuseiId: e.receiverShokuseiId,
        assigneeMemberId: e.assigneeMemberId,
        title: t.title,
        startDate: t.startDate,
        dueDate: t.dueDate,
      });
    }
  }

  const held = shouldHold(affected, linked, opts.force === true);
  return { actions: held ? [] : actions, affected, linked, held };
}

/** 受ける：その会社DB のプロジェクトを受けられない理由（受けられるなら null）。 */
export function receiveBlockReason(
  sp: Pick<PlanSheetProject, "shokuseiId"> | undefined,
  alreadyLinked: boolean,
): string | null {
  if (!sp) return "会社DB にこのプロジェクトがありません。読み込み直してください";
  if (sp.shokuseiId === null) return "会社DB の職制が職制ハブの職制に一致していないため受けられません";
  if (alreadyLinked) return "このプロジェクトはもう受けています";
  return null;
}
