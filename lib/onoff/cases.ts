/**
 * 入社・退職の案件（ig-onoff の src/lib/cases.ts と applyServiceAction の判定部分）。純関数。
 * DB に書く処理は lib/onoff/case-store.ts。
 */
import type { HrAccountStatus, HrCaseKind, HrCaseStatus, HrServiceAction, HrTaskStatus, HrTaskTemplate } from "@/db/schema";
import { EMPLOYMENT_GROUPS } from "./options";
import { computeDue, type CaseDates } from "./schedule";

export const CASE_KIND: Record<HrCaseKind, string> = { JOIN: "入社", LEAVE: "退職" };
export const CASE_STATUS: Record<HrCaseStatus, string> = { ACTIVE: "進行中", DONE: "完了", CANCELED: "中止" };
export const CASE_STATUSES = ["ACTIVE", "DONE", "CANCELED"] as const satisfies readonly HrCaseStatus[];
export const TASK_STATUS: Record<HrTaskStatus, string> = { TODO: "未完了", DONE: "完了", NA: "対象外" };
export const TASK_STATUSES = ["TODO", "DONE", "NA"] as const satisfies readonly HrTaskStatus[];

/** ひな形の対象条件（雇用区分・会社。空 = すべて）に案件が当てはまるか。 */
export function templateApplies(t: { employments: string[]; companies: string[] }, c: { employment: string; company: string }): boolean {
  if (t.employments.length && !t.employments.includes(c.employment)) return false;
  if (t.companies.length && !t.companies.includes(c.company)) return false;
  return true;
}

export type TemplateForTask = Pick<
  HrTaskTemplate,
  | "id"
  | "teamId"
  | "timing"
  | "category"
  | "title"
  | "doneCondition"
  | "anchor"
  | "offsetDays"
  | "businessDays"
  | "inputKey"
  | "serviceId"
  | "serviceAction"
  | "sortOrder"
  | "employments"
  | "companies"
>;

/**
 * 案件を作るときに使うひな形。
 * - 退職で社員が分かっているとき、サービスの削除手順はその人が実際に持っているサービスだけ（heldServiceIds）
 * - 入社で作るアカウントを選んだとき、サービスの作成手順は選んだものだけ（条件に合わなくても選ばれたら入れる）
 * - それ以外はひな形の条件どおり
 */
export function selectTemplates<T extends TemplateForTask>(
  templates: T[],
  c: { employment: string; company: string },
  opts: { heldServiceIds?: ReadonlySet<number> | null; chosenServiceIds?: ReadonlySet<number> | null } = {},
): T[] {
  return templates.filter((t) => {
    if (opts.heldServiceIds && t.serviceAction === "DELETE" && t.serviceId) return opts.heldServiceIds.has(t.serviceId);
    if (opts.chosenServiceIds && t.serviceAction === "CREATE" && t.serviceId) return opts.chosenServiceIds.has(t.serviceId);
    return templateApplies(t, c);
  });
}

export type TaskDraft = {
  templateId: number;
  teamId: number;
  timing: string;
  category: string | null;
  title: string;
  doneCondition: string | null;
  anchor: HrTaskTemplate["anchor"];
  offsetDays: number;
  businessDays: boolean;
  inputKey: string | null;
  serviceId: number | null;
  serviceAction: HrServiceAction | null;
  sortOrder: number;
  dueDate: Date | null;
  assigneeId: number | null;
};

/** ひな形 → 案件の手順（作成時点でコピーする。担当者は担当区分の既定担当者）。 */
export function taskFromTemplate(t: TemplateForTask, c: CaseDates, assigneeId: number | null | undefined): TaskDraft {
  return {
    templateId: t.id,
    teamId: t.teamId,
    timing: t.timing,
    category: t.category,
    title: t.title,
    doneCondition: t.doneCondition,
    anchor: t.anchor,
    offsetDays: t.offsetDays,
    businessDays: t.businessDays,
    inputKey: t.inputKey,
    serviceId: t.serviceId,
    serviceAction: t.serviceAction,
    sortOrder: t.sortOrder,
    dueDate: computeDue(t, c),
    assigneeId: assigneeId ?? null,
  };
}

