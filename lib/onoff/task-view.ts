/**
 * 手順 1 行の表示用の形（今週やること・案件のページで使う。ig-onoff の src/lib/views.ts）。純関数。
 * クライアント部品（app/onoff/_components/TaskRow.tsx）に渡すので、Date は文字列にしておく。
 */
import type { EmploymentCategory, HrCase, HrCaseTask, HrTaskStatus } from "@/db/schema";
import { caseEmails } from "./cases";
import { caseBaseLabel, fmtDate, isoDate } from "./dates";
import { EMPLOYMENT_CATEGORY, INPUT_KEYS, isHubKey, type Employment, type HubKey, type InputKey } from "./options";

export type TaskView = {
  id: number;
  title: string;
  category: string | null;
  doneCondition: string | null;
  note: string | null;
  status: HrTaskStatus;
  /** 表示用（例: 11/24（火））。 */
  due: string | null;
  /** input[type=date] 用。 */
  dueIso: string;
  dueOverridden: boolean;
  overdue: boolean;
  teamName: string;
  assigneeId: number | null;
  assigneeName: string | null;
  /** ひな形に無い、この人だけの手順。 */
  adhoc: boolean;
  doneInfo: string | null;
  input: { key: InputKey; label: string; value: string } | null;
  /** 職制ハブを動かす手順（登録・アーカイブ）。 */
  hub: HubView | null;
  caseRef: { id: number; name: string; kind: "JOIN" | "LEAVE"; base: string };
};

export type TaskWithRels = {
  t: HrCaseTask;
  c: HrCase;
  teamName: string;
  assigneeName: string | null;
  doneByName: string | null;
  /** 社員台帳にひも付いた職制ハブのメンバー（職制ハブの手順のときだけ読む。undefined = 読んでいない）。 */
  hubMember?: LinkedMember | null;
};

export type LinkedMember = { id: number; name: string; handle: string | null; archived: boolean };

export type HubView = {
  key: HubKey;
  /** ひも付いているメンバー（無ければ null）。 */
  member: LinkedMember | null;
  /** 登録のときに入れておく値。 */
  /** shokuseiId：案件の職制（入社のとき選んだもの。主な職制の初期値）。 */
  prefill: { name: string; email: string; joinDate: string; shokuseiId: number | null };
  /** 案件の雇用区分から決まる職制ハブの雇用区分。決められない古い値は null（登録のときに止める）。社員以外なら登録で時給・月額を入れる。 */
  category: EmploymentCategory | null;
};

export function isInputKey(k: string | null): k is InputKey {
  return k !== null && Object.hasOwn(INPUT_KEYS, k);
}

export function toTaskView({ t, c, teamName, assigneeName, doneByName, hubMember }: TaskWithRels, today: Date): TaskView {
  const key = t.inputKey;
  return {
    id: t.id,
    title: t.title,
    category: t.category,
    doneCondition: t.doneCondition,
    note: t.note,
    status: t.status,
    due: t.dueDate ? fmtDate(t.dueDate) : null,
    dueIso: isoDate(t.dueDate),
    dueOverridden: t.dueOverridden,
    overdue: t.status === "TODO" && !!t.dueDate && t.dueDate < today,
    teamName,
    assigneeId: t.assigneeId,
    assigneeName,
    adhoc: t.templateId === null,
    doneInfo:
      t.status === "DONE" && t.doneAt ? `完了 ${fmtDate(new Date(t.doneAt.getTime() + 9 * 3600_000))}${doneByName ? `・${doneByName}` : ""}` : null,
    input: isInputKey(key) ? { key, label: INPUT_KEYS[key], value: c[key] ?? "" } : null,
    hub: isHubKey(key)
      ? {
          key,
          member: hubMember ?? null,
          prefill: { name: c.name, email: caseEmails(c.email)[0] ?? "", joinDate: isoDate(c.joinDate), shokuseiId: c.shokuseiId },
          category: Object.hasOwn(EMPLOYMENT_CATEGORY, c.employment) ? EMPLOYMENT_CATEGORY[c.employment as Employment] : null,
        }
      : null,
    caseRef: { id: c.id, name: c.name, kind: c.kind, base: caseBaseLabel(c) },
  };
}

/** 今週やることの区切り（期限切れ / 今週 / 来週 / 再来週以降 / 期日なし）。 */
export function homeBucket(due: Date | null, today: Date, weekEnd: Date, nextWeekEnd: Date): 0 | 1 | 2 | 3 | 4 {
  if (!due) return 4;
  if (due < today) return 0;
  if (due <= weekEnd) return 1;
  if (due <= nextWeekEnd) return 2;
  return 3;
}

/** 今週やることの「誰の分か」（?who=）。me / all / team-<id> / member-<id>。知らない値は me。 */
export type Who = { kind: "me" } | { kind: "all" } | { kind: "team"; id: number } | { kind: "member"; id: number };
export function readWho(raw: unknown): Who {
  if (raw === "all") return { kind: "all" };
  if (typeof raw === "string") {
    const m = /^(team|member)-(\d{1,9})$/.exec(raw);
    if (m && Number(m[2]) > 0) return { kind: m[1] as "team" | "member", id: Number(m[2]) };
  }
  return { kind: "me" };
}
export const whoKey = (w: Who) => (w.kind === "me" || w.kind === "all" ? w.kind : `${w.kind}-${w.id}`);
