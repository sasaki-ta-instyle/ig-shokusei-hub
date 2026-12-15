/**
 * タレントの「何を見せてよいか」を 1 か所で決める（純関数。サーバからは lib/talent/access.ts 経由で使う）。
 * 判定そのものは lib/authz の talent.*。ここではそれに AUTH_MODE を重ねる：
 * open（試験公開）は誰でも「表示する人」を選べる＝本人確認が無いので、基本情報以外（報酬・360・指標・上長メモ・編集）は全部閉じる。
 */
import { can, type Actor, type MemberRef } from "@/lib/authz";
import type { AuthMode } from "@/lib/auth-mode";

export type TalentAccess = {
  /** 名前・職制・入社日（現グレードは talent.viewGrade で別に判定）。 */
  basic: boolean;
  /** 昇降格の履歴・年齢・360・line の指標。本人・管理者・三人組の上長・職制長（部下だけ）。 */
  detail: boolean;
  /** 月収・年収・ボーナスとその履歴。本人・管理者・職制長（部下だけ）。 */
  compensation: boolean;
  /** 上長メモ・lead_only の指標。上長ラインだけ（本人は管理者でも見ない）。 */
  notes: boolean;
  /** 上長メモを書く。 */
  writeNote: boolean;
  /** 入社日・生年月日・MBTI・グレード・報酬・指標の入力（管理者として見ているときだけ）。 */
  edit: boolean;
};

export const NO_TALENT_ACCESS: TalentAccess = { basic: false, detail: false, compensation: false, notes: false, writeNote: false, edit: false };

export function computeTalentAccess(actor: Actor | null, ref: MemberRef, mode: AuthMode): TalentAccess {
  const verified = mode !== "open";
  return {
    basic: can(actor, "talent.viewBasic", ref),
    detail: verified && can(actor, "talent.viewDetail", ref),
    compensation: verified && can(actor, "talent.viewCompensation", ref),
    notes: verified && can(actor, "talent.viewLeadNotes", ref),
    writeNote: verified && can(actor, "talent.writeLeadNote", ref),
    edit: computeTalentEdit(actor, mode),
  };
}

/** 人を問わない編集（指標の定義・CSV 取り込み）。 */
export function computeTalentEdit(actor: Actor | null, mode: AuthMode): boolean {
  return mode !== "open" && can(actor, "talent.edit", null);
}

/** 個人インフラ（手当・人ごとのツール）の入力。本人と管理者。open では閉じる（本人確認が無いため）。 */
export function computeInfraEdit(actor: Actor | null, memberId: number, mode: AuthMode): boolean {
  return mode !== "open" && can(actor, "talent.editInfra", { memberId });
}

/** 上長メモの直し・削除（書いた本人か管理者）。 */
export function computeEditLeadNote(actor: Actor | null, about: MemberRef, authorId: number, mode: AuthMode): boolean {
  return mode !== "open" && can(actor, "talent.editLeadNote", { about, authorId });
}