/** 進み具合（対象外は数えない）。 */
export function caseProgress(tasks: { status: HrTaskStatus; dueDate: Date | null }[], today: Date) {
  const live = tasks.filter((t) => t.status !== "NA");
  const done = live.filter((t) => t.status === "DONE").length;
  const overdue = live.filter((t) => t.status === "TODO" && t.dueDate && t.dueDate < today).length;
  return { total: live.length, done, overdue, pct: live.length ? Math.round((done / live.length) * 100) : 0 };
}

/** 案件のページの並び：期日なし（確定後すぐ）→ 期日順 → ひな形の並び順。 */
export function sortCaseTasks<T extends { id: number; anchor: string; dueDate: Date | null; sortOrder: number }>(tasks: T[]): T[] {
  const at = (t: T) => (t.anchor === "NONE" && !t.dueDate ? -Infinity : (t.dueDate?.getTime() ?? Infinity));
  return [...tasks].sort((a, b) => {
    const x = at(a);
    const y = at(b);
    return (x === y ? 0 : x < y ? -1 : 1) || a.sortOrder - b.sortOrder || a.id - b.id;
  });
}

/** 一覧の並び：進行中は基準日の近い順、それ以外は新しい順。 */
export function caseBaseTime(c: { kind: HrCaseKind; joinDate: Date | null; lastWorkDate: Date | null; leaveDate: Date | null }): number {
  return (c.kind === "JOIN" ? c.joinDate : (c.lastWorkDate ?? c.leaveDate))?.getTime() ?? Infinity;
}

/** ひな形の対象条件の表示（直接雇用のみ / メビウス製薬のみ など）。 */
export function conditionLabel(t: { employments: string[]; companies: string[] }): string {
  const parts: string[] = [];
  if (t.employments.length) {
    const g = Object.entries(EMPLOYMENT_GROUPS).find(([, v]) => v.length === t.employments.length && v.every((e) => t.employments.includes(e)));
    parts.push(g ? `${g[0]}のみ` : `${t.employments.join("・")}のみ`);
  }
  if (t.companies.length) parts.push(`${t.companies.join("・")}のみ`);
  return parts.join(" / ");
}

/**
 * サービスに紐づく手順のチェックで台帳をどう動かすか。
 * - 作成の手順を完了：その人のアカウントが無ければ作る（手順の id を覚える）。停止中・削除済みなら利用中に戻す
 * - 作成の手順を戻す：その手順で作ったアカウントを台帳から外す
 * - 削除の手順を完了：その人のそのサービスのアカウント（削除済み以外）を削除済みにする（手順の id を覚える）
 * - 削除の手順を戻す：その手順で削除済みにしたアカウントを利用中に戻す
 */
export type ServiceOp =
  | { type: "none" }
  | { type: "create" }
  | { type: "reactivate"; accountId: number }
  | { type: "removeCreated" }
  | { type: "markDeleted" }
  | { type: "restoreDeleted" };

export function planServiceAction(
  action: HrServiceAction,
  done: boolean,
  existing: { id: number; status: HrAccountStatus } | null,
): ServiceOp {
  if (action === "CREATE") {
    if (!done) return { type: "removeCreated" };
    if (!existing) return { type: "create" };
    return existing.status === "ACTIVE" ? { type: "none" } : { type: "reactivate", accountId: existing.id };
  }
  return done ? { type: "markDeleted" } : { type: "restoreDeleted" };
}

/** チェックで状態を変えたときの完了の印（完了なら時刻と人、それ以外は消す）。 */
export function taskStatusPatch(status: HrTaskStatus, actorId: number, now: Date) {
  return status === "DONE" ? { status, doneAt: now, doneById: actorId } : { status, doneAt: null, doneById: null };
}

