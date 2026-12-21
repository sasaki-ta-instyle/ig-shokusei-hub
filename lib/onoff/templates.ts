/**
 * サービスに紐づく入社・退職の手順ひな形（ig-onoff の ensureServiceTemplates の判定部分）。純関数。
 * サービスを追加・変更したら、入社「〇〇のアカウントを作成する」・退職「〇〇のアカウントを削除する」のひな形を用意する。
 * 自動作成をやめた・使っていないサービスは、そのサービスのひな形を使わない状態（active = false）にする。
 */
import type { HrAnchor, HrCaseKind, HrServiceAction } from "@/db/schema";

export type ServiceForTemplates = {
  id: number;
  name: string;
  teamId: number;
  employments: string[];
  companies: string[];
  autoTasks: boolean;
  active: boolean;
};

export type TemplateDraft = {
  kind: HrCaseKind;
  teamId: number;
  timing: string;
  category: string;
  title: string;
  anchor: HrAnchor;
  offsetDays: number;
  businessDays: boolean;
  employments: string[];
  companies: string[];
  serviceId: number;
  serviceAction: HrServiceAction;
  sortOrder: number;
};

export type ServiceTemplatePlan = {
  /** 足すひな形。 */
  create: TemplateDraft[];
  /** 既存の作成手順の条件をサービスに合わせ、使う状態にする（削除手順は条件を変えずに使う状態に）。null は触らない。 */
  syncCreate: { employments: string[]; companies: string[] } | null;
  /** そのサービスのひな形すべての active。 */
  active: boolean;
};

/** existingActions はそのサービスの既存ひな形の serviceAction、maxSortOrder はひな形全体の並び順の最大。 */
export function planServiceTemplates(s: ServiceForTemplates, existingActions: (HrServiceAction | null)[], maxSortOrder: number | null): ServiceTemplatePlan {
  if (!(s.autoTasks && s.active)) return { create: [], syncCreate: null, active: false };
  let sort = (maxSortOrder ?? 0) + 10;
  const has = (a: HrServiceAction) => existingActions.includes(a);
  const create: TemplateDraft[] = [];
  if (!has("CREATE")) {
    create.push({
      kind: "JOIN",
      teamId: s.teamId,
      timing: "3営業日前",
      category: "システムアカウント作成",
      title: `${s.name} のアカウントを作成する`,
      anchor: "JOIN_DATE",
      offsetDays: -3,
      businessDays: true,
      employments: s.employments,
      companies: s.companies,
      serviceId: s.id,
      serviceAction: "CREATE",
      sortOrder: (sort += 10),
    });
  }
  if (!has("DELETE")) {
    create.push({
      kind: "LEAVE",
      teamId: s.teamId,
      timing: "退職日の翌日",
      category: "アカウント削除",
      title: `${s.name} のアカウントを削除する`,
      anchor: "LEAVE_DATE",
      offsetDays: 1,
      businessDays: false,
      employments: [],
      companies: [],
      serviceId: s.id,
      serviceAction: "DELETE",
      sortOrder: (sort += 10),
    });
  }
  // 条件はサービス側に合わせる（作成手順のみ。削除はアカウントを持っている人に出す）
  return { create, syncCreate: { employments: s.employments, companies: s.companies }, active: true };
}
