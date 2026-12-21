/**
 * 一人を一目で見るための集計（社員一覧・人ごとの表）。純関数。DB は app 側の loadPersonGlance（lib/onoff/glance-load.ts）。
 * - 職制ハブ：ひも付いたメンバー（登録済み / アーカイブ済み / 未登録）
 * - アカウント：削除済み以外の数　- 貸与物：人が持っている状態（利用中・利用予定・リース。lib/onoff/assets の HELD_STATUSES）の数
 * - 進行中の手続き：進行中の案件（あれば一番古く始まったもの）の 完了 / 手順数（対象外を除く）と、次の期日（未完了の一番早い期日）
 */
import type { HrCaseKind, HrTaskStatus } from "@/db/schema";

export type GlanceMember = { id: number; name: string; handle: string | null; archived: boolean };
export type GlanceCase = { id: number; kind: HrCaseKind; done: number; total: number; nextDue: Date | null };
export type PersonGlance = { member: GlanceMember | null; accounts: number; assets: number; openCase: GlanceCase | null };

/** 進行中の案件の進み具合と次の期日。 */
export function caseGlance(c: { id: number; kind: HrCaseKind }, tasks: readonly { status: HrTaskStatus; dueDate: Date | null }[]): GlanceCase {
  const live = tasks.filter((t) => t.status !== "NA");
  const dues = live.filter((t) => t.status === "TODO" && t.dueDate).map((t) => t.dueDate!.getTime());
  return {
    id: c.id,
    kind: c.kind,
    done: live.filter((t) => t.status === "DONE").length,
    total: live.length,
    nextDue: dues.length ? new Date(Math.min(...dues)) : null,
  };
}

const EMPTY: PersonGlance = { member: null, accounts: 0, assets: 0, openCase: null };
export const glanceOf = (m: ReadonlyMap<number, PersonGlance>, personId: number): PersonGlance => m.get(personId) ?? EMPTY;

/** 次の期日が過ぎているか（今日より前。lib/onoff/cases の期限切れと同じ判定）。期日なしは過ぎていない。 */
export function isOverdueDue(nextDue: Date | null, today: Date): boolean {
  return nextDue !== null && nextDue < today;
}
