/**
 * 職制の給与の月別（純関数）。予算を今の人件費から出すとき（design.md §4-8）と、
 * 予算が人件費を下回っていないかの確認に使う。
 *
 * - 数えるのは「主な職制」がその職制のメンバーだけ。兼務・代理で入っている人は主な職制の方で数える（二重に数えない）
 * - その月の給与 = 月末時点で効いている報酬（compensation_records の effective_on が月末以前で最も新しい行）の月収
 * - 入社日が月末より後の月、アーカイブした日より後の月は数えない
 * - 報酬が未登録の人（グレード I など月収を明かさない人を含む）は 0 として数える
 */
import { monthEnd, monthStart } from "./months";

export type PayrollMemberIn = {
  id: number;
  primaryShokuseiId: number | null;
  hireDate: string | null;
  /** アーカイブした日 'YYYY-MM-DD'（在籍中は null）。 */
  archivedOn: string | null;
  compensation: readonly { effectiveOn: string; monthlySalary: number }[];
};

export type PayrollMonth = { month: string; salary: number; headcount: number };

/** 月ごとの給与の合計。報酬の付いた人が 1 人もいなければ null（未登録）。 */
export function monthlyPayroll(input: {
  shokuseiId: number;
  months: readonly string[];
  members: readonly PayrollMemberIn[];
}): PayrollMonth[] | null {
  let counted = false;
  const out = input.months.map((month) => {
    const start = monthStart(month);
    const end = monthEnd(month);
    let salary = 0;
    let headcount = 0;
    for (const m of input.members) {
      if (m.primaryShokuseiId !== input.shokuseiId) continue;
      if (m.hireDate !== null && m.hireDate > end) continue;
      if (m.archivedOn !== null && m.archivedOn < start) continue;
      let current: { effectiveOn: string; monthlySalary: number } | null = null;
      for (const c of m.compensation) {
        if (c.effectiveOn <= end && (current === null || c.effectiveOn > current.effectiveOn)) current = c;
      }
      if (current === null) continue;
      if (!Number.isInteger(current.monthlySalary) || current.monthlySalary < 0) {
        throw new Error(`monthlyPayroll: invalid monthlySalary ${current.monthlySalary} (member ${m.id})`);
      }
      salary += current.monthlySalary;
      headcount += 1;
      counted = true;
    }
    return { month, salary, headcount };
  });
  return counted ? out : null;
}
