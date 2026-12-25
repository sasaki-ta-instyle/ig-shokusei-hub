/**
 * 社員以外（アルバイト・派遣・業務委託）の人の時給・月額（staff_pays）の入力の決まり。
 * 入退社の社員ページ（app/admin/staff-pay-actions.ts）と、入社の手順「職制ハブに登録する」（app/onoff/cases/hub-actions.ts）で同じものを使う。
 */
import { STAFF_PAY_BASES } from "@/lib/master-labels";
import type { StaffPayBasis } from "@/db/schema";
import * as v from "@/lib/validate";

/** 時給・月額の上限（円）。打ち間違いで桁が増えたものを止める。 */
export const STAFF_PAY_AMOUNT_MAX = 10_000_000;

/** フォームの数え方（payBasis）と金額（payAmount）。 */
export function readStaffPay(fd: FormData, opts: { min?: number } = {}): { basis: StaffPayBasis; amount: number } {
  return {
    basis: v.oneOf(fd, "payBasis", "数え方", STAFF_PAY_BASES),
    amount: v.int(fd, "payAmount", "金額", { min: opts.min ?? 0, max: STAFF_PAY_AMOUNT_MAX }),
  };
}