/** 退職の案件の状態を変えたときの社員：完了 → 退職（退職日 or 最終出勤日）、戻したら在籍。入社の案件は触らない。 */
export function personPatchForCaseStatus(
  c: { kind: HrCaseKind; leaveDate: Date | null; lastWorkDate: Date | null },
  status: HrCaseStatus,
): { status: "LEFT"; leaveDate: Date | null } | { status: "ACTIVE" } | null {
  if (c.kind !== "LEAVE") return null;
  return status === "DONE" ? { status: "LEFT", leaveDate: c.leaveDate ?? c.lastWorkDate } : { status: "ACTIVE" };
}

/** 案件の会社アドレス欄（複数なら改行区切り）にあるアドレス（小文字・重なりなし）。 */
export function caseEmails(email: string | null | undefined): string[] {
  return [...new Set((email ?? "").match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g)?.map((e) => e.toLowerCase()) ?? [])];
}

type CaseForPerson = {
  kind: HrCaseKind;
  name: string;
  nameKana: string | null;
  company: string;
  department: string | null;
  employment: string;
  joinDate: Date | null;
  lastWorkDate: Date | null;
  leaveDate: Date | null;
  email: string | null;
};

/**
 * 案件から社員台帳への反映（ig-onoff の upsertPersonFromCase）。
 * 入社：氏名・会社・部署・雇用区分・入社日を写す。退職：退職日（無ければ最終出勤日）だけ写す。
 * アドレスは足していく（主なアドレスは空のときだけ入れる）。
 */
export function personPatchFromCase(c: CaseForPerson, existing: { email: string | null; emails: string[] }) {
  const emails = caseEmails(c.email);
  return {
    ...(c.kind === "JOIN"
      ? { name: c.name, nameKana: c.nameKana, company: c.company, department: c.department, employment: c.employment, joinDate: c.joinDate }
      : { leaveDate: c.leaveDate ?? c.lastWorkDate }),
    email: existing.email ?? emails[0] ?? null,
    emails: [...new Set([...existing.emails, ...emails])],
  };
}

/** 案件から新しく社員を作るときの中身。 */
export function newPersonFromCase(c: CaseForPerson) {
  const emails = caseEmails(c.email);
  return {
    name: c.name,
    nameKana: c.nameKana,
    company: c.company,
    department: c.department,
    employment: c.employment,
    ...(c.kind === "JOIN" ? { joinDate: c.joinDate } : { leaveDate: c.leaveDate ?? c.lastWorkDate }),
    email: emails[0] ?? null,
    emails,
  };
}

/**
 * 職制ハブの手順をチェックだけで完了にしてよいか（だめなら理由）。
 * 登録：ひも付いたメンバーがいるときだけ。アーカイブ：ひも付いたメンバーがアーカイブ済みのときだけ（いなければ対象外にする）。
 */
export function hubTaskDoneError(key: "hubMember" | "hubArchive", linked: { archived: boolean } | null): string | null {
  if (key === "hubMember") return linked ? null : "先に「職制ハブに登録する」で登録してください";
  if (!linked) return "職制ハブにひも付いたメンバーがいません。不要なら対象外にしてください";
  return linked.archived ? null : "先に職制ハブのメンバーをアーカイブしてください";
}

/**
 * 入社の案件に残す職制（hr_cases.shokusei_id）。入社で、職制ハブのメンバーにひも付いていない案件だけ。
 * メンバーにひも付いた案件ではメンバーの主な職制を使うので残さない（退職も残さない）。
 */
export function caseShokuseiToStore(kind: HrCaseKind, linkedToMember: boolean, shokuseiId: number | null): number | null {
  return kind === "JOIN" && !linkedToMember ? shokuseiId : null;
}

/** 手順「職制ハブに登録する」の主な職制の初期値。案件の職制が選べる職制（アーカイブしていない）にあればそれ、無ければ空。 */
export function hubPrimaryDefault(caseShokuseiId: number | null, options: readonly { id: number }[]): string {
  return caseShokuseiId !== null && options.some((o) => o.id === caseShokuseiId) ? String(caseShokuseiId) : "";
}
