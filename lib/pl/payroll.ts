/**
 * 職制の人件費の素の月別（純関数）。予算を今の人件費から出すとき（design.md §4-8）と、
 * 予算が人件費を下回っていないかの確認に使う。法定福利費はここでは掛けない（budget.ts の laborBudget が 1 回だけ掛ける）。
 *
 * - 数えるのは「主な職制」がその職制のメンバーだけ。兼務・代理で入っている人は主な職制の方で数える（二重に数えない）
 * - その月の額は月末時点で効いている行（effective_on が月末以前で最も新しい行）を使う
 *   - salary：報酬（compensation_records）の月収
 *   - allowance：手当のうち家賃補助 ＋ 交通費（法定福利費を掛ける分）
 *   - unwelfared：手当のうち確定拠出 ＋ 1 人あたりの費用の合計 ＋ その人のツールの合計（法定福利費を掛けない分）
 * - 入社日が月末より後の月、アーカイブした日より後の月は数えない
 * - 月末時点でグレード I（月収を明かさない社長）か雇用区分が社員以外（アルバイト・派遣・業務委託）の人は数えない（手当・1 人あたりの費用・人ごとのツールも）。
 *   人件費ではなく社員以外の人件費（社外支出の種類「派遣・業務委託・アルバイト・社長」）で持つ
 * - 報酬が未登録の人は月収 0 として数え、手当・1 人あたりの費用・人ごとのツールは足す
 * - 「報酬の付いた人が 1 人もいない」（未登録）の判定は月収だけで行う
 */
import { monthEnd, monthStart } from "./months";
import {
  allowanceOn,
  isExpensedOn,
  perHeadTotalOn,
  type Allowance,
  type EmploymentChangeIn,
  type GradeChangeIn,
  type MemberTool,
  type PerHeadCost,
} from "./wage";

export type PayrollMemberIn = {
  id: number;
  primaryShokuseiId: number | null;
  hireDate: string | null;
  /** アーカイブした日 'YYYY-MM-DD'（在籍中は null）。 */
  archivedOn: string | null;
  compensation: readonly { effectiveOn: string; monthlySalary: number }[];
  /** 手当の履歴。省略は手当なし。 */
  allowances?: readonly Allowance[];
  /** グレードの履歴（月末にグレード I の人は数えない）。省略はグレード未登録。 */
  grades?: readonly GradeChangeIn[];
  /** 雇用区分の履歴（月末に社員以外の人は数えない）。省略・行なしは社員。 */
  employment?: readonly EmploymentChangeIn[];
  /** 人ごとのツールの履歴。省略はなし。 */
  tools?: readonly MemberTool[];
};

export type PayrollMonth = {
  month: string;
  /** 月収の合計。 */
  salary: number;
  /** 月収を数えた人数。 */
  headcount: number;
  /** 家賃補助 ＋ 交通費の合計（法定福利費を掛ける分）。 */
  allowance: number;
  /** 確定拠出 ＋ 1 人あたりの費用 ＋ 人ごとのツールの合計（法定福利費を掛けない分）。 */
  unwelfared: number;
};

/** 月ごとの人件費の素。報酬の付いた人が 1 人もいなければ null（未登録）。 */
export function monthlyPayroll(input: {
  shokuseiId: number;
  months: readonly string[];
  members: readonly PayrollMemberIn[];
  /** 1 人あたりの費用（全員に掛かる）。省略はなし。 */
  perHead?: readonly PerHeadCost[];
}): PayrollMonth[] | null {
  let counted = false;
  const out = input.months.map((month) => {
    const start = monthStart(month);
    const end = monthEnd(month);
    const perHeadTotal = perHeadTotalOn(input.perHead ?? [], end);
    let salary = 0;
    let headcount = 0;
    let allowance = 0;
    let unwelfared = 0;
    for (const m of input.members) {
      if (m.primaryShokuseiId !== input.shokuseiId) continue;
      if (m.hireDate !== null && m.hireDate > end) continue;
      if (m.archivedOn !== null && m.archivedOn < start) continue;
      if (isExpensedOn({ grades: m.grades ?? [], employment: m.employment ?? [] }, end)) continue;
      const a = allowanceOn(m.allowances ?? [], end);
      if (a !== null) {
        allowance += a.housingMonthly + a.commuteMonthly;
        unwelfared += a.dcMonthly;
      }
      unwelfared += perHeadTotal + perHeadTotalOn(m.tools ?? [], end);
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
    return { month, salary, headcount, allowance, unwelfared };
  });
  return counted ? out : null;
}

/** 期の合計（月別の足し上げ）。 */
export function payrollTotals(months: readonly PayrollMonth[]): { salary: number; allowance: number; unwelfared: number } {
  return months.reduce((t, m) => ({ salary: t.salary + m.salary, allowance: t.allowance + m.allowance, unwelfared: t.unwelfared + m.unwelfared }), {
    salary: 0,
    allowance: 0,
    unwelfared: 0,
  });
}
