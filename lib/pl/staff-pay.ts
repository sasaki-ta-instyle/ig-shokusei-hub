/**
 * 社員以外（アルバイト・派遣・業務委託）の人の費用を、主な職制の PL の「社員以外の人件費」にする（純関数）。
 * 単価は人ごとに適用日つきで持ち（staff_pays）、時給か月額を選ぶ。
 *
 * - 月額：期の各月に、その月の月末時点で効いている単価が月額なら、その額を 1 行（会社なし・支払日はその月の 1 日）。
 *   今日を含む月までは「使った」（paid）、それより後の期内の月は「約束済み」（committed）。
 *   入社日が月末より後の月・アーカイブした月より後の月は入れない（人件費の素 lib/pl/payroll.ts と同じ）
 * - 時給：承認済みのログ（どの職制として書いたものでも）1 行ずつ、週の月曜時点で効いている単価が時給なら 時間 × 時給。
 *   ログの会社ごと・週の月曜の月ごとにまとめて 1 行（使った）。割増は掛けない
 * - どちらも、その日（月末・週の月曜）の雇用区分が社員以外のときだけ（社員の期間は人件費で数える。lib/pl/wage.ts の isNonEmployee）
 * - 費用を付けるのは今の主な職制（職制を移ったら、移った先の PL に入る）
 * - 社員以外の期間なのに単価が無い月・ログは入れず、その人を missing に返す（PL に「単価が入っていない人」として出す）
 */
import type { StaffPayBasis } from "@/db/schema";
import { monthEnd, monthOf, monthStart } from "./months";
import type { ExpenseIn, WorkLogIn } from "./types";
import { employmentOn, isNonEmployee, type EmploymentChangeIn } from "./wage";

export type StaffPayIn = { effectiveOn: string; basis: StaffPayBasis; amount: number };

export type StaffMemberIn = {
  id: number;
  /** 入社日 'YYYY-MM-DD'。null は数え始めを限らない。 */
  hireDate: string | null;
  /** アーカイブした日 'YYYY-MM-DD'。null は在籍中。 */
  archivedOn: string | null;
  employment: readonly EmploymentChangeIn[];
  pays: readonly StaffPayIn[];
};

/** date 時点で効いている単価（適用日が date 以前で最新）。無ければ null。 */
export function staffPayOn(pays: readonly StaffPayIn[], date: string): StaffPayIn | null {
  let best: StaffPayIn | null = null;
  for (const p of pays) if (p.effectiveOn <= date && (best === null || p.effectiveOn > best.effectiveOn)) best = p;
  return best;
}

export function staffPayExpenses(input: {
  shokuseiId: number;
  months: readonly string[];
  today: string;
  /** 主な職制がこの職制のメンバー（アーカイブ済みも）。 */
  members: readonly StaffMemberIn[];
  /** 期内の、members の承認済みのログ（どの職制として書いたものでも）。 */
  logs: readonly Pick<WorkLogIn, "memberId" | "companyId" | "weekStart" | "hours">[];
}): { expenses: ExpenseIn[]; missingMemberIds: number[] } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.today)) throw new Error(`staffPayExpenses: invalid today ${input.today}`);
  const thisMonth = input.today.slice(0, 7);
  const byId = new Map(input.members.map((m) => [m.id, m] as const));
  const missing = new Set<number>();
  const out: ExpenseIn[] = [];
  const line = (amount: number, month: string, companyId: number | null, status: ExpenseIn["status"]): ExpenseIn => ({
    shokuseiId: input.shokuseiId,
    companyId,
    kind: "staff",
    status,
    amount,
    spentOn: monthStart(month),
    staffPay: true,
  });

  // 月額
  for (const m of input.members) {
    for (const month of input.months) {
      const end = monthEnd(month);
      if (m.hireDate !== null && m.hireDate > end) continue;
      if (m.archivedOn !== null && monthOf(m.archivedOn) < month) continue;
      if (!isNonEmployee(employmentOn(m.employment, end))) continue;
      const pay = staffPayOn(m.pays, end);
      if (pay === null) {
        // 時給の人はログが無い月もあるので、単価が無いことだけを月で見る
        missing.add(m.id);
        continue;
      }
      if (pay.basis !== "monthly" || pay.amount === 0) continue;
      out.push(line(pay.amount, month, null, month <= thisMonth ? "paid" : "committed"));
    }
  }

  // 時給（会社 × 月でまとめてから丸める）
  const sums = new Map<string, { month: string; companyId: number | null; yen: number }>();
  for (const l of input.logs) {
    const m = byId.get(l.memberId);
    if (!m || !isNonEmployee(employmentOn(m.employment, l.weekStart))) continue;
    const pay = staffPayOn(m.pays, l.weekStart);
    if (pay === null) {
      missing.add(m.id);
      continue;
    }
    if (pay.basis !== "hourly") continue;
    const month = monthOf(l.weekStart);
    const key = `${month}#${l.companyId ?? ""}`;
    const cur = sums.get(key) ?? { month, companyId: l.companyId, yen: 0 };
    cur.yen += l.hours * pay.amount;
    sums.set(key, cur);
  }
  for (const s of [...sums.values()].sort((a, b) => a.month.localeCompare(b.month) || (a.companyId ?? 0) - (b.companyId ?? 0))) {
    const yen = Math.round(s.yen);
    if (yen > 0) out.push(line(yen, s.month, s.companyId, "paid"));
  }

  return { expenses: out, missingMemberIds: [...missing].sort((a, b) => a - b) };
}

/** 社員以外の人件費のうち、単価から自動で入れた分。 */
export function staffPaySpend(expenses: readonly ExpenseIn[], shokuseiId: number): { paid: number; committed: number } {
  const out = { paid: 0, committed: 0 };
  for (const e of expenses) {
    if (e.shokuseiId !== shokuseiId || e.staffPay !== true) continue;
    if (e.status === "paid") out.paid += e.amount;
    else out.committed += e.amount;
  }
  return out;
}
